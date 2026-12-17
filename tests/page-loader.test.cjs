'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createHash } = require('node:crypto');
const { createPageLoader, publicAddress, pageUrl } = require('../backend/page-loader.cjs');
const article = '<!doctype html><html><head><title>Example article</title></head><body><main><p>' + 'A readable public article about engineering and reliable retrieval. '.repeat(5) + '</p></main><script>SECRET_SCRIPT_TEXT</script><footer>FOOTER_NOISE</footer></body></html>';
const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
const success = (data = article) => ({ status: 200, data, headers: { 'content-type': 'text/html' } });

test('retrieval is generic, identifies the app, extracts once, and shares its snapshot across reads', async () => {
  let calls = 0;
  let options;
  const reader = createPageLoader({ lookup, request: async (_url, opts) => { calls++; options = opts; return success(); } });
  const url = 'https://example.org/a';
  const first = await reader.load(url);
  const second = await reader.load(url);
  assert.equal(calls, 1);
  assert.equal(second.cached, true);
  assert.equal(first.sourceId, 'url_' + createHash('sha256').update(url).digest('base64url').slice(0, 16));
  assert.equal(first.title, 'Example article');
  assert.equal(first.text.includes('SECRET_SCRIPT_TEXT'), false);
  assert.equal(first.text.includes('FOOTER_NOISE'), false);
  assert.equal(first.html, article); // extraction must not rewrite highlighted markup
  assert.equal(first.needsBrowser, false);
  assert.match(options.headers['user-agent'], /^InsightEngine\/1\.0/);
  assert.equal(options.maxRedirects, 0);
  assert.equal(options.proxy, false);
  const pinned = await new Promise((resolve, reject) => options.httpsAgent.options.lookup('example.org', {}, (error, address) => error ? reject(error) : resolve(address)));
  assert.equal(pinned, '93.184.216.34');
});

test('deduplicates simultaneous downloads without duplicating the request', async () => {
  let release;
  let count = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const reader = createPageLoader({ lookup, request: async () => { count++; await gate; return success(); } });
  const a = reader.load('https://a.example/article');
  const b = reader.load('https://a.example/article');
  release();
  assert.deepEqual(await a, await b);
  assert.equal(count, 1);
});

test('honors Retry-After across different URLs on the same site instead of hammering it', async () => {
  let time = 1000;
  let count = 0;
  const reader = createPageLoader({ lookup, now: () => time, request: async () => { count++; return { status: 429, data: '', headers: { 'retry-after': '60' } }; } });
  await assert.rejects(reader.load('https://a.example/one'), error => error.code === 'RATE_LIMITED' && error.retryAfter === 60);
  time += 10000;
  await assert.rejects(reader.load('https://a.example/two'), error => error.code === 'RATE_LIMITED' && error.retryAfter === 50);
  assert.equal(count, 1);
});

test('expires recent snapshots and clears them explicitly', async () => {
  let time = 1000;
  let calls = 0;
  const reader = createPageLoader({ lookup, now: () => time, request: async () => { calls++; return success(); } });
  await reader.load('https://a.example/a');
  time += 5 * 60 * 1000 + 1;
  await reader.load('https://a.example/a');
  reader.clear();
  await reader.load('https://a.example/a');
  assert.equal(calls, 3);
});

test('checks redirects and DNS answers before a connection can reach a private network', async () => {
  let calls = 0;
  const reader = createPageLoader({ lookup, request: async () => { calls++; return { status: 302, data: '', headers: { location: 'http://169.254.169.254/latest/meta-data/' } }; } });
  await assert.rejects(reader.load('https://a.example/redirect'), error => error.code === 'INVALID_URL');
  assert.equal(calls, 1);
  const privateDns = createPageLoader({ lookup: async () => [{ address: '127.0.0.1', family: 4 }], request: async () => { throw new Error('must not connect'); } });
  await assert.rejects(privateDns.load('https://looks-public.example/'), error => error.code === 'INVALID_URL');
});

test('rejects mixed public/private DNS answers and normalizes numeric IP URL tricks', async () => {
  const reader = createPageLoader({ lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }] });
  await assert.rejects(reader.load('https://mixed.example/'), error => error.code === 'INVALID_URL');
  for (const url of ['http://2130706433/', 'http://0x7f000001/', 'http://[::ffff:127.0.0.1]/', 'file:///etc/passwd', 'https://user:pass@example.org/']) assert.throws(() => pageUrl(url));
  for (const address of ['10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.1.1', '100.64.0.1', '::1', 'fc00::1', 'fe80::1']) assert.equal(publicAddress(address), false, address);
  assert.equal(publicAddress('2606:4700::1111'), true);
});

test('recognizes JavaScript shells and verification pages without indexing their error message', async () => {
  const reader = createPageLoader({ lookup, request: async () => success('<html><body><div id="root"></div><script>render()</script></body></html>') });
  assert.equal((await reader.load('https://a.example/')).needsBrowser, true);
  const blocked = createPageLoader({ lookup, request: async () => success('<html><body>' + 'Verify you are human before continuing. '.repeat(4) + '</body></html>') });
  assert.equal((await blocked.load('https://b.example/')).needsBrowser, true);
});

test('supports text pages without interpreting their contents as HTML', async () => {
  const text = 'A text page containing <script>not code</script> and useful public documentation. '.repeat(4);
  const reader = createPageLoader({ lookup, request: async () => ({ status: 200, data: text, headers: { 'content-type': 'text/plain' } }) });
  const page = await reader.load('https://a.example/notes.txt');
  assert.equal(page.text, text.trim());
  assert.match(page.html, /&lt;script&gt;/);
});

test('distinguishes missing pages, authentication, unsupported content, and blocked requests', async () => {
  for (const [status, code] of [[404, 'NOT_FOUND'], [401, 'AUTH_REQUIRED'], [403, 'SOURCE_BLOCKED']]) {
    const reader = createPageLoader({ lookup, request: async () => ({ status, data: 'error', headers: {} }) });
    await assert.rejects(reader.load('https://a.example/'), error => error.code === code && error.status === status);
  }
  const pdf = createPageLoader({ lookup, request: async () => ({ status: 200, data: 'binary', headers: { 'content-type': 'application/pdf' } }) });
  await assert.rejects(pdf.load('https://a.example/report.pdf'), error => error.code === 'UNSUPPORTED_CONTENT');
});

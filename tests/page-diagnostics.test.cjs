'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { createPageLoader } = require('../backend/page-loader.cjs');
const { serverHarness } = require('./server-harness.cjs');
const { client, TestDOMParser, globalValue, articleHtml, json } = require('./frontend-test-support.cjs');
const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
const url = 'https://docs.example/article';

test('server failure retains body, headers and extracted text behind a lazy opaque reference', async () => {
  const raw = '<html><body>Denied<script>window.BAD_SCRIPT=true</script></body></html>';
  const reader = createPageLoader({ lookup, request: async () => ({ status: 403, data: raw, headers: { 'content-type': 'text/html', 'set-cookie': ['session=PRIVATE_COOKIE'], 'x-trace': 'upstream-id' } }) });
  const server = serverHarness({ loader: reader });
  const failure = await server.invoke('get', '/api/page', { query: { url } });
  assert.equal(failure.body.code, 'SOURCE_BLOCKED');
  assert.doesNotMatch(JSON.stringify(failure.body), /PRIVATE_COOKIE|BAD_SCRIPT/);
  const attempt = failure.body.attempts[0];
  assert.equal(attempt.requestSent, true); assert.equal(attempt.httpStatus, 403);
  const detail = await server.invoke('get', '/api/page-details', { query: { id: attempt.detailsId } });
  assert.equal(detail.body.details.rawResponse, raw); assert.equal(detail.body.details.extractedText, 'Denied');
  assert.equal(detail.body.details.extractedCharacters, 6); assert.equal(detail.body.details.responseHeaders['set-cookie'], '[hidden]');
  assert.doesNotMatch(JSON.stringify(detail.body), /PRIVATE_COOKIE/);
  assert.equal(detail.body.details.responseHeaders['x-trace'], 'upstream-id');
  assert.equal(detail.headers['Cache-Control'], 'no-store');
  assert.equal((await server.invoke('get', '/api/page-details', { query: { id: '../../server.js' } })).status, 404);
  assert.deepEqual(server.calls, { embeddings: 0, chat: 0, moderation: 0 });
});

test('streamed bodies are bounded, truncation is explicit, and cooldown records say no request was sent', async () => {
  let count = 0;
  const reader = createPageLoader({ lookup, request: async () => { count++; return { status: 429, data: Readable.from(['x'.repeat(1_500_000), 'y'.repeat(1_000_000)]), headers: { 'retry-after': '60' } }; } });
  let first;
  try { await reader.load(url); } catch (error) { first = error; }
  const detail = reader.getDetails(first.attempts[0].detailsId);
  assert.equal(Buffer.byteLength(detail.rawResponse), 2_000_000); assert.equal(detail.truncated, true); assert.equal(detail.retryAfter, 60);
  let next;
  try { await reader.load('https://docs.example/second'); } catch (error) { next = error; }
  assert.equal(next.attempts[0].requestSent, false); assert.equal(count, 1);
  reader.clear(); assert.equal(reader.getDetails(first.attempts[0].detailsId), null);
});

test('redirects, final URLs, times and transport error privacy are retained', async () => {
  let clock = 1000;
  const reader = createPageLoader({ lookup, now: () => clock, request: async value => {
    clock += 25;
    return value.endsWith('/article') ? { status: 302, data: 'Redirect body', headers: { location: '/final' } } : { status: 200, data: articleHtml, headers: { 'content-type': 'text/html' } };
  } });
  const page = await reader.load(url);
  assert.equal(page.attempts.length, 2); assert.equal(page.finalUrl, 'https://docs.example/final');
  assert.equal(page.attempts[0].durationMs, 25); assert.equal(page.attempts[0].startedAt, '1970-01-01T00:00:01.000Z');
  assert.equal(reader.getDetails(page.attempts[0].detailsId).rawResponse, 'Redirect body');
  const broken = createPageLoader({ lookup, request: async () => { throw Object.assign(new Error('Failed at C:\\app\\server.js\n at stack'), { code: 'ECONNRESET' }); } });
  await assert.rejects(broken.load(url), error => {
    assert.equal(error.attempts[0].requestSent, true);
    assert.doesNotMatch(JSON.stringify(error.attempts), /server\.js|at stack/); return true;
  });
});

test('opening Technical info loads raw content lazily, hides cookies, and explains unavailable browser responses', async t => {
  globalValue(t, 'DOMParser', TestDOMParser);
  let detailRequests = 0;
  const raw = '<script>window.BAD_SCRIPT=true</script><p>Denied</p>';
  t.mock.method(globalThis, 'fetch', async request => {
    if (request.startsWith('/api/page?')) return json({ ok: false, code: 'SOURCE_BLOCKED', error: 'HTTP 403', attempts: [{ method: 'server', requestedUrl: url, finalUrl: url, requestSent: true, code: 'SOURCE_BLOCKED', message: 'HTTP 403', detailsId: 'opaque', responseHeaders: { 'set-cookie': 'PRIVATE_COOKIE' } }] }, 403);
    if (request.startsWith('/api/page-details?')) { detailRequests++; return json({ ok: true, details: { rawResponse: raw, extractedText: 'Denied', extractedCharacters: 6, responseHeaders: { 'set-cookie': 'PRIVATE_COOKIE' } } }); }
    throw new TypeError('Failed to fetch');
  });
  const api = await client();
  const failure = await api.apiIngestUrl(url);
  assert.equal(detailRequests, 0);
  const details = await api.apiLoadTechnicalInfo(failure.attempts);
  assert.equal(detailRequests, 1); assert.match(details, /<script>window.BAD_SCRIPT=true<\/script>/);
  assert.match(details, /browser hides the response/); assert.match(details, /No page console messages were collected/);
  assert.doesNotMatch(details, /PRIVATE_COOKIE/); assert.match(details, /\[hidden\]/); assert.match(details, /Extracted text \(6 characters\)/);
});

test('success after a failed attempt retains both attempts and the successful raw browser response', async t => {
  globalValue(t, 'DOMParser', TestDOMParser);
  t.mock.method(globalThis, 'fetch', async request => {
    if (request.startsWith('/api/page?')) return json({ ok: false, code: 'RATE_LIMITED', error: 'HTTP 429' }, 429);
    if (request === url) return new Response(articleHtml, { headers: { 'content-type': 'text/html' } });
    return json({ ok: true, chunks_added: 1 });
  });
  const api = await client(); const result = await api.apiIngestUrl(url);
  assert.equal(result.ok, true); assert.equal(result.attempts[0].code, 'RATE_LIMITED');
  const detail = await api.apiLoadTechnicalInfo(result.attempts);
  assert.ok(detail.indexOf('HTTP 429') < detail.indexOf('browser-direct'));
  assert.match(detail, /SCRIPT_NOISE/); assert.match(detail, /indexing/);
});

test('Technical info explains no request, almost no text, and truncation without inventing data', async () => {
  const api = await client();
  const text = await api.apiLoadTechnicalInfo([{ method: 'server', requestSent: false, code: 'ALMOST_NO_TEXT', truncated: true, extractedCharacters: 0 }]);
  assert.match(text, /No request was sent/); assert.match(text, /may need JavaScript/); assert.match(text, /cut off/); assert.match(text, /not available/);
});

test('large JSON envelopes do not truncate a supported page snapshot before parsing', async t => {
  const { snapshot } = require('./frontend-test-support.cjs');
  const page = { ...snapshot(url), html: articleHtml + '<!--' + 'x'.repeat(1_200_000) + '-->', text: 'Article words. '.repeat(70_000) };
  t.mock.method(globalThis, 'fetch', async request => request.startsWith('/api/page?') ? json({ ok: true, page }) : json({ ok: true, chunks_added: 1 }));
  const result = await (await client()).apiIngestUrl(url);
  assert.equal(result.ok, true);
});

test('an invalid response from our server uses the fallback message and keeps the response for inspection', async t => {
  t.mock.method(globalThis, 'fetch', async request => request.startsWith('/api/page?') ? new Response('<html>Unexpected server response</html>', { status: 500 }) : Promise.reject(new TypeError('CORS')));
  const api = await client(); const result = await api.apiIngestUrl(url);
  assert.equal(result.code, 'UNKNOWN');
  assert.equal(result.message, 'Something went wrong while loading this page. Try again, or try a different page.');
  assert.match(await api.apiLoadTechnicalInfo(result.attempts), /<html>Unexpected server response<\/html>/);
});

test('closing Technical info cancels the current request and sends no further raw-response requests', async t => {
  const controller = new AbortController(); let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; controller.abort(); return json({ ok: true, details: { rawResponse: 'first' } }); });
  const api = await client();
  await api.apiLoadTechnicalInfo([{ detailsId: 'first' }, { detailsId: 'second' }], controller.signal);
  assert.equal(calls, 1);
});

test('partial failed response streams retain the received bytes and transport error code', async () => {
  async function* brokenStream() { yield Buffer.from('<html><body>Partial content'); throw Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' }); }
  const reader = createPageLoader({ lookup, request: async () => ({ status: 200, headers: { 'content-type': 'text/html' }, data: brokenStream() }) });
  await assert.rejects(reader.load(url), error => {
    const detail = reader.getDetails(error.attempts[0].detailsId);
    assert.equal(detail.rawResponse, '<html><body>Partial content');
    assert.equal(detail.originalCode, 'ECONNRESET'); return true;
  });
});

test('the production raw-content component renders markup as escaped text and never executes it', () => {
  const path = require('node:path'); const vm = require('node:vm');
  const { createRequire } = require('node:module');
  const frontRequire = createRequire(path.resolve(__dirname, '../frontend/package.json'));
  const { buildSync } = frontRequire('esbuild');
  const code = buildSync({ entryPoints: [path.resolve(__dirname, '../frontend/src/components/TechnicalInfoDialog.jsx')], bundle: true, format: 'cjs', platform: 'node', write: false, packages: 'external', loader: { '.txt': 'text' }, define: { 'import.meta.env.VITE_API_BASE': "''", 'import.meta.env.BASE_URL': "'/mvps/rag/'" } }).outputFiles[0].text;
  const module_ = { exports: {} }; const context = { module: module_, exports: module_.exports, require: frontRequire };
  vm.runInNewContext(code, context);
  const React = frontRequire('react'); const { renderToStaticMarkup } = frontRequire('react-dom/server');
  const raw = '<script>globalThis.BAD_SCRIPT=true</script><img src=x onerror="bad()">';
  const markup = renderToStaticMarkup(React.createElement(module_.exports.TechnicalInfoText, { text: raw }));
  assert.match(markup, /&lt;script&gt;/); assert.doesNotMatch(markup, /<script|<img/); assert.match(markup, /&lt;img/);
  assert.equal(context.BAD_SCRIPT, undefined);
});

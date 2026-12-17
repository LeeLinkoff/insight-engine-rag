'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { load } = require('../backend/node_modules/cheerio');
const { client, TestDOMParser, globalValue, articleText, articleHtml, snapshot, json } = require('./frontend-test-support.cjs');
const url = 'https://news.example/article';

test('all URLs retrieve a snapshot then submit the unchanged document indexing contract', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async request => request.startsWith('/api/page?') ? json({ ok: true, page: snapshot(url) }) : json({ ok: true, chunks_added: 3 }));
  const api = await client();
  const progress = [];
  const result = await api.apiIngestUrl(url, value => progress.push(value));
  assert.equal(result.ok, true); assert.equal(result.chunksAdded, 3); assert.equal(result.retrieval.method, 'server');
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/page?url=' + encodeURIComponent(url));
  const [request, options] = fetch.mock.calls[1].arguments;
  assert.equal(request, '/api/ingest'); assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), { docs: [{ id: 'url_' + createHash('sha256').update(url).digest('base64url').slice(0, 16), text: articleText, meta: { title: 'Product return', source_url: url } }] });
  assert.equal(progress.some(item => item.stage === 'server'), true); assert.equal(progress.some(item => item.stage === 'indexing'), true);
});
test('ordinary non-Wikipedia URLs fall back to the browser and explain the server failure', async t => {
  globalValue(t, 'DOMParser', TestDOMParser);
  const fetch = t.mock.method(globalThis, 'fetch', async request => {
    if (request.startsWith('/api/page?')) return json({ ok: false, code: 'RATE_LIMITED', error: 'The website returned HTTP 429 to the server.' }, 429);
    if (request === url) return new Response(articleHtml, { headers: { 'content-type': 'text/html' } });
    if (request === '/api/ingest') return json({ ok: true, chunks_added: 2 });
    throw new Error('Unexpected request');
  });
  const result = await (await client()).apiIngestUrl(url);
  assert.equal(result.ok, true); assert.equal(result.retrieval.method, 'browser-direct'); assert.match(result.retrieval.attempts[0].message, /HTTP 429/);
  assert.equal(fetch.mock.calls[1].arguments[1].credentials, 'omit');
  assert.equal(JSON.parse(fetch.mock.calls[2].arguments[1].body).docs[0].text.includes('SCRIPT_NOISE'), false);
});
test('the proven public content API remains an optional adapter within the common flow', async t => {
  globalValue(t, 'DOMParser', TestDOMParser);
  const wikiUrl = 'https://en.wikipedia.org/wiki/Return_policy';
  const fetch = t.mock.method(globalThis, 'fetch', async request => {
    if (request.startsWith('/api/page?')) return json({ ok: false, code: 'RATE_LIMITED', error: 'HTTP 429 on server' }, 429);
    if (request === wikiUrl) throw new TypeError('CORS');
    if (request === 'https://en.wikipedia.org/w/rest.php/v1/page/Return_policy/html') return new Response(articleHtml, { headers: { 'content-type': 'text/html' } });
    return json({ ok: true, chunks_added: 1 });
  });
  const result = await (await client()).apiIngestUrl(wikiUrl);
  assert.equal(result.ok, true); assert.equal(result.retrieval.method, 'browser-api');
  const doc = JSON.parse(fetch.mock.calls.at(-1).arguments[1].body).docs[0];
  assert.equal(doc.meta.source_url, wikiUrl); assert.equal(doc.id, 'url_' + createHash('sha256').update(wikiUrl).digest('base64url').slice(0, 16));
});
test('blocked pages explain the known website failure and never start indexing', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async request => {
    if (request.startsWith('/api/page?')) return json({ ok: false, code: 'SOURCE_BLOCKED', error: 'The website returned HTTP 403 to the server.' }, 403);
    throw new TypeError('CORS');
  });
  const result = await (await client()).apiIngestUrl(url);
  assert.equal(result.ok, false); assert.equal(result.code, 'SOURCE_BLOCKED'); assert.equal(result.message, "This website doesn't allow automated tools to read this page. Many similar tools run into the same thing. Try a different page.");
  assert.equal(result.attempts[1].responseHidden, true);
  assert.equal(fetch.mock.calls.some(call => call.arguments[0] === '/api/ingest'), false);
});
test('all previews reuse the indexed snapshot without a second page download', async t => {
  globalValue(t, 'DOMParser', TestDOMParser);
  const fetch = t.mock.method(globalThis, 'fetch', async request => request.startsWith('/api/page?') ? json({ ok: true, page: snapshot(url) }) : json({ ok: true, chunks_added: 1 }));
  const api = await client();
  assert.equal((await api.apiIngestUrl(url)).ok, true);
  const result = await api.apiGetHighlightDocument(url, '</script><script>unexpected()</script>');
  assert.equal(result.ok, true); assert.equal(result.cached, true); assert.equal(fetch.mock.callCount(), 2);
  const $ = load(result.html);
  assert.equal($('base').attr('href'), url); assert.equal($('script').length, 2); assert.equal($('script').first().text().includes('\\u003c/script>'), true);
  assert.equal($('form, input').length, 0); assert.equal(result.html.includes('SCRIPT_NOISE'), false);
});
test('Clear Store also clears the local page snapshots used by previews', async t => {
  globalValue(t, 'DOMParser', TestDOMParser);
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async request => {
    if (request.startsWith('/api/page?')) { reads++; return json({ ok: true, page: snapshot(url) }); }
    if (request === '/api/clear') return json({ ok: true, cleared_chunks: 1, cleared_sources: 1 });
    return json({ ok: true, chunks_added: 1 });
  });
  const api = await client(); await api.apiIngestUrl(url); await api.apiClearStore();
  assert.equal((await api.apiGetHighlightDocument(url, 'return')).ok, true); assert.equal(reads, 2);
});
test('missing pages and invalid URLs stop before unnecessary fallback attempts', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => json({ ok: false, code: 'NOT_FOUND', error: 'The website returned HTTP 404.' }, 404));
  const api = await client(); assert.equal((await api.apiIngestUrl(url)).code, 'NOT_FOUND'); assert.equal(fetch.mock.callCount(), 1);
  assert.equal((await api.apiIngestUrl('javascript:alert(1)')).code, 'INVALID_URL'); assert.equal(fetch.mock.callCount(), 1);
});
test('browser rate limits stop without further website requests', async t => {
  globalValue(t, 'DOMParser', TestDOMParser);
  const fetch = t.mock.method(globalThis, 'fetch', async request => request.startsWith('/api/page?') ? json({ ok: false, code: 'RATE_LIMITED', error: 'Server rate limited' }, 429) : new Response('limited', { status: 429 }));
  assert.equal((await (await client()).apiIngestUrl(url)).code, 'BROWSER_RATE_LIMITED'); assert.equal(fetch.mock.callCount(), 2);
});

test('native AbortErrors with read-only numeric codes keep the correct server and website timeout messages', async t => {
  let serverTimeout = true;
  t.mock.method(globalThis, 'fetch', async request => {
    if (request.startsWith('/api/page?')) {
      if (serverTimeout) throw new DOMException('Server request aborted', 'AbortError');
      return json({ ok: false, code: 'SOURCE_BLOCKED', error: 'HTTP 403' }, 403);
    }
    if (serverTimeout) throw new TypeError('CORS');
    throw new DOMException('Website request aborted', 'AbortError');
  });
  const first = await (await client()).apiIngestUrl(url);
  assert.equal(first.code, 'SERVER_UNREACHABLE');
  assert.match(first.message, /couldn't reach our server/);
  serverTimeout = false;
  const second = await (await client()).apiIngestUrl(url);
  assert.equal(second.code, 'SOURCE_TIMEOUT'); assert.match(second.message, /took too long/);
});
test('source passages and all URL shapes use the shared highlight view', async () => {
  const api = await client();
  assert.equal(api.sourceHighlightText({ snippet: 'This domain is for use in documentation examples.' }, 'tetsing'), 'This domain is for use in documentation examples.');
  assert.equal(api.sourceHighlightText({ snippet: 'This domain is for use in documenta…' }, 'tetsing'), 'This domain is for use in');
  for (const value of [url, 'https://en.wikipedia.org/wiki/Return_policy', 'https://docs.other.example/path?version=1']) {
    const route = new URL(api.buildHighlightProxyUrl(value, 'some phrase'), 'https://leelinkoff.com');
    assert.equal(route.pathname, '/mvps/rag/'); assert.equal(route.searchParams.get('source'), value); assert.equal(route.searchParams.get('view'), 'highlight'); assert.equal(route.searchParams.get('q'), 'some phrase');
  }
});
test('retains friendly OpenAI errors and legacy page-download error context', async t => {
  t.mock.method(console, 'error', () => {});
  const api = await client(); assert.match(api.friendlyErrorMessage('invalid_api_key'), /API key is missing or invalid/); assert.match(api.friendlyErrorMessage('insufficient_quota'), /run out of credits/);
  assert.match(api.friendlyErrorMessage('Cheerio fetch failed: ERR_BAD_REQUEST Request failed with status code 429'), /requested website is limiting/);
  assert.match(api.friendlyErrorMessage('Cheerio fetch failed: ERR_BAD_REQUEST Request failed with status code 403'), /requested page/);
});

test('distinguishes an absent API base from the explicitly empty production value', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('must not fetch'); });
  const absent = await client(undefined);
  assert.ok(absent.API_BASE_ERROR);
  assert.equal(absent.buildHighlightProxyUrl(url, 'return'), null);
  assert.equal((await absent.apiIngestUrl(url)).code, 'CONFIGURATION_ERROR');
  assert.equal(fetch.mock.callCount(), 0);
  const sameOrigin = await client('');
  assert.equal(sameOrigin.API_BASE_ERROR, null);
  assert.match(sameOrigin.buildHighlightProxyUrl(url, 'return'), /^\/mvps\/rag\//);
});

test('each question sends the chosen moderation setting, defaulting to enabled', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_request, options) => { requests.push(JSON.parse(options.body)); return json({ ok: true, answer: 'Grounded answer.', sources: [], safety: { enabled: requests.at(-1).moderation_enabled, checked: requests.at(-1).moderation_enabled, flagged: false } }); });
  const api = await client();
  await api.apiRunQuery('Question one');
  const off = await api.apiRunQuery('Question two', { moderationEnabled: false });
  await api.apiRunQuery('Question three', { moderationEnabled: true });
  assert.deepEqual(requests.map(item => item.moderation_enabled), [true, false, true]);
  assert.equal(off.safety.enabled, false);
});

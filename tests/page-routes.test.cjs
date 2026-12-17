'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { serverHarness } = require('./server-harness.cjs');
const { PageLoadError } = require('../backend/page-loader.cjs');
const text = 'A public engineering document explains reliable retrieval and source citations. '.repeat(5);

test('GET /api/page returns retrieval metadata without making any OpenAI calls', async () => {
  const page = { url: 'https://example.org/article', title: 'Article', text, html: '<html><body>Article</body></html>', method: 'server', fetchedAt: 1000 };
  const server = serverHarness({ loader: { load: async () => page, clear() {} } });
  const response = await server.invoke('get', '/api/page', { query: { url: page.url } });
  assert.equal(response.status, 200); assert.equal(response.body.ok, true); assert.equal(response.body.page, page);
  assert.equal(response.headers['Cache-Control'], 'no-store'); assert.deepEqual(server.calls, { embeddings: 0, chat: 0, moderation: 0 });
});

test('retrieval errors retain status, reason code and Retry-After for the client fallback', async () => {
  const server = serverHarness({ loader: { load: async () => { throw new PageLoadError('RATE_LIMITED', 'The website returned HTTP 429.', 429, 60); }, clear() {} } });
  const response = await server.invoke('get', '/api/page', { query: { url: 'https://example.org/' } });
  assert.equal(response.status, 429); assert.equal(response.body.code, 'RATE_LIMITED'); assert.equal(response.body.retry_after, 60); assert.equal(response.headers['Retry-After'], '60');
  assert.equal(server.calls.embeddings, 0);
});

test('legacy URL ingestion retains partial-failure response fields and full-URL source IDs', async () => {
  const url = 'https://example.org/shared/long/prefix/one';
  const server = serverHarness({ loader: { load: async value => { if (value.endsWith('/bad')) throw new PageLoadError('SOURCE_BLOCKED', 'HTTP 403', 403); return { title: 'Article', text, needsBrowser: false }; }, clear() {} } });
  const response = await server.invoke('post', '/api/ingest-urls', { body: { urls: [url, 'https://example.org/bad'] } });
  assert.equal(response.body.ok, true); assert.equal(response.body.urls_received, 2); assert.equal(response.body.urls_ingested, 1); assert.equal(response.body.errors.length, 1);
  assert.match(response.body.errors[0].error, /403/); assert.ok(response.body.chunks_added > 0); assert.ok(response.body.total_chunks > 0);
  const peek = await server.invoke('get', '/api/debug/peek');
  assert.equal(peek.body.rows[0].source_id, 'url_' + createHash('sha256').update(url).digest('base64url').slice(0, 16));
});

test('legacy all-failed URL ingestion returns its per-URL errors and does not embed', async () => {
  const server = serverHarness({ loader: { load: async () => { throw new PageLoadError('RATE_LIMITED', 'HTTP 429', 429, 30); }, clear() {} } });
  const response = await server.invoke('post', '/api/ingest-urls', { body: { urls: ['https://example.org/'] } });
  assert.equal(response.body.ok, false); assert.equal(response.body.urls_ingested, 0); assert.equal(response.body.chunks_added, 0); assert.match(response.body.errors[0].error, /429/); assert.equal(server.calls.embeddings, 0);
});

test('Clear Store also clears server retrieval snapshots while preserving its response contract', async () => {
  let clears = 0;
  const server = serverHarness({ loader: { load: async () => ({}), clear() { clears++; } } });
  const response = await server.invoke('delete', '/api/clear');
  assert.equal(clears, 1); assert.equal(response.body.ok, true); assert.equal(response.body.cleared_chunks, 0); assert.equal(response.body.cleared_sources, 0);
});

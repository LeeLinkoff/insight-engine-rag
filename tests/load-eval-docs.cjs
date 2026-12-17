'use strict';
const fixture = require('./fixtures/eval-docs.json');

// Public fixture data only. Never read a key: the running backend owns embeddings.
async function loadEvalDocs({ baseUrl = process.env.EVAL_BASE_URL || 'http://127.0.0.1:3001', fetcher = fetch } = {}) {
  const response = await fetcher(baseUrl + '/api/ingest', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(fixture), signal: AbortSignal.timeout(60000)
  });
  const data = await response.json();
  if (!response.ok || !data.ok || !Number.isInteger(data.chunks_added) || data.chunks_added < fixture.docs.length) {
    throw new Error('Fixed document ingestion failed: HTTP ' + response.status + ', ' + JSON.stringify(data));
  }
  console.log('Loaded', fixture.docs.length, 'fixed eval documents;', data.chunks_added, 'chunks added.');
  return data;
}
module.exports = { loadEvalDocs };
if (require.main === module) loadEvalDocs().catch(error => { console.error(error.message); process.exitCode = 1; });

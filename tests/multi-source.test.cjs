'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { serverHarness } = require('./server-harness.cjs');

// The former batch smoke test, using the real ingestion/query routes and answer
// component with mocked OpenAI services. Its store belongs only to this test.
const docs = [
  { id: 'coffee_a', text: 'Caffeine blocks adenosine receptors in the brain, which is why coffee makes people feel more alert.', meta: { title: 'Doc Coffee A', company: 'TestCo' } },
  { id: 'coffee_b', text: 'Coffee increases alertness because caffeine prevents adenosine from binding to its receptors in the brain.', meta: { title: 'Doc Coffee B', company: 'TestCo' } }
];
const answer = 'Caffeine blocks adenosine receptors, making people feel more alert. [1|TestCo|coffee_a][2|TestCo|coffee_b]';
const frontRequire = createRequire(path.resolve(__dirname, '../frontend/package.json'));
const componentCode = frontRequire('esbuild').buildSync({
  entryPoints: [path.resolve(__dirname, '../frontend/src/components/AnswerCard.jsx')],
  bundle: true, format: 'cjs', platform: 'node', packages: 'external', write: false
}).outputFiles[0].text;
const component = { exports: {} };
vm.runInNewContext(componentCode, { module: component, exports: component.exports, require: frontRequire });

test('two ingested documents produce multi-source retrieval and a completed safety pass in the answer card', async () => {
  const server = serverHarness({ chatAnswer: answer });

  // Seed an old document so clearing the isolated store is exercised as well.
  await server.invoke('post', '/api/ingest', { body: { docs: [{ id: 'stale', text: 'An unrelated old document.' }] } });
  const cleared = await server.invoke('delete', '/api/clear');
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.ok, true);
  assert.equal(cleared.body.cleared_chunks, 1);
  assert.equal(cleared.body.cleared_sources, 1);
  const empty = await server.invoke('get', '/api/health');
  assert.equal(empty.body.ok, true);
  assert.equal(empty.body.chunks, 0);
  assert.deepEqual(Object.keys(empty.body.sources), []);

  const ingested = await server.invoke('post', '/api/ingest', { body: { docs } });
  assert.equal(ingested.status, 200);
  assert.equal(ingested.body.ok, true);
  assert.equal(ingested.body.chunks_added, 2);
  assert.equal(ingested.body.total_chunks, 2);

  const response = await server.invoke('post', '/api/query', {
    body: { question: 'Why does coffee make people feel more alert?', topK: 4 }
  });
  assert.equal(response.status, 200);
  const result = response.body;
  assert.equal(result.ok, true);
  assert.equal(result.answer, answer);
  assert.deepEqual(Array.from(result.sources, source => source.source_id).sort(), ['coffee_a', 'coffee_b']);
  assert.equal(result.source_diversity.unique_sources, 2);
  assert.equal(result.source_diversity.total_chunks_used, 2);
  assert.equal(result.source_diversity.single_source_warning, false);
  assert.equal(server.calls.moderation, 1);
  assert.equal(result.safety.enabled, true);
  assert.equal(result.safety.checked, true);
  assert.equal(result.safety.flagged, false);

  const html = frontRequire('react-dom/server').renderToStaticMarkup(
    frontRequire('react').createElement(component.exports.default, {
      answer: result.answer, safety: result.safety, sourceDiversity: result.source_diversity
    })
  );
  assert.match(html, /Passed content safety and source-diversity checks/);
  assert.doesNotMatch(html, /grounded in a single source|withheld|was not checked/);
});

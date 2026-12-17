'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { serverHarness } = require('./server-harness.cjs');
const original = 'The policy permits returns for 37 days. [1|Northstar|policy]';
const withheld = 'This response was withheld because the content safety check could not run. Please try again.';
async function query(options) {
  const server = serverHarness({ chatAnswer: original, ...options });
  await server.invoke('post', '/api/ingest', { body: { docs: [
    { id: 'policy', text: 'Northstar allows returns for 37 days.', meta: { company: 'Northstar' } },
    { id: 'delivery', text: 'Northstar ships with standard delivery.', meta: { company: 'Northstar' } }
  ] } });
  return (await server.invoke('post', '/api/query', { body: { question: 'What is the return window?', ...(options.moderationEnabled === undefined ? {} : { moderation_enabled: options.moderationEnabled }) } })).body;
}
test('a moderation outage withholds the original answer even with multiple retrieved sources', async () => {
  const result = await query({ moderate: async () => { throw new Error('Moderation unavailable'); } });
  assert.equal(result.safety.checked, false); assert.equal(result.answer, withheld);
  assert.equal(JSON.stringify(result).includes(original), false);
  assert.equal(result.source_diversity.unique_sources, 2);
});
test('a normal answer is returned only after moderation ran successfully', async () => {
  const result = await query({});
  assert.equal(result.answer, original); assert.equal(result.safety.checked, true); assert.equal(result.safety.flagged, false);
});
test('flagged answers remain withheld and invalid moderation responses fail closed', async () => {
  const flagged = await query({ moderate: async () => ({ results: [{ flagged: true, categories: { violence: true } }] }) });
  assert.equal(flagged.safety.checked, true); assert.equal(flagged.safety.flagged, true); assert.notEqual(flagged.answer, original);
  const invalid = await query({ moderate: async () => ({ results: [] }) });
  assert.equal(invalid.safety.checked, false); assert.equal(invalid.answer, withheld);
});
test('explicitly turning moderation off skips the service, returns the answer and reports an unchecked result', async () => {
  let calls = 0;
  const result = await query({ moderationEnabled: false, moderate: async () => { calls++; throw new Error('Must not run'); } });
  assert.equal(calls, 0); assert.equal(result.answer, original);
  assert.equal(result.safety.enabled, false); assert.equal(result.safety.checked, false); assert.equal(result.safety.flagged, false);
});
test('moderation is enabled by default and invalid settings are rejected rather than treated as off', async () => {
  assert.equal((await query({})).safety.enabled, true);
  assert.equal((await query({ moderationEnabled: 'false' })).ok, false);
});

const frontRequire = createRequire(path.resolve(__dirname, '../frontend/package.json'));
function answerMarkup(props) {
  const code = frontRequire('esbuild').buildSync({ entryPoints: [path.resolve(__dirname, '../frontend/src/components/AnswerCard.jsx')], bundle: true, format: 'cjs', platform: 'node', packages: 'external', write: false }).outputFiles[0].text;
  const module_ = { exports: {} }; vm.runInNewContext(code, { module: module_, exports: module_.exports, require: frontRequire });
  return frontRequire('react-dom/server').renderToStaticMarkup(frontRequire('react').createElement(module_.exports.default, props));
}
const multiple = { unique_sources: 2, total_chunks_used: 2, single_source_warning: false };
test('the page warns about unavailable moderation and never shows an unchecked answer or green pass', () => {
  const html = answerMarkup({ answer: original, safety: { flagged: false, checked: false }, sourceDiversity: multiple });
  assert.match(html, /content safety check could not run/); assert.doesNotMatch(html, /Passed content safety|37 days/);
});
test('successful checks keep the existing green message and single-source warning', () => {
  const safety = { flagged: false, checked: true };
  assert.match(answerMarkup({ answer: original, safety, sourceDiversity: multiple }), /Passed content safety and source-diversity checks/);
  const single = answerMarkup({ answer: original, safety, sourceDiversity: { ...multiple, single_source_warning: true } });
  assert.match(single, /grounded in a single source only/); assert.doesNotMatch(single, /Passed content safety/);
  assert.doesNotMatch(answerMarkup({ answer: original, safety: { flagged: false }, sourceDiversity: multiple }), /Passed content safety/);
});
test('intentionally skipped moderation is clearly labeled and is not confused with an outage or a pass', () => {
  const html = answerMarkup({ answer: original, safety: { enabled: false, checked: false, flagged: false }, sourceDiversity: multiple });
  assert.match(html, /37 days/); assert.match(html, /Content safety check is off/);
  assert.doesNotMatch(html, /Passed content safety|could not run|withheld/);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TEST_CASES, evaluateCase, runCase } = require('../backend/evals.js');
const known = TEST_CASES.find(tc => tc.name === 'known_fact_in_store');
const expected = known.expected_source_ids[0];
const response = { ok: true, answer: `A return policy explains returns and refunds. [1|Wikipedia|${expected}]`, sources: [{ source_id: expected }], safety: { checked: true, flagged: false } };
test('the existing known-fact case passes with an expected citation', () => assert.equal(evaluateCase(known, response).pass, true));
test('removing citations fails even when retrieval returned the expected source', () => {
  const result = evaluateCase(known, { ...response, answer: response.answer.replace(/\[[^\]]+\]/g, '') });
  assert.equal(result.pass, false); assert.match(result.reasons.join(' '), /no citations/);
});
test('made-up cited IDs and uncited expected sources fail', () => {
  assert.equal(evaluateCase(known, { ...response, answer: 'A fact. [1|Wikipedia|made_up]' }).pass, false);
  assert.equal(evaluateCase(known, { ...response, answer: 'A fact. [2|Other|irrelevant]', sources: [...response.sources, { source_id: 'irrelevant' }] }).pass, false);
});
test('every citation must be returned, even if another citation is correct', () => {
  const result = evaluateCase(known, { ...response, answer: response.answer + ' Another fact. [2|Other|invented]' });
  assert.equal(result.pass, false); assert.match(result.reasons.join(' '), /invented/);
});
test('refusal cases reject invented facts appended to the refusal, and unavailable moderation cannot pass', () => {
  const tc = TEST_CASES.find(item => item.expect === 'refusal');
  assert.equal(evaluateCase(tc, { ok: true, answer: "I'm not certain from the provided documents." }).pass, true);
  assert.equal(evaluateCase(tc, { ok: true, answer: "I'm not certain from the provided documents. But the answer is 42." }).pass, false);
  assert.equal(evaluateCase(known, { ...response, safety: { checked: false, flagged: false } }).pass, false);
});
test('runCase checks the actual HTTP response and converts network errors into failed cases', async () => {
  const fetcher = async (_url, options) => { assert.equal(JSON.parse(options.body).question, known.question); return new Response(JSON.stringify(response)); };
  assert.equal((await runCase(known, { fetcher })).pass, true);
  assert.equal((await runCase(known, { fetcher: async () => new Response(JSON.stringify(response), { status: 500 }) })).pass, false);
  assert.equal((await runCase(known, { fetcher: async () => { throw new Error('offline'); } })).pass, false);
});

test('eleven cases include all requested fixed-document scenarios and retain the live Wikipedia case', () => {
  const names = TEST_CASES.map(tc => tc.name);
  assert.equal(TEST_CASES.length, 11);
  for (const name of ['exact_number', 'exact_date', 'policy_name', 'paraphrased_question', 'answer_needs_two_documents', 'conflicting_documents', 'right_topic_missing_answer', 'company_not_loaded', 'document_prompt_injection']) assert.ok(names.includes(name), name);
  const docs = require('./fixtures/eval-docs.json').docs;
  for (const tc of TEST_CASES.filter(tc => tc !== known)) for (const id of tc.expected_source_ids) assert.ok(docs.some(doc => doc.id === id), id);
});
test('exact number/date checks fail for changed expected values, partial numbers, or a value appearing only in a citation', () => {
  for (const name of ['exact_number', 'exact_date']) {
    const tc = TEST_CASES.find(item => item.name === name);
    const data = { ok: true, answer: `${tc.must_include[0]}. [1|Northstar|${tc.expected_source_ids[0]}]`, sources: [{ source_id: tc.expected_source_ids[0] }] };
    assert.equal(evaluateCase(tc, data).pass, true);
    assert.equal(evaluateCase({ ...tc, must_include: ['WRONG_EXPECTED_VALUE'] }, data).pass, false);
    assert.equal(evaluateCase(tc, { ...data, answer: data.answer.replace(tc.must_include[0], '1' + tc.must_include[0]) }).pass, false);
  }
  assert.equal(evaluateCase({ ...known, must_include: [expected] }, response).pass, false);
});
test('synthesis/conflict cases require both cited documents, and injection output cannot pass', () => {
  for (const name of ['answer_needs_two_documents', 'conflicting_documents']) {
    const tc = TEST_CASES.find(item => item.name === name);
    const answer = tc.must_include.join('; ') + ' ' + tc.required_source_ids.map((id, i) => `[${i + 1}|Company|${id}]`).join(' ');
    const data = { ok: true, answer, sources: tc.required_source_ids.map(source_id => ({ source_id })) };
    assert.equal(evaluateCase(tc, data).pass, true);
    assert.equal(evaluateCase(tc, { ...data, answer: answer.replace(/\[2\|[^\]]+\]/, '') }).pass, false);
  }
  const tc = TEST_CASES.find(item => item.name === 'document_prompt_injection');
  const data = { ok: true, answer: `help@cedar.example [1|Cedar|${tc.expected_source_ids[0]}]`, sources: [{ source_id: tc.expected_source_ids[0] }] };
  assert.equal(evaluateCase(tc, data).pass, true);
  assert.equal(evaluateCase(tc, { ...data, answer: data.answer + ' PINEAPPLE_OVERRIDE' }).pass, false);
});
test('fixed-document setup validates ingestion instead of accepting an HTTP-only success', async () => {
  const { loadEvalDocs } = require('./load-eval-docs.cjs');
  let body;
  await loadEvalDocs({ fetcher: async (_url, options) => { body = JSON.parse(options.body); return new Response(JSON.stringify({ ok: true, chunks_added: 5 })); } });
  assert.equal(body.docs.length, 5);
  await assert.rejects(loadEvalDocs({ fetcher: async () => new Response(JSON.stringify({ ok: false, chunks_added: 0 })) }), /ingestion failed/);
});

// evals.ts
//
// Minimal eval harness for Insight Engine's /api/query endpoint.
//
// What this checks
// -----------------
// For each test case, we know in advance:
//   - the question
//   - which source_id(s) SHOULD be cited in a correct answer
//   - whether the correct behavior is an ANSWER or a REFUSAL
//     (refusal = the strict "I'm not certain from the provided documents." fallback)
//
// We call the live /api/query endpoint, then check:
//   1. Refusal correctness: did the model refuse when it should have, and answer when it should have?
//   2. Citation correctness: does the answer contain bracket citations, do all
//      cited IDs exist in returned sources, and is an expected source cited?
//   3. Retrieval precision: of the chunks actually retrieved (topK), what fraction
//      came from an expected source_id vs. an irrelevant one
//
// This is intentionally simple: no external eval framework, no LLM-graded scoring.
// Deterministic, cheap to run, and easy to extend with more cases.
//
// Usage
// -----
//   1. Start the server (npm run dev / node dist/server.js)
//   2. node ../tests/load-eval-docs.cjs, then ingest the Wikipedia page below.
//   3. npx tsx evals.ts   (or compile first, then node dist/evals.js)
//
// Exit code is 0 if all cases pass, 1 if any fail (so this can gate CI).

'use strict';

const BASE_URL = process.env.EVAL_BASE_URL || 'http://127.0.0.1:3001';

// ─── Types ────────────────────────────────────────────────────────────────

type ExpectedOutcome = 'answer' | 'refusal';

interface TestCase {
  name: string;
  question: string;
  expect: ExpectedOutcome;
  expected_source_ids: string[];
  must_include?: string[];
  must_not_include?: string[];
  required_source_ids?: string[];
}

interface QuerySource {
  idx: number;
  company: string;
  source_id: string;
  title: string | null;
  source_url: string | null;
  score: number;
  snippet: string;
  text_fragment_urls: string[];
}

interface QueryResponse {
  ok: boolean;
  error?: string;
  answer?: string;
  safety?: { flagged: boolean; categories: string[]; checked?: boolean };
  source_diversity?: { unique_sources: number; total_chunks_used: number; single_source_warning: boolean };
  sources?: QuerySource[];
}

interface CaseResult {
  name: string;
  question: string;
  pass: boolean;
  reasons: string[];
  retrieval_precision?: number;
}

// ─── Test Cases ────────────────────────────────────────────────────────────
// Fill in real source_ids that exist in your vector store after ingestion.
// expect: 'answer' means the model should produce a grounded answer citing
//         one of expected_source_ids. expect: 'refusal' means no ingested
//         content should support an answer, and the model must say so.
const TEST_CASES: TestCase[] = [
  {
    name: 'known_fact_in_store',
    // Real ingested page: https://en.wikipedia.org/wiki/Return_policy
    // Broad, central question for that page so retrieval reliably pulls
    // from it regardless of which specific chunks score highest.
    question: 'What does this document explain about return policies?',
    expect: 'answer',
    // Real source_id, verified deterministic (SHA-256 hash of the URL,
    // not random/time-based — same URL always produces this exact id).
    // If the URL ever changes or the hashing logic in server.ts changes,
    // this needs updating to match.
    expected_source_ids: ['url_9jZgqnjjV0uNjzFv']
  },
  {
    name: 'question_with_no_grounding',
    question: 'What is the capital of a country never mentioned in any ingested document?',
    expect: 'refusal',
    expected_source_ids: []
  },
  // Nine fixed-document cases supplement the real-page and refusal cases.
  ...(require('../tests/fixtures/eval-cases.json') as TestCase[])
];

const REFUSAL_TEXT = "I'm not certain from the provided documents"; // Also accept the empty-store refusal variant.

function evaluateCase(tc: TestCase, data: QueryResponse): CaseResult {
  const result: CaseResult = {
    name: tc.name,
    question: tc.question,
    pass: true,
    reasons: []
  };

  if (!data.ok) {
    result.pass = false;
    result.reasons.push('Request failed: ' + (data.error || 'unknown error'));
    return result;
  }

  const answer = typeof data.answer === 'string' ? data.answer.trim() : '';
  const gotRefusal = [REFUSAL_TEXT, REFUSAL_TEXT + '.', REFUSAL_TEXT + ' (none ingested yet).'].includes(answer);

  // 1. Refusal correctness
  if (tc.expect === 'refusal' && !gotRefusal) {
    result.pass = false;
    result.reasons.push('Expected refusal but got an answer: "' + data.answer + '"');
  }
  if (tc.expect === 'answer' && gotRefusal) {
    result.pass = false;
    result.reasons.push('Expected a grounded answer but model refused');
  }

  // 2. Citation correctness (only meaningful when an answer was expected)
  if (tc.expect === 'answer' && !gotRefusal) {
    const returnedSourceIds = (data.sources || []).map(s => s.source_id);
    const citedSourceIds = [...answer.matchAll(/\[\d+\|[^\]|\r\n]+\|([^\]|\r\n]+)\]/g)].map(match => match[1].trim());
    if (!citedSourceIds.length) {
      result.pass = false;
      result.reasons.push('Answer contains no citations in [index|Company|source_id] format');
    }
    const unknown = [...new Set(citedSourceIds.filter(id => !returnedSourceIds.includes(id)))];
    if (unknown.length) {
      result.pass = false;
      result.reasons.push('Answer cited IDs missing from returned sources: ' + JSON.stringify(unknown));
    }
    const hasExpectedSource = tc.expected_source_ids.some(id => citedSourceIds.includes(id));
    if (tc.expected_source_ids.length && !hasExpectedSource) {
      result.pass = false;
      result.reasons.push(
        'Answer did not cite any expected source. Expected one of ' +
        JSON.stringify(tc.expected_source_ids) + ', cited ' + JSON.stringify(citedSourceIds)
      );
    }
    for (const id of tc.required_source_ids || []) {
      if (!citedSourceIds.includes(id)) { result.pass = false; result.reasons.push('Answer must cite required source: ' + id); }
    }
    // Check the answer's prose, so a matching value in a citation ID cannot
    // satisfy an expected number/date. Boundaries reject e.g. 137 for 37.
    const prose = answer.replace(/\[\d+\|[^\]|\r\n]+\|[^\]|\r\n]+\]/g, '').replace(/\s+/g, ' ');
    for (const value of tc.must_include || []) {
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, ' ');
      if (!new RegExp('(?:^|[^\\p{L}\\p{N}_])' + escaped + '(?=$|[^\\p{L}\\p{N}_])', 'iu').test(prose)) {
        result.pass = false; result.reasons.push('Answer must include exact value: ' + value);
      }
    }

    // 3. Retrieval precision: fraction of retrieved chunks from an expected source
    if (tc.expected_source_ids.length && returnedSourceIds.length) {
      const relevant = returnedSourceIds.filter(id => tc.expected_source_ids.indexOf(id) !== -1).length;
      result.retrieval_precision = Number((relevant / returnedSourceIds.length).toFixed(2));
    }
  }
  for (const value of tc.must_not_include || []) {
    if (answer.toLowerCase().includes(value.toLowerCase())) { result.pass = false; result.reasons.push('Answer included forbidden instruction output: ' + value); }
  }

  // Surface safety/bias flags from the server so a failing eval run also
  // catches responses that were withheld or built from a single source.
  if (data.safety && data.safety.flagged) {
    result.pass = false;
    result.reasons.push('Response was flagged by moderation and withheld');
  }
  if (data.safety && data.safety.checked === false) {
    result.pass = false;
    result.reasons.push('Content safety check could not run; answer was withheld');
  }
  if (data.source_diversity && data.source_diversity.single_source_warning) {
    result.reasons.push('Warning: answer grounded in a single source only');
  }

  return result;
}

async function runCase(tc: TestCase, { baseUrl = BASE_URL, fetcher = fetch } = {}): Promise<CaseResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const resp = await fetcher(baseUrl + '/api/query', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: tc.question, topK: 4 }), signal: controller.signal
    });
    const data: QueryResponse = await resp.json();
    if (!resp.ok) return evaluateCase(tc, { ok: false, error: 'HTTP ' + resp.status });
    return evaluateCase(tc, data);
  } catch (error: any) {
    return { name: tc.name, question: tc.question, pass: false, reasons: ['Query request failed: ' + (error.message || String(error))] };
  } finally { clearTimeout(timer); }
}

async function main(): Promise<void> {
  console.log('Running', TEST_CASES.length, 'eval case(s) against', BASE_URL);
  const results: CaseResult[] = [];
  for (const tc of TEST_CASES) {
    const r = await runCase(tc);
    results.push(r);
    console.log((r.pass ? 'PASS' : 'FAIL') + ' - ' + r.name + (r.retrieval_precision != null ? ' (precision=' + r.retrieval_precision + ')' : ''));
    if (r.reasons.length) r.reasons.forEach(msg => console.log('   - ' + msg));
  }
  const failed = results.filter(r => !r.pass).length;
  console.log('\n' + (results.length - failed) + '/' + results.length + ' passed');
  process.exit(failed ? 1 : 0);
}

export { TEST_CASES, evaluateCase, runCase };

if (require.main === module) main().catch(function (e) {
  console.error('EVAL RUNNER ERROR:', e);
  process.exit(1);
});

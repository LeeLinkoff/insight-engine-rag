'use strict';
const { Readable } = require('node:stream');
const { spec } = require('node:test/reporters');

// Preserve Node's detailed report, then emphasize its own final totals.
module.exports = async function* summaryReporter(source) {
  const totals = {};
  async function* capture() {
    for await (const event of source) {
      if (event.type === 'test:diagnostic' && event.data.nesting === 0 && !event.data.file) {
        const match = /^(tests|pass|fail|cancelled|skipped|todo|duration_ms)\s+([\d.]+)$/.exec(event.data.message);
        if (match) totals[match[1]] = Number(match[2]);
      }
      yield event;
    }
  }
  yield* Readable.from(capture()).compose(new spec());
  const known = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].every(key => Number.isFinite(totals[key]));
  const failed = totals.fail > 0 || totals.cancelled > 0;
  const status = !known ? 'SUMMARY UNAVAILABLE' : failed ? 'FAILED' : totals.tests === 0 ? 'NO TESTS' : 'PASSED';
  const lines = [
    '='.repeat(66),
    '  TEST RESULTS: ' + status,
    ...(known ? [
      `  TOTAL ${totals.tests}    PASSED ${totals.pass}    FAILED ${totals.fail}`,
      `  CANCELLED ${totals.cancelled}    SKIPPED ${totals.skipped}    TODO ${totals.todo}`,
      `  DURATION ${(totals.duration_ms / 1000).toFixed(2)} seconds`
    ] : ['  See the detailed Node test report above.']),
    '='.repeat(66)
  ];
  const color = process.env.NO_COLOR === undefined && (process.stdout.isTTY || process.env.FORCE_COLOR);
  const start = color ? `\x1b[1;${failed || !known ? '31' : '32'}m` : '';
  yield '\n\n' + start + lines.join('\n') + (color ? '\x1b[0m' : '') + '\n\n';
};

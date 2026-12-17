'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { client, json } = require('./frontend-test-support.cjs');
const url = 'https://news.example/article';
const messages = {
  SOURCE_BLOCKED: "This website doesn't allow automated tools to read this page. Many similar tools run into the same thing. Try a different page.",
  RATE_LIMITED: 'This website is getting too many requests and asked us to slow down. Try again in a few minutes.',
  AUTH_REQUIRED: "This page is only for people who are signed in to the website. Many similar tools run into the same thing. Try a page that's open to everyone.",
  HUMAN_CHECK: 'This website wants to check that a real person is visiting before it shows the page. Many similar tools run into the same thing. Try a different page.',
  NOT_FOUND: "The website says this page doesn't exist. Check the link for typos and try again.",
  UNSUPPORTED_CONTENT: "This link opens a type of file we can't read. Try a link to a regular web page.",
  SOURCE_TIMEOUT: 'This website took too long to answer. Try again in a minute, or try a different page.',
  SOURCE_UNREACHABLE: "We couldn't reach this website. It may be down, or the link may have a typo. Check the link, or try again later.",
  TOO_MANY_REDIRECTS: 'This link keeps sending us to another address and never reaches a page. Open it in your browser, copy the address it ends up on, and try that instead.',
  ALMOST_NO_TEXT: "This website doesn't share its text with tools that read pages from a link. That's how the site is built, and many similar tools run into the same thing. Try an article, a documentation page or a Wikipedia page instead.",
  SOURCE_ERROR: 'This website sent back an error instead of the page. Try again later, or try a different page.',
  INVALID_URL: "That doesn't look like a public web address. Enter the full link, starting with https:// or http://.",
  SERVER_BUSY: "We're loading several other pages right now. Try again in a few seconds.",
  SERVER_UNREACHABLE: "We couldn't reach our server. Check your internet connection. If it's working, the problem is on our side, so try again in a few minutes.",
  UNKNOWN: 'Something went wrong while loading this page. Try again, or try a different page.'
};
for (const [code, expected] of Object.entries(messages)) {
  test(`${code}: exact message in both loading and highlight failure, original error retained only in details`, async t => {
    t.mock.method(globalThis, 'fetch', async request => {
      if (request.startsWith('/api/page?')) return json({ ok: false, code, error: 'Original HTTP diagnostic for ' + code }, 502);
      throw new TypeError('Browser opaque failure');
    });
    const api = await client();
    for (const result of [await api.apiIngestUrl(url), await api.apiGetHighlightDocument(url, 'passage')]) {
      assert.equal(result.ok, false); assert.equal(result.message, expected);
      assert.equal(result.attempts[0].message, 'Original HTTP diagnostic for ' + code);
      assert.doesNotMatch(result.message, /HTTP|UNKNOWN|SOURCE_|diagnostic/);
    }
  });
}
test('bad input and unexpected app exceptions use the specified messages and never include credentials or stacks', async () => {
  const api = await client();
  const result = await api.apiIngestUrl('https://name:password@news.example/');
  assert.equal(result.message, messages.INVALID_URL);
  assert.doesNotMatch(JSON.stringify(result), /password|name:/);
  const failure = api.unexpectedPageFailure(new Error('Failure at C:\\server\\private.js\n    at stack trace'));
  assert.equal(failure.message, messages.UNKNOWN);
  assert.doesNotMatch(JSON.stringify(failure), /private\.js|stack trace/);
});
module.exports = { messages };

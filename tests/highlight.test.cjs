'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const test = require('node:test');
const { injectHighlight } = require('../backend/highlight-safe');

test('the proxy injects a valid shared browser marker and safely serializes a closing script phrase', () => {
  const html = injectHighlight('<html><head></head><body><p>Example text</p></body></html>', '</script><script>unexpected()</script>', { baseHref: 'https://example.org/', maxGap: 80 });
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  assert.equal(scripts.length, 2);
  for (const script of scripts) assert.doesNotThrow(() => new vm.Script(script));
  const context = { window: {} };
  vm.runInNewContext(scripts[0], context);
  assert.equal(context.window.__needle, '</script><script>unexpected()</script>');
  assert.equal(context.window.__hlOpt.maxGap, 80);
  assert.match(scripts[1], /data-rag-highlight-status/);
  assert.match(html, /<base href="https:\/\/example.org\/">/);
});

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const esbuild = require('../frontend/node_modules/esbuild');
const { load } = require('../backend/node_modules/cheerio');
const builds = new Map();
let serial = 0;
async function client(...arguments_) {
  const apiBase = arguments_.length ? arguments_[0] : '';
  const key = String(apiBase);
  if (!builds.has(key)) builds.set(key, esbuild.build({ entryPoints: [path.resolve(__dirname, '../frontend/src/api/client.js')], bundle: true, write: false,
    format: 'esm', platform: 'browser', loader: { '.txt': 'text' }, logLevel: 'silent',
    define: { 'import.meta.env.VITE_API_BASE': apiBase === undefined ? 'undefined' : JSON.stringify(apiBase), 'import.meta.env.BASE_URL': JSON.stringify('/mvps/rag/') }
  }).then(result => result.outputFiles[0].text));
  return import(`data:text/javascript;base64,${Buffer.from(await builds.get(key)).toString('base64')}#case-${serial++}`);
}
class TestDOMParser {
  parseFromString(html, type) {
    if (type !== 'text/html') throw new Error('Expected HTML');
    const $ = load(html);
    const wrap = node => node ? ({ node,
      get attributes() { return Object.entries(node.attribs || {}).map(([name, value]) => ({ name, value })); },
      removeAttribute: name => $(node).removeAttr(name), remove: () => $(node).remove(),
      append: (...items) => $(node).append(...items.map(item => typeof item === 'string' ? item : item.node)), prepend: item => $(node).prepend(item.node),
      get textContent() { return $(node).text(); }, set textContent(value) { $(node).text(value); },
      set href(value) { $(node).attr('href', value); }, get outerHTML() { return $.html(node); }
    }) : null;
    return { title: $('title').text(), get body() { return wrap($('body')[0]); }, get head() { return wrap($('head')[0]); }, get documentElement() { return wrap($('html')[0]); },
      createElement: tag => wrap($(`<${tag}></${tag}>`)[0]), querySelector: selector => wrap($(selector)[0]), querySelectorAll: selector => $(selector).toArray().map(wrap) };
  }
}
function globalValue(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
}
const articleText = 'A return policy explains how customers can return purchased products, obtain refunds, or exchange merchandise. Retailers may require a receipt and set a deadline for returns.';
const articleHtml = `<html><head><title>Product return</title><style>STYLE_NOISE</style></head><body><main><h1>Product return</h1><p>${articleText}</p><script>SCRIPT_NOISE</script><form><input value="FORM_NOISE"></form></main></body></html>`;
const snapshot = url => ({ url, finalUrl: url, title: 'Product return', text: articleText, html: articleHtml, method: 'server', needsBrowser: false, fetchedAt: Date.now() });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
module.exports = { client, TestDOMParser, globalValue, articleText, articleHtml, snapshot, json, moduleUrl: name => pathToFileURL(path.resolve(__dirname, '../frontend/src/api', name)).href };

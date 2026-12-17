// highlight-safe.js
// Export: injectHighlight(html, needle, { baseHref?, maxGap?, diag? })
//
// Works with server.js as-is:
//   const { injectHighlight } = require('./highlight-safe')
//
// Behavior:
// - Strips CSP <meta> that would block inline scripts.
// - Ensures <head> and <body> exist; injects <base href="..."> if baseHref provided.
// - Injects a small boot <script> with window.__needle / __hlOpt / __hlDiag,
//   then injects a standalone client highlighter (no external fetches).
// - Client highlights ALL ordered matches (tokens in order) with fuzzy tolerance
//   (edit distance <= 1 for tokens >= 4 chars).
// - If maxGap is too small and nothing is found, retries once with 800.
//

function stripCspMeta(html) {
  return String(html || '').replace(
    /<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]*>\s*/gi,
    ''
  );
}

function ensureHead(html) {
  return /<head[\s>]/i.test(html)
    ? html
    : html.replace(/<html[^>]*>/i, m => `${m}<head></head>`);
}

function ensureBody(html) {
  return /<body[\s>]/i.test(html)
    ? html
    : html.replace(/<\/head>/i, '</head><body></body>');
}

function removeExistingBase(html) {
  return String(html || '').replace(/<base[^>]*>\s*/gi, '');
}

/* ---------- CLIENT (runs inside the proxied page) ---------- */
// One browser script shared by the server proxy and frontend saved-page previews.
const CLIENT_JS = require('node:fs').readFileSync(require('node:path').join(__dirname, '../shared/highlight-client.txt'), 'utf8');

/**
 * injectHighlight(html, needle, opts)
 * @param {string} html
 * @param {string} needle
 * @param {object} opts - { baseHref?, maxGap?, diag? }
 * @returns {string} modified HTML with inline <script> boot + client highlighter
 */
function injectHighlight(html, needle, opts = {}) {
  const {
    baseHref,
    maxGap, // number (tokens); if too small and no match, client retries at 800 automatically
    diag = { enabled: false, mode: 'console' } // or 'overlay' if you later add an overlay
  } = opts;

  let out = stripCspMeta(String(html || ''));
  out = ensureHead(out);
  out = ensureBody(out);

  if (baseHref) {
    out = removeExistingBase(out);
    out = out.replace(/<head[^>]*>/i, m => `${m}<base href="${baseHref}">`);
  }

  // Inject boot script at END of body
  const boot = `
<script>
  window.__needle = ${JSON.stringify(String(needle || '')).replace(/</g, '\\u003c')};
  window.__hlOpt  = { ${typeof maxGap === 'number' && maxGap > 0 ? `maxGap:${Math.floor(maxGap)}` : ''} };
  window.__hlDiag = ${JSON.stringify(diag || { enabled:false, mode:'console' })};
</script>
<script>${CLIENT_JS}</script>`;

  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, boot + '</body>');
  } else {
    out += boot;
  }

  return out;
}

module.exports = { injectHighlight };

// highlight-safe.ts
// Export: injectHighlight(html, needle, { baseHref?, maxGap?, diag? })
//
// Works with server.ts as-is:
//   import { injectHighlight } from './highlight-safe'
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

'use strict';

export interface HighlightDiag {
  enabled: boolean;
  mode: 'console' | 'overlay';
}

export interface InjectHighlightOptions {
  baseHref?: string;
  maxGap?: number; // number (tokens); if too small and no match, client retries at 800 automatically
  diag?: HighlightDiag;
}

function stripCspMeta(html: string): string {
  return String(html || '').replace(
    /<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]*>\s*/gi,
    ''
  );
}

function ensureHead(html: string): string {
  return /<head[\s>]/i.test(html)
    ? html
    : html.replace(/<html[^>]*>/i, (m: string) => `${m}<head></head>`);
}

function ensureBody(html: string): string {
  return /<body[\s>]/i.test(html)
    ? html
    : html.replace(/<\/head>/i, '</head><body></body>');
}

function removeExistingBase(html: string): string {
  return String(html || '').replace(/<base[^>]*>\s*/gi, '');
}

/* ---------- CLIENT (runs inside the proxied page) ---------- */
// This string is injected as a raw <script> into the proxied page and runs
// in the browser, not in this Node process, so the shared asset is intentionally
// plain JavaScript rather than TypeScript.
// One browser script shared by the server proxy and frontend saved-page previews.
const CLIENT_JS = require('node:fs').readFileSync(require('node:path').join(__dirname, '../shared/highlight-client.txt'), 'utf8');

/**
 * injectHighlight(html, needle, opts)
 * Injects a boot script plus the standalone client highlighter into a raw
 * HTML page so it can locate and mark the given needle text client-side.
 */
export function injectHighlight(html: string, needle: string, opts: InjectHighlightOptions = {}): string {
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
    out = out.replace(/<head[^>]*>/i, (m: string) => `${m}<base href="${baseHref}">`);
  }

  // Inject boot script at END of body
  const boot = `
<script>
  window.__needle = ${JSON.stringify(String(needle || '')).replace(/</g, '\\u003c')};
  window.__hlOpt  = { ${typeof maxGap === 'number' && maxGap > 0 ? `maxGap:${Math.floor(maxGap)}` : ''} };
  window.__hlDiag = ${JSON.stringify(diag || { enabled: false, mode: 'console' })};
</script>
<script>${CLIENT_JS}</script>`;

  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, boot + '</body>');
  } else {
    out += boot;
  }

  return out;
}

'use strict';

const axios = require('axios');
const cheerio = require('cheerio');
const dns = require('node:dns').promises;
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');

class PageLoadError extends Error {
  constructor(code, message, status = 502, retryAfter = 0) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function publicAddress(address) {
  if (net.isIP(address) === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
  }
  if (net.isIP(address) === 6) {
    const first = parseInt(address.split(':')[0], 16);
    return first >= 0x2000 && first < 0x4000 && !/^2001:db8:|^2002:/i.test(address);
  }
  return false;
}

function pageUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new PageLoadError('INVALID_URL', 'Enter a complete http:// or https:// page URL.', 400); }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      host === 'localhost' || /\.(localhost|local|internal)$/.test(host) || (net.isIP(host) && !publicAddress(host))) {
    throw new PageLoadError('INVALID_URL', 'Use a public HTTP or HTTPS page URL without embedded credentials.', 400);
  }
  return url;
}

function retryDelay(value, now) {
  const seconds = Number(value);
  if (value && Number.isFinite(seconds)) return Math.max(1, Math.ceil(seconds));
  const date = Date.parse(value || '');
  return Number.isFinite(date) ? Math.max(1, Math.ceil((date - now) / 1000)) : 30;
}

function extractPage(html, url, finalUrl, contentType) {
  if (!/html|text\/plain|application\/json/i.test(contentType || 'text/html')) {
    throw new PageLoadError('UNSUPPORTED_CONTENT', 'This URL returned a file type the page reader does not support: ' + contentType, 415);
  }
  if (!/html/i.test(contentType || 'text/html')) {
    const escaped = html.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    html = '<!doctype html><html><head><meta charset="utf-8"></head><body><pre>' + escaped + '</pre></body></html>';
  }
  const $ = cheerio.load(html);
  const title = $('title').first().text().trim() || new URL(finalUrl).hostname;
  $('script, style, noscript, iframe, template, form, input, textarea, select, [hidden], [aria-hidden="true"]').remove();
  $('p, li, h1, h2, h3, h4, h5, h6, tr, blockquote, br').append('\n');
  const main = $('main').first().text().trim();
  const article = $('article').first().text().trim();
  const text = (main.length > 120 ? main : article.length > 120 ? article : $('body').text()).replace(/\s+/g, ' ').trim();
  const challenge = text.length < 2000 && /enable javascript to continue|verify (?:that )?you are human|checking your browser|^just a moment/i.test(text);
  return {
    url, finalUrl, title, text, html,
    sourceId: 'url_' + crypto.createHash('sha256').update(url).digest('base64url').slice(0, 16),
    method: 'server',
    needsBrowser: text.length <= 120 || challenge,
    failureCode: challenge ? 'HUMAN_CHECK' : text.length <= 120 ? 'ALMOST_NO_TEXT' : null,
    reason: challenge ? 'The website requires browser interaction.' : text.length <= 120 ? 'The server received too little readable text; the page may need JavaScript.' : null
  };
}

function createPageLoader({ request = axios.get, lookup = dns.lookup, now = Date.now, headers = {} } = {}) {
  const cache = new Map();
  const inFlight = new Map();
  const cooldowns = new Map();
  // Bodies stay in this bounded, short-lived store. The UI requests them only
  // when Technical info is opened; errors carry public metadata and opaque IDs.
  const details = new Map();
  const limit = 2_000_000;
  function remember(attempt, rawResponse = '', extractedText = '') {
    const id = crypto.randomBytes(18).toString('hex');
    const body = Buffer.from(rawResponse);
    attempt.truncated = !!attempt.truncated || body.length > limit;
    attempt.extractedCharacters = extractedText.length;
    const safe = { ...attempt, responseHeaders: safeHeaders(attempt.responseHeaders) };
    details.set(id, { at: now(), value: { ...safe, rawResponse: body.subarray(0, limit).toString('utf8'), extractedText } });
    for (const [key, record] of details) if (now() - record.at > 10 * 60 * 1000) details.delete(key);
    while (details.size > 24) details.delete(details.keys().next().value);
    return { ...safe, detailsId: id };
  }
  let active = 0;

  async function download(original, attempts) {
    let url = pageUrl(original);
    const deadline = now() + 12000;
    for (let redirects = 0; redirects <= 5; redirects++) {
      const started = now();
      const attempt = { method: 'server', requestedUrl: url.href, finalUrl: url.href, startedAt: new Date(started).toISOString(), durationMs: 0, requestSent: false, responseHeaders: {}, httpStatus: null, code: null, message: '', retryAfter: null };
      let raw = '';
      let extracted = '';
      try {
      const cooling = cooldowns.get(url.origin);
      if (cooling && cooling.until > now()) {
        throw new PageLoadError('RATE_LIMITED', 'This website asked the server to wait before another download.', 429, Math.ceil((cooling.until - now()) / 1000));
      }
      let timer;
      let addresses;
      try {
        addresses = await Promise.race([
          lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true, verbatim: true }),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new PageLoadError('SOURCE_TIMEOUT', 'The website took too long to resolve.')), Math.max(1, deadline - now())); })
        ]);
      } finally { clearTimeout(timer); }
      if (!addresses.length || addresses.some(record => !publicAddress(record.address))) {
        throw new PageLoadError('INVALID_URL', 'This URL resolves to a private or non-public network address.', 400);
      }
      // Pin the checked DNS result to the connection, including every redirect.
      // A second DNS lookup must not turn a public URL into an internal request.
      const pinned = (_host, options, callback) => {
        if (options?.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      };
      const httpAgent = new http.Agent({ lookup: pinned });
      const httpsAgent = new https.Agent({ lookup: pinned });
      const controller = new AbortController();
      const bodyTimer = setTimeout(() => controller.abort(), Math.max(1, deadline - now()));
      let response;
      try {
        attempt.requestSent = true;
        response = await request(url.href, {
          signal: controller.signal,
          timeout: Math.max(1, deadline - now()), maxRedirects: 0, responseType: 'stream',
          maxContentLength: 2_000_000, maxBodyLength: 2_000_000, proxy: false,
          httpAgent, httpsAgent, validateStatus: () => true,
          headers: {
            'user-agent': 'InsightEngine/1.0 (+https://leelinkoff.com/mvps/rag/)',
            accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8',
            'accept-language': 'en-US,en;q=0.9', ...headers
          }
        });
        attempt.httpStatus = response.status;
        attempt.responseHeaders = safeHeaders(response.headers);
        attempt.retryAfter = response.headers['retry-after'] || null;
        if (typeof response.data === 'string') {
          const body = Buffer.from(response.data);
          attempt.truncated = body.length > limit;
          raw = body.subarray(0, limit).toString('utf8');
        }
        else if (response.data?.[Symbol.asyncIterator]) {
          const decoder = new StringDecoder('utf8'); let size = 0;
          try {
          for await (const chunk of response.data) {
            const bytes = Buffer.from(chunk);
            raw += decoder.write(bytes.subarray(0, Math.max(0, limit - size)));
            size += bytes.length;
            if (size > limit) { attempt.truncated = true; response.data.destroy(); break; }
          }
          } finally { raw += decoder.end(); }
        }
        response.data = raw;
      } finally { clearTimeout(bodyTimer); httpAgent.destroy(); httpsAgent.destroy(); }
      // Extract diagnostics even when the status is a failure. No page scripts
      // execute: Cheerio only parses markup as data.
      try { extracted = extractPage(raw, original, url.href, response.headers['content-type']).text; } catch { /* unsupported body is still retained */ }
      if (response.status === 429 || response.status === 503) {
        const wait = retryDelay(response.headers['retry-after'], now());
        cooldowns.set(url.origin, { until: now() + wait * 1000 });
        if (cooldowns.size > 100) cooldowns.delete(cooldowns.keys().next().value);
        throw new PageLoadError(response.status === 429 ? 'RATE_LIMITED' : 'SOURCE_UNAVAILABLE',
          'The website returned HTTP ' + response.status + ' to the server. Retry after ' + wait + ' seconds.', response.status, wait);
      }
      if (response.status >= 300 && response.status < 400 && response.headers.location) {
        url = pageUrl(new URL(response.headers.location, url).href);
        if (now() >= deadline) throw new PageLoadError('SOURCE_TIMEOUT', 'The website took too long to redirect.');
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        const humanCheck = /verify (?:that )?you are human|checking your browser|captcha/i.test(extracted);
        const code = response.status === 401 ? 'AUTH_REQUIRED' : response.status === 403 ? (humanCheck ? 'HUMAN_CHECK' : 'SOURCE_BLOCKED') : response.status === 404 ? 'NOT_FOUND' : 'SOURCE_ERROR';
        throw new PageLoadError(code, 'The website returned HTTP ' + response.status + ' to the server.', response.status);
      }
      if (typeof response.data !== 'string') throw new PageLoadError('INVALID_RESPONSE', 'The website did not return readable page content.');
      const page = extractPage(response.data, original, url.href, response.headers['content-type']);
      extracted = page.text;
      attempt.code = page.failureCode;
      attempt.message = page.reason || '';
      return { ...page, truncated: !!attempt.truncated, fetchedAt: now(), attempts };
      } catch (error) {
        const known = error instanceof PageLoadError;
        const timeout = /ECONNABORTED|ETIMEDOUT|ERR_CANCELED/.test(error.code || '');
        const failure = known ? error : new PageLoadError(timeout ? 'SOURCE_TIMEOUT' : 'SOURCE_UNREACHABLE', safeError(error.message || String(error)));
        attempt.code = failure.code;
        attempt.originalCode = error.code || null;
        attempt.message = safeError(failure.message);
        attempt.retryAfter = failure.retryAfter || attempt.retryAfter;
        throw failure;
      } finally {
        if (raw && !extracted) {
          try { extracted = extractPage(raw, original, attempt.finalUrl, attempt.responseHeaders['content-type']).text; } catch { /* raw content is still available */ }
        }
        attempt.durationMs = Math.max(0, now() - started);
        attempts.push(remember(attempt, raw, extracted));
      }
    }
    throw new PageLoadError('TOO_MANY_REDIRECTS', 'This website redirected too many times.');
  }

  async function load(url) {
    const attempts = [];
    try { pageUrl(url); } catch (error) {
      error.attempts = [remember({ method: 'server', requestedUrl: safeUrl(url), finalUrl: null, startedAt: new Date(now()).toISOString(), durationMs: 0, requestSent: false, code: error.code, message: safeError(error.message), responseHeaders: {} })];
      throw error;
    }
    const saved = cache.get(url);
    if (saved && now() - saved.fetchedAt < 5 * 60 * 1000) return { ...saved, cached: true };
    if (inFlight.has(url)) return inFlight.get(url);
    if (active >= 3) {
      const error = new PageLoadError('SERVER_BUSY', 'The page reader is busy. Try again shortly.', 503, 5);
      error.attempts = [remember({ method: 'server', requestedUrl: url, startedAt: new Date(now()).toISOString(), durationMs: 0, requestSent: false, code: error.code, message: error.message, retryAfter: 5, responseHeaders: {} })];
      throw error;
    }
    active++;
    const pending = download(url, attempts).then(page => {
      cache.delete(url);
      cache.set(url, page);
      while (cache.size > 8) cache.delete(cache.keys().next().value);
      return page;
    }).catch(error => {
      if (error instanceof PageLoadError) {
        if (attempts.length && !attempts.at(-1).code) {
          const last = attempts.at(-1);
          last.code = error.code; last.message = safeError(error.message);
          const record = details.get(last.detailsId);
          if (record) Object.assign(record.value, { code: last.code, message: last.message });
        }
        error.attempts = attempts; throw error;
      }
      throw new PageLoadError('SOURCE_UNREACHABLE', 'The server could not connect to this website' + (error.code ? ' (' + error.code + ')' : '') + '.');
    }).finally(() => { active--; inFlight.delete(url); });
    inFlight.set(url, pending);
    return pending;
  }
  return { load, getDetails(id) {
    const record = details.get(id);
    if (!record || now() - record.at > 10 * 60 * 1000) { details.delete(id); return null; }
    return record.value;
  }, clear: () => { cache.clear(); details.clear(); } };
}

function safeHeaders(headers = {}) {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, /^(?:set-cookie|authorization|proxy-authorization|x-api-key|api-key)$/i.test(name) ? '[hidden]' : value]));
}
function safeError(value) {
  return String(value).split(/\r?\n/)[0].replace(/\b(?:sk-[A-Za-z0-9_-]{10,}|Bearer\s+\S+)/gi, '[hidden]').replace(/[A-Za-z]:\\[^\s"']+|\/(?:home|Users|var|app|srv|opt)\/[^\s"']+/g, '[internal path hidden]');
}
function safeUrl(value) {
  try { const url = new URL(value); url.username = ''; url.password = ''; return url.href; } catch { return '[invalid address]'; }
}

module.exports = { createPageLoader, PageLoadError, pageUrl, publicAddress, extractPage, safeHeaders, safeError };

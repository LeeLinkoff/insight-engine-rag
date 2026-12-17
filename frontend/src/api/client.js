import { createPageCache } from './page-cache.js'
import { createPageReader, retrievalLabels } from './page-reader.js'
import { highlightedHtml, parsePageHtml, readLimitedResponse, stableSourceId } from './page-content.js'
import { pageFailure, pageMessage, statusCode } from './page-errors.js'
import { newAttempt, keepEvidence, safeHeaders, safeError, clearEvidence, getEvidence, formatTechnicalInfo } from './page-diagnostics.js'

// Frontend HTTP requests
//
// All application HTTP requests live here, separate from App.jsx's state and
// rendering. Every exported function is plain JavaScript with no React
// dependency: no useState, no setState calls, nothing UI-specific. Each
// one returns a plain result object ({ ok: true, ...data } or
// { ok: false, message }) and never throws, so callers (App.jsx) can
// always branch on `result.ok` without a try/catch of their own.
//
// This keeps "how do we talk to the backend" separate from "what do we do
// with the response," which is what App.jsx's setState calls are for.

// VITE_API_BASE lets us point the frontend at different backends without touching code.
// In production this is empty (blank string) because Apache proxies /api/* on the same origin.
// In local dev, set it to http://localhost:3001 in .env.local so the frontend hits the local Express server.
export const API_BASE = import.meta.env.VITE_API_BASE

// Guards against a whole class of bug: if VITE_API_BASE was never set
// (e.g. no .env.local in dev), API_BASE is `undefined`, and every URL
// built from it silently contains the literal text "undefined" instead
// of throwing, so requests fail in a confusing way with no clear signal.
// Checked once here rather than re-validated on every call.
export const API_BASE_ERROR = (typeof API_BASE === 'undefined')
  ? {
      message: 'The frontend doesn\u2019t know where the backend is running, so links like "Open highlighted" would build a broken URL instead of a real one.',
      details:
        'VITE_API_BASE is undefined.\n\n' +
        'Fix: create frontend/.env.local with:\n' +
        '  VITE_API_BASE=http://localhost:3001\n\n' +
        'Then restart the dev server (Vite only reads .env.local on startup).'
    }
  : null

// Wraps every backend call with retry logic.
// The core problem this solves: on first load, the backend may be cold (Docker just started,
// OpenAI connection not yet warmed). A single fetch attempt would fail and show an error.
// Instead, we retry up to 5 times with 3-second gaps before giving up.
// Retries also fire on empty body responses, not just thrown network errors — that was the
// real failure mode that caused false "server not running" errors on slow ingest calls.
// Returns a response-like object with text() and json() so callers don't need to change.
async function fetchWithRetry(url, options = {}, retries = 5, delayMs = 3000) {
  for (let i = 0; i < retries; i++) {
    try {
      const r = await fetch(url, options)
      const text = await r.text()
      if (!text) {
        if (i < retries - 1) { await new Promise(res => setTimeout(res, delayMs)); continue }
        throw new Error('Empty response after retries')
      }
      return { ok: r.ok, status: r.status, text: async () => text, json: async () => JSON.parse(text) }
    } catch (e) {
      if (i < retries - 1) { await new Promise(res => setTimeout(res, delayMs)) }
      else { throw e }
    }
  }
}

// Translates known raw backend/OpenAI error strings into plain-language
// messages a non-technical user can actually act on, and strips out
// anything that shouldn't be shown on screen (masked keys, OpenAI account
// URLs, etc). The raw message is still logged to the console for real
// debugging, this only changes what appears in the UI. Falls through to
// the raw message unchanged for anything not recognized, rather than
// hiding genuinely useful detail for an unrecognized error.
export function friendlyErrorMessage(rawError) {
  const msg = String(rawError || '')
  console.error('Raw backend error:', msg)

  // Cheerio errors concern the requested website; the backend did respond.
  // Check before the generic "fetch failed" rule, which blames connectivity.
  if (/^Cheerio fetch failed:/i.test(msg)) {
    if (/status code 429\b/i.test(msg)) {
      return 'The requested website is limiting requests from this server (HTTP 429). Wait a while and try again, or load a page from another website.'
    }
    return `The server could not fetch or read the requested page. ${msg}`
  }
  if (/incorrect api key|invalid_api_key/i.test(msg)) {
    return 'The server\u2019s OpenAI API key is missing or invalid. This is a backend configuration issue, not something wrong with what you entered. Contact the site administrator.'
  }
  if (/insufficient_quota|exceeded your current quota/i.test(msg)) {
    return 'The OpenAI account behind this server has run out of credits. This is a backend billing issue, not something wrong with what you entered.'
  }
  if (/rate limit/i.test(msg)) {
    return 'Too many requests right now. Please wait a moment and try again.'
  }
  if (/econnrefused|fetch failed|network/i.test(msg)) {
    return 'Could not reach the backend server. It may be starting up, restarting, or temporarily down.'
  }

  return msg
}

// Public content APIs are optional adapters, not separate ingestion/highlight
// implementations. Every URL first gets the same general retrieval strategy.
function browserCandidates(url) {
  const candidates = [{ url, method: 'browser-direct' }]
  const parsed = new URL(url)
  const language = parsed.hostname.match(/^([a-z][a-z0-9-]*)\.(?:m\.)?wikipedia\.org$/)?.[1]
  if (language && language !== 'www' && !parsed.search && parsed.pathname.startsWith('/wiki/')) {
    try {
      const title = decodeURIComponent(parsed.pathname.slice(6))
      if (title) candidates.push({ url: `https://${language}.wikipedia.org/w/rest.php/v1/page/${encodeURIComponent(title)}/html`, method: 'browser-api' })
    } catch { /* The normal URL reader will report malformed URLs. */ }
  }
  return candidates
}

async function readBrowserPage(url, progress = () => {}) {
  let last
  const attempts = []
  for (const candidate of browserCandidates(url)) {
    const attempt = newAttempt(candidate.method, candidate.url)
    let raw = '', extracted = '', page
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10000)
    try {
      if (candidate.method === 'browser-api') progress({ stage: 'browser-api', method: 'browser-api', message: 'Trying the website’s public content API…' })
      attempt.requestSent = true
      const response = await fetch(candidate.url, { credentials: 'omit', signal: controller.signal })
      attempt.finalUrl = response.url || candidate.url
      attempt.httpStatus = response.status
      attempt.responseHeaders = safeHeaders(response.headers)
      attempt.retryAfter = response.headers.get('retry-after')
      const content = await readLimitedResponse(response)
      raw = content.raw
      attempt.truncated = content.truncated
      const type = response.headers.get('content-type') || 'text/html'
      let html = raw
      if (!/html/i.test(type)) html = '<html><body><pre>' + html.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</pre></body></html>'
      if (/html|text\/plain|application\/json/i.test(type)) {
        page = parsePageHtml(html, url, candidate.method === 'browser-api' ? url : response.url || url, candidate.method)
        extracted = page.text
      }
      if (!response.ok) throw Object.assign(new Error('The website returned HTTP ' + response.status + '.'), { code: response.status === 429 ? 'BROWSER_RATE_LIMITED' : response.status === 403 && page?.failureCode === 'HUMAN_CHECK' ? 'HUMAN_CHECK' : statusCode(response.status) })
      if (!/html|text\/plain|application\/json/i.test(type)) throw Object.assign(new Error('This URL returned an unsupported file type: ' + type), { code: 'UNSUPPORTED_CONTENT' })
      if (page.needsBrowser) throw Object.assign(new Error(page.reason), { code: page.failureCode })
      page.truncated ||= content.truncated
      page.attempts = attempts
      return page
    } catch (error) {
      attempt.code = error.name === 'AbortError' ? 'SOURCE_TIMEOUT' : typeof error.code === 'string' ? error.code : 'BROWSER_READ_UNAVAILABLE'
      attempt.message = safeError(error.message || error)
      attempt.responseHidden = attempt.httpStatus === null && error.name !== 'AbortError'
      last = Object.assign(new Error(safeError(error.message)), { code: attempt.code, attempts })
      if (['BROWSER_RATE_LIMITED', 'UNSUPPORTED_CONTENT', 'NOT_FOUND'].includes(attempt.code)) throw last
    } finally {
      clearTimeout(timer)
      attempt.durationMs = Date.now() - Date.parse(attempt.startedAt)
      attempts.push(await keepEvidence(attempt, raw, extracted))
    }
  }
  throw last
}

function createPageServices({ apiBase, configurationError, cache = createPageCache() }) {
  async function serverRead(url) {
    const attempt = newAttempt('server', url)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    let raw = ''
    try {
      attempt.requestSent = true
      const response = await fetch(`${apiBase}/api/page?url=${encodeURIComponent(url)}`, { signal: controller.signal })
      attempt.httpStatus = response.status
      attempt.responseHeaders = safeHeaders(response.headers)
      attempt.retryAfter = response.headers.get('retry-after')
      // This is the JSON envelope, which includes escaped HTML plus extracted
      // text. The upstream raw-response cap remains 2 MB, not the envelope cap.
      raw = (await readLimitedResponse(response, 16_000_000)).raw
      let result
      try { result = JSON.parse(raw) } catch { throw Object.assign(new Error('The server returned an invalid page-reader response.'), { code: 'UNKNOWN' }) }
      if (!response.ok || !result.ok) throw Object.assign(new Error(result.error || 'The server could not read the page.'), { code: result.code || 'UNKNOWN', attempts: result.attempts })
      if (!result.page?.html || typeof result.page.text !== 'string') throw Object.assign(new Error('The server returned an invalid page snapshot.'), { code: 'UNKNOWN' })
      return result.page
    } catch (error) {
      const code = typeof error.code === 'string' ? error.code : 'SERVER_UNREACHABLE'
      const attempts = error.attempts?.length ? error.attempts : [await keepEvidence({ ...attempt, code, message: safeError(error.message), durationMs: Date.now() - Date.parse(attempt.startedAt) }, raw.replace(/\bsk-[A-Za-z0-9_-]{10,}/g, '[hidden]'))]
      throw Object.assign(new Error(safeError(error.message)), { code, attempts })
    } finally { clearTimeout(timer) }
  }
  const reader = createPageReader({ serverRead, browserRead: readBrowserPage, cache })
  return {
    async read(value, progress = () => {}, options) {
      const invalid = (code, message) => pageFailure(code, [{ ...newAttempt('app', '[invalid address]'), code, message }])
      if (configurationError) return invalid('CONFIGURATION_ERROR', configurationError.message)
      let parsed
      try {
        parsed = new URL(value)
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || value.length > 4096) throw new Error()
      } catch { return invalid('INVALID_URL', 'The input is not a public HTTP or HTTPS URL without embedded credentials.') }
      // Our own deterministic test endpoint is the only local-network exception.
      // It cannot turn into an arbitrary server request into a private network.
      if (globalThis.location && parsed.origin === location.origin && parsed.pathname === '/api/testpage' && !parsed.search) {
        const attempt = newAttempt('server', value)
        let raw = '', page
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 10000)
        try {
          progress({ stage: 'server', message: 'Loading the built-in highlighting test page…' })
          attempt.requestSent = true
          const response = await fetch(parsed.href, { signal: controller.signal })
          attempt.httpStatus = response.status; attempt.finalUrl = response.url || value
          raw = (await readLimitedResponse(response)).raw
          if (!response.ok) throw new Error('The test page returned HTTP ' + response.status)
          page = parsePageHtml(raw, value, value, 'server')
        } catch (error) { attempt.code = 'UNKNOWN'; attempt.message = safeError(error.message) }
        finally { clearTimeout(timer); attempt.durationMs = Date.now() - Date.parse(attempt.startedAt) }
        const attempts = [await keepEvidence(attempt, raw, page?.text || '')]
        if (!page) return pageFailure('UNKNOWN', attempts)
        page.attempts = attempts
        await cache.set(page)
        return { ok: true, page, attempts }
      }
      const result = await reader.read(value, progress, options)
      if (result.ok) {
        result.page = { ...result.page, url: value, sourceId: await stableSourceId(value) }
        await cache.set(result.page)
      }
      return result
    },
    clear: async () => { await cache.clear(); await clearEvidence() }
  }
}

const pageServices = createPageServices({ apiBase: API_BASE, configurationError: API_BASE_ERROR })

// All preview URLs enter the same view. It uses the page snapshot that was
// indexed, whether it came from the server or permitted direct browser access.
export function buildHighlightProxyUrl(url, query) {
  if (API_BASE_ERROR) return null
  return `${import.meta.env.BASE_URL}?view=highlight&source=${encodeURIComponent(url)}&q=${encodeURIComponent(query)}`
}

// Source previews should highlight the retrieved passage, independently of the
// separate Highlighter tab's phrase. Remove a possibly cut-off final word.
export function sourceHighlightText(source, fallback = '') {
  const snippet = String(source?.snippet || '').trim()
  return (snippet.endsWith('…') ? snippet.slice(0, -1).replace(/\S+$/, '').trim() : snippet) || fallback
}

// Called by TechnicalInfoDialog only after opening it. No raw diagnostic body
// is interpolated into markup; the component displays the returned string.
export async function apiLoadTechnicalInfo(attempts = [], signal) {
  const records = []
  for (const attempt of attempts) {
    if (signal?.aborted) break
    let detail = attempt
    try {
      if (attempt.localDetailsId) {
        detail = await getEvidence(attempt.localDetailsId)
        if (!detail) throw new Error('Saved response details expired or were cleared.')
      } else if (attempt.detailsId) {
        const controller = new AbortController()
        const abort = () => controller.abort()
        signal?.addEventListener('abort', abort, { once: true })
        const timer = setTimeout(() => controller.abort(), 10000)
        try {
          const response = await fetch(`${API_BASE || ''}/api/page-details?id=${encodeURIComponent(attempt.detailsId)}`, { signal: controller.signal })
          const result = await response.json()
          if (!response.ok || !result.ok) throw new Error('Saved response details expired or were cleared.')
          detail = result.details
        } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
      }
      records.push({ ...attempt, ...detail, message: safeError(detail.message), responseHeaders: safeHeaders(detail.responseHeaders) })
    } catch (error) { records.push({ ...attempt, detailsError: pageMessage('UNKNOWN'), originalDetailsError: safeError(error.message) }) }
  }
  return formatTechnicalInfo(records)
}


export function unexpectedPageFailure(error, attempts = []) {
  return pageFailure('UNKNOWN', [...attempts, { ...newAttempt('app', '(none)'), code: 'UNKNOWN', message: safeError(error?.message || error) }])
}

export async function apiGetHighlightDocument(url, query, progress) {
  let attempts = []
  try {
    if (!query.trim()) return unexpectedPageFailure(new Error('No highlight phrase was provided.'))
    const result = await pageServices.read(url, progress)
    if (!result.ok) return result
    attempts = result.attempts
    return { ok: true, html: highlightedHtml(result.page, query), method: result.page.method, cached: result.cached, attempts }
  } catch (error) { return unexpectedPageFailure(error, attempts) }
}

// Retrieval is separate from indexing, so a failed download never starts an
// embedding request. Every URL submits the same normalized document contract.
export async function apiIngestUrl(url, progress = () => {}) {
  let attempts = []
  try {
    const result = await pageServices.read(url, progress, { reuse: false })
    if (!result.ok) return result
    attempts = result.attempts
    const page = result.page
    progress({ stage: 'indexing', method: page.method, message: 'Page read with ' + (retrievalLabels[page.method] || page.method) + '. Indexing its text…' })
    const body = JSON.stringify({ docs: [{ id: page.sourceId, text: page.text, meta: { title: page.title, source_url: url } }] })
    if (new TextEncoder().encode(body).length > 1_900_000) throw new Error('This page exceeds the indexing request size limit.')
    const attempt = newAttempt('indexing', url)
    let raw = '', data
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    try {
      attempt.requestSent = true
      const response = await fetch(`${API_BASE}/api/ingest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: controller.signal })
      attempt.httpStatus = response.status; attempt.responseHeaders = safeHeaders(response.headers)
      attempt.retryAfter = response.headers.get('retry-after')
      const content = await readLimitedResponse(response)
      // Indexing errors can contain provider credentials. Never expose them.
      raw = content.raw.replace(/\bsk-[A-Za-z0-9_-]{10,}|Bearer\s+[^\s"\\]+/gi, '[hidden]')
      attempt.truncated = content.truncated
      data = JSON.parse(raw)
      if (!response.ok || !data.ok) throw new Error(data.error || 'Indexing failed without an error description.')
    } catch (error) { attempt.code = error instanceof TypeError ? 'SERVER_UNREACHABLE' : 'UNKNOWN'; attempt.message = safeError(error.message) }
    finally {
      clearTimeout(timer)
      attempt.durationMs = Date.now() - Date.parse(attempt.startedAt)
      attempts.push(await keepEvidence(attempt, raw))
    }
    if (attempt.code) return pageFailure(attempt.code, attempts)
    return { ok: true, chunksAdded: data.chunks_added, attempts, retrieval: { method: page.method, fetchedAt: page.fetchedAt, attempts, truncated: !!page.truncated, cached: !!page.cached } }
  } catch (error) { return unexpectedPageFailure(error, attempts) }
}


// ── Health Check ──────────────────────────────────────────────────────────
// Hits /api/health. Useful before a demo to confirm the backend is up and
// content is loaded.
export async function apiGetHealth() {
  try {
    const r = await fetchWithRetry('/api/health')
    const j = await r.json()
    return { ok: true, data: j }
  } catch (e) {
    return { ok: false, message: `System check error: ${e?.message || e}` }
  }
}

// ── RAG Query ─────────────────────────────────────────────────────────────
// Embeds the question on the backend, runs cosine similarity against all stored
// chunks, assembles the top matches into a CONTEXT block, and asks the model to
// answer strictly from that context with bracket citations.
// Strips the bracket citations from the returned answer (they're used
// internally for source attribution) so the caller gets clean prose.
export async function apiRunQuery(question, { moderationEnabled = true } = {}) {
  try {
    const r = await fetchWithRetry('/api/query', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, topK: 4, moderation_enabled: moderationEnabled })
    })
    const text = await r.text()
    if (!text) return { ok: false, message: 'Search failed: no response from server. Is the backend running?' }
    let j
    try { j = JSON.parse(text) } catch { return { ok: false, message: 'Search failed: invalid response from server' } }
    if (!j.ok) return { ok: false, message: `Search failed: ${friendlyErrorMessage(j.error || 'unknown error')}` }
    const cleaned = (j.answer || '').replace(/\[\d+\|[^\]]*\]/g, '').trim()
    return {
      ok: true,
      answer: cleaned,
      sources: Array.isArray(j.sources) ? j.sources : [],
      // safety and source_diversity are only present once the moderation
      // and diversity checks were added server-side; guard with || null so
      // older backend responses without these fields don't break the UI.
      safety: j.safety || null,
      sourceDiversity: j.source_diversity || null
    }
  } catch (e) {
    return { ok: false, message: `Query error: ${e?.message || e}` }
  }
}

// ── Clear Store ──────────────────────────────────────────────────────────
// Hits DELETE /api/clear, wiping the in-memory vector store on the backend.
// Necessary because the store has no persistence and no other way to reset
// mid-session, restarting the server is the only other way to get an empty
// store, which isn't practical for someone actually using the app.
export async function apiClearStore() {
  try {
    const r = await fetchWithRetry('/api/clear', { method: 'DELETE' })
    const text = await r.text()
    if (!text) return { ok: false, message: 'Clear failed: no response from server. Is the backend running?' }
    let j
    try { j = JSON.parse(text) } catch { return { ok: false, message: 'Clear failed: invalid response from server' } }
    if (!j.ok) return { ok: false, message: `Clear failed: ${friendlyErrorMessage(j.error || 'unknown error')}` }
    await pageServices.clear()
    return { ok: true, clearedChunks: j.cleared_chunks, clearedSources: j.cleared_sources }
  } catch (e) {
    return { ok: false, message: `Clear error: ${e?.message || e}` }
  }
}

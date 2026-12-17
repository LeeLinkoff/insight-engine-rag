import { pageFailure } from './page-errors.js'
import { newAttempt, safeError } from './page-diagnostics.js'
export const retrievalLabels = { server: 'Server', 'browser-direct': 'Your browser', 'browser-api': 'Website content API' }

// All URLs use the same coordinator. Adapters only supply page content; indexing
// and highlighting consume the same saved snapshot regardless of its source.
export function createPageReader({ serverRead, browserRead, cache }) {
  const pending = new Map()
  async function retrieve(url, progress, reuse) {
    const attempts = []
    if (reuse) {
      const saved = await cache.get(url)
      if (saved) {
        progress({ stage: 'ready', method: saved.method, message: 'Using the saved page for highlighting.' })
        return { ok: true, page: saved, attempts: saved.attempts || [], cached: true }
      }
    }
    for (const [method, reader, message] of [
      ['server', serverRead, 'Loading the page on the server…'],
      ['browser-direct', browserRead, 'Trying a direct read in your browser…']
    ]) {
      progress({ stage: method, method, message })
      const start = newAttempt(method, url)
      try {
        const page = await reader(url, progress)
        const received = page.attempts || [{ ...start, finalUrl: page.finalUrl, requestSent: true, durationMs: Date.now() - Date.parse(start.startedAt), extractedCharacters: page.text?.length || 0 }]
        attempts.push(...received)
        if (page.needsBrowser || !page.text || page.text.length <= 120) {
          throw Object.assign(new Error(page.reason || 'Too little readable text.'), { code: page.failureCode || 'ALMOST_NO_TEXT', recorded: true })
        }
        page.attempts = [...attempts]
        await cache.set(page)
        progress({ stage: 'ready', method: page.method, message: 'Page read with ' + (retrievalLabels[page.method] || page.method) + '.' })
        return { ok: true, page, attempts }
      } catch (error) {
        if (!error.recorded) attempts.push(...(error.attempts?.length ? error.attempts : [{ ...start, code: error.code || 'UNKNOWN', message: safeError(error.message || error), durationMs: Date.now() - Date.parse(start.startedAt) }]))
        if (['INVALID_URL', 'NOT_FOUND', 'UNSUPPORTED_CONTENT', 'BROWSER_RATE_LIMITED'].includes(error.code)) {
          return pageFailure(error.code, attempts)
        }
      }
    }
    // An opaque browser failure supplies no evidence about the website. Keep
    // the last known reason rather than guessing what the browser response was.
    const known = attempts.filter(attempt => attempt.code && attempt.code !== 'BROWSER_READ_UNAVAILABLE')
    return pageFailure(known.at(-1)?.code || 'UNKNOWN', attempts)
  }
  return {
    async read(url, progress = () => {}, { reuse = true } = {}) {
      const key = JSON.stringify([url, reuse])
      // A joining caller shares the request and receives a waiting status.
      if (pending.has(key)) { progress({ stage: 'loading', message: 'Waiting for the page download already in progress…' }); return pending.get(key) }
      const request = retrieve(url, progress, reuse).finally(() => pending.delete(key))
      pending.set(key, request)
      return request
    }
  }
}

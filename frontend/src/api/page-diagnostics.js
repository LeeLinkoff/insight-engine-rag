import { createPageCache } from './page-cache.js'

const evidence = createPageCache({ name: 'insight-engine-page-evidence', maxEntries: 24, maxAge: 10 * 60 * 1000 })
export const clearEvidence = () => evidence.clear()
export const getEvidence = id => evidence.get(id)
export function safeError(value) {
  return String(value || '').split(/\r?\n/)[0]
    .replace(/\b(?:sk-[A-Za-z0-9_-]{10,}|Bearer\s+\S+)/gi, '[hidden]')
    .replace(/[A-Za-z]:\\[^\s"']+|\/(?:home|Users|var|app|srv|opt)\/[^\s"']+/g, '[internal path hidden]')
}
export function safeHeaders(headers = {}) {
  const entries = typeof headers.entries === 'function' ? [...headers.entries()] : Object.entries(headers)
  return Object.fromEntries(entries.map(([name, value]) => [name, /^(?:set-cookie|authorization|proxy-authorization|x-api-key|api-key)$/i.test(name) ? '[hidden]' : value]))
}
export function newAttempt(method, requestedUrl) {
  return { method, requestedUrl, finalUrl: null, startedAt: new Date().toISOString(), durationMs: 0, requestSent: false, httpStatus: null, code: null, message: '', retryAfter: null, responseHeaders: {} }
}
export async function keepEvidence(attempt, rawResponse = '', extractedText = '') {
  const bytes = new TextEncoder().encode(rawResponse)
  const id = crypto.randomUUID()
  const meta = { ...attempt, message: safeError(attempt.message), responseHeaders: safeHeaders(attempt.responseHeaders), extractedCharacters: extractedText.length,
    truncated: !!attempt.truncated || bytes.length > 2_000_000, localDetailsId: id }
  await evidence.set({ url: id, fetchedAt: Date.now(), ...meta, rawResponse: new TextDecoder().decode(bytes.slice(0, 2_000_000)), extractedText })
  return meta
}
export function formatTechnicalInfo(attempts) {
  const sections = ["The page reader does not run the page's JavaScript. No page console messages were collected."]
  attempts.forEach((attempt, index) => {
    const lines = [
      `Attempt ${index + 1} · ${attempt.method || 'App'}`,
      `Requested URL: ${attempt.requestedUrl || '(none)'}`, `Final URL: ${attempt.finalUrl || '(not available)'}`,
      `Start time: ${attempt.startedAt || '(not available)'}`, `Duration: ${attempt.durationMs ?? 0} ms`,
      `HTTP status: ${attempt.httpStatus ?? '(not available)'}`, `Error code: ${attempt.code || '(none)'}`,
      `Original error code: ${attempt.originalCode || attempt.code || '(none)'}`,
      `Original error: ${safeError(attempt.message) || '(none)'}`, `Retry-After: ${attempt.retryAfter ?? '(none)'}`
    ]
    if (attempt.requestSent === false) lines.push('No request was sent for this attempt.')
    if (attempt.responseHidden) lines.push('The browser hides the response from the app. Its status, headers and content are not available.')
    if (attempt.code === 'ALMOST_NO_TEXT') lines.push('This page may need JavaScript to show its content. The page reader does not run it.')
    if (attempt.truncated) lines.push('The response was cut off at the existing size limit (2,000,000 bytes).')
    if (attempt.cached) lines.push('A saved response was reused; no new website request was sent.')
    if (attempt.detailsError) lines.push(attempt.detailsError, attempt.originalDetailsError)
    lines.push('Response headers:', JSON.stringify(safeHeaders(attempt.responseHeaders), null, 2),
      'Raw response (plain text):', attempt.rawResponse ?? '(not available)',
      `Extracted text (${attempt.extractedCharacters ?? attempt.extractedText?.length ?? 0} characters):`, attempt.extractedText ?? '(not available)')
    sections.push(lines.join('\n'))
  })
  return sections.join('\n\n────────────────────\n\n')
}

// Only these messages reach the page-loading UI. Original errors belong in
// Technical info, never in the main status or error description.
export const pageMessages = Object.freeze({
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
})

export function pageMessage(code) {
  return pageMessages[code === 'BROWSER_RATE_LIMITED' ? 'RATE_LIMITED' : code === 'SOURCE_UNAVAILABLE' ? 'SOURCE_ERROR' : code] || pageMessages.UNKNOWN
}

export function statusCode(status) {
  return ({ 401: 'AUTH_REQUIRED', 403: 'SOURCE_BLOCKED', 404: 'NOT_FOUND', 429: 'RATE_LIMITED' })[status] || 'SOURCE_ERROR'
}

export function pageFailure(code = 'UNKNOWN', attempts = []) {
  return { ok: false, code, message: pageMessage(code), attempts }
}

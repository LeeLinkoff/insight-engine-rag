import highlighterScript from '../../../backend/highlight-client.txt?raw'

export async function stableSourceId(url) {
  // Keep the full-URL SHA-256 IDs used by the backend; long common prefixes
  // must never merge different pages into one source.
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url)))
  return 'url_' + btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 16)
}

function limited(value, bytes) {
  const encoded = new TextEncoder().encode(value)
  return encoded.length <= bytes ? value : new TextDecoder().decode(encoded.slice(0, bytes))
}

export function parsePageHtml(html, url, finalUrl, method) {
  const page = new DOMParser().parseFromString(html, 'text/html')
  page.querySelectorAll('script, style, noscript, iframe, template, form, input, textarea, select, [hidden], [aria-hidden="true"]').forEach(node => node.remove())
  page.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, tr, blockquote, br').forEach(node => node.append('\n'))
  const main = page.querySelector('main')?.textContent?.trim() || ''
  const article = page.querySelector('article')?.textContent?.trim() || ''
  const text = (main.length > 120 ? main : article.length > 120 ? article : page.body.textContent || '').replace(/\s+/g, ' ').trim()
  const challenge = text.length < 2000 && /enable javascript to continue|verify (?:that )?you are human|checking your browser|^just a moment/i.test(text)
  return { url, finalUrl, title: page.title.trim() || new URL(url).hostname, text: limited(text, 750_000), html: limited(html, 2_000_000), method,
    fetchedAt: Date.now(), truncated: new TextEncoder().encode(text).length > 750_000,
    needsBrowser: text.length <= 120 || challenge,
    failureCode: challenge ? 'HUMAN_CHECK' : text.length <= 120 ? 'ALMOST_NO_TEXT' : null,
    reason: challenge ? 'The website needs sign-in or browser verification.' : text.length <= 120 ? 'The page needs JavaScript or has too little readable text.' : null }
}

export async function readLimitedResponse(response, byteLimit = 2_000_000) {
  if (!response.body?.getReader) {
    const text = await response.text()
    return { raw: limited(text, byteLimit), truncated: new TextEncoder().encode(text).length > byteLimit }
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let raw = '', size = 0, truncated = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      raw += decoder.decode(value.slice(0, Math.max(0, byteLimit - size)), { stream: true })
      size += value.length
      if (size > byteLimit) { truncated = true; await reader.cancel(); break }
    }
    raw += decoder.decode()
  } finally { reader.releaseLock() }
  return { raw, truncated }
}

export function highlightedHtml(snapshot, query) {
  const page = new DOMParser().parseFromString(snapshot.html, 'text/html')
  page.querySelectorAll('base, script, iframe, object, embed, form, input, textarea, select, meta[http-equiv], link[rel="import"]').forEach(node => node.remove())
  for (const node of page.querySelectorAll('*')) {
    for (const attr of [...node.attributes]) {
      if (/^on/i.test(attr.name) || attr.name === 'srcdoc' || /^(?:javascript|vbscript):/i.test(attr.value.replace(/[\u0000-\u0020]/g, ''))) node.removeAttribute(attr.name)
    }
  }
  const base = page.createElement('base')
  base.href = snapshot.finalUrl || snapshot.url
  page.head.prepend(base)
  const boot = page.createElement('script')
  boot.textContent = `window.__needle=${JSON.stringify(query).replace(/</g, '\\u003c')};window.__hlOpt={maxGap:80};`
  const client = page.createElement('script')
  client.textContent = highlighterScript
  page.body.append(boot, client)
  return '<!doctype html>' + page.documentElement.outerHTML
}

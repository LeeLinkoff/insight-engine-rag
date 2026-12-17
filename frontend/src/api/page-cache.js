// Snapshots contain page content, not credentials. They are bounded, expire
// after one day, and are cleared along with Clear Store. IndexedDB lets a new
// highlight tab use the same page that was indexed rather than download again.
export function createPageCache({ name = 'insight-engine-pages', maxEntries = 8, maxAge = 24 * 60 * 60 * 1000 } = {}) {
  const memory = new Map()
  let database
  function open() {
    if (!globalThis.indexedDB) return Promise.resolve(null)
    database ||= new Promise(resolve => {
      const request = indexedDB.open(name, 1)
      request.onupgradeneeded = () => request.result.createObjectStore('pages', { keyPath: 'url' })
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    })
    return database
  }
  async function operation(mode, action) {
    try {
      const db = await open()
      if (!db) return null
      return await new Promise(resolve => {
        const transaction = db.transaction('pages', mode)
        const request = action(transaction.objectStore('pages'))
        transaction.oncomplete = () => resolve(request?.result ?? true)
        transaction.onerror = transaction.onabort = () => resolve(null)
      })
    } catch { return null }
  }
  const recent = page => page && Date.now() - page.fetchedAt < maxAge
  return {
    async get(url) {
      let page = memory.get(url)
      if (!recent(page)) page = await operation('readonly', store => store.get(url))
      if (!recent(page)) return null
      memory.set(url, page)
      return page
    },
    async set(page) {
      memory.delete(page.url); memory.set(page.url, page)
      while (memory.size > maxEntries) memory.delete(memory.keys().next().value)
      await operation('readwrite', store => store.put(page))
      const all = await operation('readonly', store => store.getAll())
      if (Array.isArray(all)) {
        const expired = all.sort((a, b) => b.fetchedAt - a.fetchedAt).filter((item, index) => index >= maxEntries || !recent(item))
        for (const item of expired) await operation('readwrite', store => store.delete(item.url))
      }
    },
    async clear() { memory.clear(); await operation('readwrite', store => store.clear()) }
  }
}

import React, { useEffect, useRef, useState } from 'react'
import { apiGetHighlightDocument, unexpectedPageFailure } from '../api/client.js'
import RetrievalStatus from './RetrievalStatus.jsx'
import { retrievalLabels } from '../api/page-reader.js'
import TechnicalInfoButton from './TechnicalInfoDialog.jsx'

// This lightweight view works as an iframe source and as a standalone tab.
// The downloaded article runs in an isolated frame, outside the app's origin.
export default function HighlightPage({ url, query }) {
  const [result, setResult] = useState(null)
  const [progress, setProgress] = useState(null)
  const request = useRef(null)

  useEffect(() => {
    let active = true
    const key = JSON.stringify([url, query])
    // React StrictMode re-runs effects in development. Reuse the same request
    // rather than downloading the article twice for a single preview.
    if (request.current?.key !== key) {
      const record = { key, listeners: new Set(), latest: null }
      record.promise = apiGetHighlightDocument(url, query, value => {
        record.latest = value
        record.listeners.forEach(listener => listener(value))
      })
      request.current = record
    }
    const record = request.current
    const update = value => { if (active) setProgress(value) }
    record.listeners.add(update)
    if (record.latest) update(record.latest)
    request.current.promise.then(value => { if (active) setResult(value) })
      .catch(error => { if (active) setResult(unexpectedPageFailure(error)) })
    return () => { active = false; record.listeners.delete(update) }
  }, [url, query])

  if (!result) return <RetrievalStatus progress={progress || { message: 'Loading highlighted page…' }} />
  if (!result.ok) return <div className="page-result"><p role="alert">{result.message}</p><TechnicalInfoButton attempts={result.attempts} small /></div>
  return (
    <>
    <iframe
      title="Highlighted article"
      srcDoc={result.html}
      sandbox="allow-scripts allow-popups"
      style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', border: 0, background: 'white' }}
    />
    <div style={{ position: 'fixed', top: 8, right: 12, zIndex: 2, padding: '5px 8px', background: 'white', border: '1px solid #bbb', borderRadius: 5, fontSize: 12 }}>
      {result.cached ? 'Saved page' : 'Page loaded'} · {retrievalLabels[result.method] || result.method}
      <TechnicalInfoButton attempts={result.attempts} small />
    </div>
    </>
  )
}

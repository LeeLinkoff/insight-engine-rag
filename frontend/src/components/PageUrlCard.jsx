import React from 'react'
import RetrievalStatus from './RetrievalStatus.jsx'
import TechnicalInfoButton from './TechnicalInfoDialog.jsx'

// Single shared URL input, used by both the Highlighter and Ask a Question
// tabs. Kept as a controlled input — value and onChange are owned by App
// so both tabs stay in sync off the same URL. Load Page lives here now,
// right next to the field it acts on, since it's a page-level action, not
// something specific to the question-asking flow.
export default function PageUrlCard({ url, onChange, onLoadPage, loadBtnClass, loadStatus, loading, progress, result }) {
  return (
    <div className="rag-card">
      <div className="page-url-row">
        <label htmlFor="page-url" style={{ fontWeight: 800, fontSize: 14, color: '#111827', whiteSpace: 'nowrap' }}>Page URL:</label>
        <input id="page-url" value={url} onChange={onChange} style={{ margin: 0, flex: 1, minWidth: 0 }} />
        <button className={loadBtnClass} onClick={onLoadPage} disabled={loading} style={{ whiteSpace: 'nowrap', opacity: loading ? 0.65 : 1 }}>
          {loading ? 'Loading…' : 'Load Page'}
        </button>
      </div>
      {loadStatus && (
        <div className="rag-status" style={{ marginTop: 8, textAlign: 'right' }}>{loadStatus}</div>
      )}
      <RetrievalStatus progress={progress} />
      {result && <div className="page-result">
        {!result.ok && <p role="alert">{result.message}</p>}
        <TechnicalInfoButton attempts={result.attempts} small />
      </div>}
    </div>
  )
}

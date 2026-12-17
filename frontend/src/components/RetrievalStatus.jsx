import React from 'react'

export default function RetrievalStatus({ progress }) {
  if (!progress?.message) return null
  return <div className="retrieval-status" role="status" aria-live="polite">{progress.message}</div>
}

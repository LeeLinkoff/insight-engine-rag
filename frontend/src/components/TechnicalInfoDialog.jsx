import React, { useEffect, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { apiLoadTechnicalInfo } from '../api/client.js'
import { pageMessage } from '../api/page-errors.js'
const emptyAttempts = []

export default function TechnicalInfoButton({ attempts = emptyAttempts, small = false }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  useEffect(() => {
    if (!open) return
    let active = true
    const controller = new AbortController()
    setLoading(true); setText(''); setCopyStatus('')
    apiLoadTechnicalInfo(attempts, controller.signal).then(value => { if (active) setText(value) })
      .catch(() => { if (active) setText(pageMessage('UNKNOWN')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false; controller.abort() }
  }, [open, attempts])
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><button className={`btn-secondary technical-button${small ? ' technical-button-small' : ''}`}>Technical info</button></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay technical-overlay" />
        <Dialog.Content className="dialog-content technical-dialog">
          <Dialog.Title className="dialog-title">Technical info</Dialog.Title>
          <Dialog.Description className="dialog-description">Attempts are shown in order. Raw content below is plain text.</Dialog.Description>
          <div className="btn-row">
            <button className="btn-secondary" disabled={loading || !text} onClick={async () => {
              try { await navigator.clipboard.writeText(text); setCopyStatus('Copied') }
              catch { setCopyStatus(pageMessage('UNKNOWN')) }
            }}>Copy all</button>
            <Dialog.Close className="btn-primary">Close</Dialog.Close>
          </div>
          <p role="status">{loading ? 'Loading technical info…' : copyStatus}</p>
          {/* React escapes text. Never use innerHTML, srcDoc, or an iframe here. */}
          <TechnicalInfoText text={text} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function TechnicalInfoText({ text }) {
  return <pre className="technical-raw" tabIndex={0} aria-label="Attempt details">{text}</pre>
}

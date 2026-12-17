import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

export default function SafetyCheckSetting({ enabled, onChange }) {
  const [open, setOpen] = useState(false)
  const explanationId = useId()
  const container = useRef(null)
  const popup = useRef(null)
  const [placement, setPlacement] = useState({ above: false, maxHeight: 350 })
  useEffect(() => {
    if (!open) return
    const escape = event => { if (event.key === 'Escape') setOpen(false) }
    const outside = event => { if (!container.current?.contains(event.target)) setOpen(false) }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', outside)
    return () => { document.removeEventListener('keydown', escape); document.removeEventListener('pointerdown', outside) }
  }, [open])
  useLayoutEffect(() => {
    if (!open) return
    const position = () => {
      const bounds = container.current.getBoundingClientRect()
      const below = window.innerHeight - bounds.bottom
      const above = bounds.top >= Math.min(popup.current.scrollHeight, 350) + 8 || bounds.top > below
      setPlacement({ above, maxHeight: Math.max(80, (above ? bounds.top : below) - 8) })
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => { window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true) }
  }, [open])
  return <div ref={container} className="safety-setting" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
    onFocus={() => setOpen(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
    onKeyDown={event => { if (event.key === 'Escape') { setOpen(false); event.stopPropagation() } }}>
    <label className="safety-setting-label">
      <input type="checkbox" checked={enabled} onChange={event => onChange(event.target.checked)} aria-describedby={open ? explanationId : undefined} />
      Content safety check
    </label>
    <button type="button" className="safety-setting-info" aria-label="About the content safety check" aria-haspopup="dialog" aria-expanded={open} aria-controls={explanationId}
      onClick={() => setOpen(true)}>ⓘ</button>
    {open && <div ref={popup} id={explanationId} className="safety-setting-popup" role="dialog" aria-label="Content safety check explanation"
      style={{ top: placement.above ? 'auto' : '100%', bottom: placement.above ? '100%' : 'auto', maxHeight: placement.maxHeight }}>
      <strong>Content safety check</strong>
      <p>When on, answers are sent to OpenAI’s moderation service to check for potentially harmful content. It does not check facts, accuracy or citations.</p>
      <p>If the check cannot run, the answer is withheld. When off, this extra check is skipped and the answer is clearly labeled as unchecked.</p>
      <p>This setting applies to the next question. Labels on earlier answers stay unchanged.</p>
      <button type="button" className="btn-secondary technical-button-small" onClick={() => setOpen(false)}>Close</button>
    </div>}
  </div>
}

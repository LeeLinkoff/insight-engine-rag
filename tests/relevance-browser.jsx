import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import SourcesCard from '../frontend/src/components/SourcesCard.jsx'

const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
const sources = [
  { idx: 1, title: 'Return policy', company: 'Fixture', score: 0.8037, snippet: 'Returns within 30 days.' },
  { idx: 2, title: 'Shipping policy', company: 'Fixture', score: 0.4567, snippet: 'Shipping within five days.' },
]
function Check() {
  const [results, setResults] = useState([])
  useEffect(() => {
    let active = true
    ;(async () => {
      const rows = []
      const check = (ok, message) => rows.push(`${ok ? 'PASS' : 'FAIL'}: ${message}`)
      const buttons = [...document.querySelectorAll('.relevance-help')]
      const label = document.createRange()
      label.selectNodeContents(buttons[0].parentElement)
      label.setEndBefore(buttons[0])
      check(buttons.length === sources.length && buttons[0].textContent === '?' && label.toString().trim().endsWith('80% relevance'), 'Each relevance score has a question mark immediately to its right')
      buttons[0].click()
      await frame()
      const popup = document.querySelector('[role=dialog]')
      check(!!popup && popup.textContent.includes('cosine similarity') && popup.textContent.includes('refund deadlines') && popup.textContent.includes('most likely to contain the answer'), 'Click explains the meaning, purpose and calculation')
      check(popup.textContent.includes('0.8037 × 100 ≈ 80% relevance') && popup.textContent.includes('80% chance'), 'Explains this score and distinguishes it from answer accuracy')
      check(popup.parentElement === document.body, 'Popup is portaled outside the transformed source card')
      // Simulate competing page content at the highest existing dialog layer.
      const competitor = document.createElement('div')
      competitor.style.cssText = 'position:fixed;inset:0;z-index:111;background:red'
      document.body.append(competitor)
      // Let the real entry animation finish before checking the final rectangle.
      await Promise.all(popup.getAnimations().map(animation => animation.finished))
      const box = popup.getBoundingClientRect()
      const hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)
      check(popup.contains(hit), 'Popup text stays above competing page layers')
      check(box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && popup.scrollHeight > 0, 'Popup fits the viewport and permits scrolling')
      competitor.remove()
      popup.querySelector('button').click()
      await frame()
      check(!document.querySelector('[role=dialog]') && document.activeElement === buttons[0], 'Close dismisses the popup and restores focus')
      buttons[1].click()
      await frame()
      check(document.querySelector('[role=dialog]').textContent.includes('0.4567 × 100 ≈ 46% relevance'), 'Another section explains its own score')
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await frame()
      check(!document.querySelector('[role=dialog]'), 'Escape dismisses the popup')
      if (active) setResults(rows)
    })().catch(error => { if (active) setResults(['FAIL: ' + error.message]) })
    return () => { active = false }
  }, [])
  return <><h2>Relevance help browser regression</h2>
    <div style={{ transform: 'translateY(-2px)' }}><SourcesCard sources={sources} q="return deadline" prox={() => ''} btnClass={() => ''} flash={() => {}} /></div>
    <ol>{results.map(row => <li key={row}>{row}</li>)}</ol>
  </>
}
createRoot(document.querySelector('#root')).render(<Check />)

import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as Tabs from '@radix-ui/react-tabs'
import SafetyCheckSetting from '../frontend/src/components/SafetyCheckSetting.jsx'
import AnswerCard from '../frontend/src/components/AnswerCard.jsx'

const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
function Check() {
  const [enabled, setEnabled] = useState(true)
  const [results, setResults] = useState([])
  useEffect(() => {
    let active = true
    ;(async () => {
      const rows = []
      const check = (ok, message) => rows.push(`${ok ? 'PASS' : 'FAIL'}: ${message}`)
      const checkbox = document.querySelector('input[type=checkbox]')
      check(checkbox.checked, 'Content safety check defaults to on')
      checkbox.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      await nextFrame()
      check(!!document.querySelector('[role=dialog]'), 'Pointer entry opens the explanation')
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await nextFrame()
      check(!document.querySelector('[role=dialog]'), 'Escape closes a hover popup even when focus is elsewhere')
      document.querySelector('[aria-label="About the content safety check"]').click()
      await nextFrame()
      const popup = document.querySelector('[role=dialog]')
      const box = popup.getBoundingClientRect()
      check(box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, 'Explanation fits this viewport')
      const tab = document.querySelector('[role=tab][data-state=active]')
      const tabBox = tab.getBoundingClientRect()
      const left = Math.max(box.left, tabBox.left), right = Math.min(box.right, tabBox.right)
      const top = Math.max(box.top, tabBox.top), bottom = Math.min(box.bottom, tabBox.bottom)
      const overlaps = right > left && bottom > top
      const hit = overlaps && document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
      check(overlaps && popup.contains(hit), 'Explanation paints above the overlapping active Ask a Question tab')
      popup.querySelector('button').click()
      await nextFrame()
      check(!document.querySelector('[role=dialog]'), 'Close button dismisses the explanation')
      checkbox.click()
      await nextFrame()
      check(!checkbox.checked && document.body.textContent.includes('This answer was not checked.') && !document.querySelector('.rag-checks-passed'), 'Off shows an unchecked answer without a green pass')
      checkbox.click()
      await nextFrame()
      check(checkbox.checked && !!document.querySelector('.rag-checks-passed'), 'On shows the successfully checked result')
      if (active) setResults(rows)
    })().catch(error => { if (active) setResults(['FAIL: ' + error.message]) })
    return () => { active = false }
  }, [])
  return <><h2>Safety setting browser regression</h2><div style={{ height: 260 }} />
    <Tabs.Root defaultValue="question" className="rag-tabs-root">
      <Tabs.List className="rag-tabs-list">
        <Tabs.Trigger value="highlighter" className="rag-tabs-trigger">Highlighter</Tabs.Trigger>
        <Tabs.Trigger value="question" className="rag-tabs-trigger">Ask a Question</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="question" className="rag-tabs-content">
        {/* Synthetic pointer events do not set :hover. Keep the production card
            hover transform active so this exercises its real stacking context. */}
        <div className="rag-card" style={{ transform: 'translateY(-2px)' }}><SafetyCheckSetting enabled={enabled} onChange={setEnabled} /></div>
      </Tabs.Content>
    </Tabs.Root>
    <AnswerCard answer="A public fixture answer." safety={{ enabled, checked: enabled, flagged: false }} sourceDiversity={{ single_source_warning: false }} />
    <ol>{results.map(row => <li key={row}>{row}</li>)}</ol></>
}
createRoot(document.querySelector('#root')).render(<Check />)

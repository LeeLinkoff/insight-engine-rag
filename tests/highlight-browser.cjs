'use strict';

// Generate a browser regression page using the production injector. Opening the
// page executes the marker in real iframe DOMs and displays each assertion.
const fs = require('node:fs');
const path = require('node:path');
const { injectHighlight } = require('../backend/highlight-safe');
const fixtures = [
  { name: 'Ignores query text in boot scripts and unrelated page scripts', body: '<p>Ordinary visible content.</p><script>var fixture = "missing phrase";</script>', needle: 'missing phrase', marks: 0 },
  { name: 'Does not extend a match into unrelated French text or the boot query', body: '<p>documentation examples</p><p>exemples de documentation, sans autorisation préalable.</p>', needle: 'documentation examples', marks: 1, text: 'documentation examples' },
  { name: 'Marks every occurrence in the same text node', body: '<p>quick brown fox. quick brown fox.</p>', needle: 'quick brown fox', marks: 2 },
  { name: 'Prefers complete phrases over broad windows between repeated first words', body: '<p>A return policy explains how to return purchased products. A return policy explains how to return purchased products. A return policy applies.</p>', needle: 'return policy', marks: 3, text: 'return policy return policy return policy' },
  { name: 'Matches across inline markup', body: '<p>quick <em>brown</em> fox.</p>', needle: 'quick brown fox', marks: 3 },
  { name: 'Preserves single-edit fuzzy matching', body: '<p>quick brown fox.</p>', needle: 'quick browm fox', marks: 1 },
  { name: 'Retries a small token window with the established larger gap', body: '<p>quick one two three four brown fox.</p>', needle: 'quick brown fox', marks: 1, maxGap: 2 },
  { name: 'Detects text arriving after the first pass', body: '<p id="late">Waiting.</p><script>setTimeout(function(){document.getElementById("late").textContent="quick brown fox"},100)</script>', needle: 'quick brown fox', marks: 1 },
  { name: 'Safely handles a closing-script phrase and reports no match', body: '<p>Ordinary visible content.</p>', needle: '</script><script>unexpected()</script>', marks: 0 }
].map(fixture => ({ ...fixture, html: injectHighlight('<!doctype html><html><head><meta charset="utf-8"></head><body>' + fixture.body + '</body></html>', fixture.needle, { maxGap: fixture.maxGap || 80 }) }));

const html = `<!doctype html><html><head><meta charset="utf-8"><title>Highlight browser regression</title></head><body>
<h1>Highlight browser regression</h1><p id="summary">Running…</p><ol id="results"></ol>
<script>
const fixtures = ${JSON.stringify(fixtures).replace(/</g, '\\u003c')};
let done=0, passed=0;
for (const fixture of fixtures) {
  const row=document.createElement('li'); row.textContent='RUNNING: '+fixture.name;
  document.getElementById('results').append(row);
  const frame=document.createElement('iframe'); frame.style.cssText='display:block;width:600px;height:100px;margin:8px';
  frame.onload=()=>setTimeout(()=>{
    const doc=frame.contentDocument;
    const marks=[...doc.querySelectorAll('mark[data-rag-highlight]')];
    const status=doc.querySelector('[data-rag-highlight-status]');
    const expected=fixture.marks===0 ? 'No matches found' : 'Highlighted ';
    const ok=marks.length===fixture.marks && status && status.textContent.startsWith(expected)
      && (!fixture.text || marks.map(mark=>mark.textContent).join(' ')==fixture.text);
    row.firstChild.textContent=(ok?'PASS: ':'FAIL: ')+fixture.name+' (marks='+marks.length+')';
    if(ok) passed++;
    done++;
    document.getElementById('summary').textContent=passed+'/'+fixtures.length+' passed; '+done+'/'+fixtures.length+' completed';
  },600);
  frame.srcdoc=fixture.html; row.append(frame);
}
</script></body></html>`;
const destination = path.join(__dirname, '../ai/codex_openai/.local/tmp/highlight-browser.html');
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, html);
console.log(destination);

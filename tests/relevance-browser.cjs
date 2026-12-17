'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('../frontend/node_modules/esbuild');
const directory = path.resolve(__dirname, '../ai/codex_openai/.local/tmp');
fs.mkdirSync(directory, { recursive: true });
buildSync({ entryPoints: [path.resolve(__dirname, 'relevance-browser.jsx')], bundle: true, format: 'iife', platform: 'browser',
  nodePaths: [path.resolve(__dirname, '../frontend/node_modules')], outfile: path.join(directory, 'relevance-browser.js'), loader: { '.txt': 'text' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.VITE_API_BASE': '""', 'import.meta.env.BASE_URL': '"/mvps/rag/"' } });
const css = fs.readFileSync(path.resolve(__dirname, '../frontend/src/App.css'), 'utf8');
fs.writeFileSync(path.join(directory, 'relevance-browser.html'), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Relevance help browser regression</title><style>${css}</style></head><body><div id="root"></div><script src="/__relevance-browser.js"></script></body></html>`);
fs.writeFileSync(path.join(directory, 'relevance-phone.html'), '<!doctype html><html><head><title>Phone relevance help regression</title></head><body><p>Real production components in a 375px viewport.</p><iframe title="Phone relevance help" src="/__relevance-browser" style="width:375px;height:750px;border:2px solid #777"></iframe></body></html>');

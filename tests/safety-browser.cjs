'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('../frontend/node_modules/esbuild');
const directory = path.resolve(__dirname, '../ai/codex_openai/.local/tmp');
buildSync({ entryPoints: [path.resolve(__dirname, 'safety-browser.jsx')], bundle: true, format: 'iife', platform: 'browser', nodePaths: [path.resolve(__dirname, '../frontend/node_modules')], outfile: path.join(directory, 'safety-browser.js'), define: { 'process.env.NODE_ENV': '"production"' } });
const css = fs.readFileSync(path.resolve(__dirname, '../frontend/src/App.css'), 'utf8');
fs.writeFileSync(path.join(directory, 'safety-browser.html'), `<!doctype html><html><head><meta charset="utf-8"><title>Safety setting browser regression</title><style>${css}</style></head><body><div id="root"></div><script src="/__safety-browser.js"></script></body></html>`);
fs.writeFileSync(path.join(directory, 'safety-phone.html'), '<!doctype html><html><head><title>Phone safety setting regression</title></head><body><p>Real production components in a 375px viewport.</p><iframe title="Phone safety setting" src="/__safety-browser" style="width:375px;height:750px;border:2px solid #777"></iframe></body></html>');

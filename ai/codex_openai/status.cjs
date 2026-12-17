'use strict';

// Read-only native protocol diagnostic. Never grants trust or edits settings.
const path = require('node:path');
const { spawn } = require('node:child_process');
const { root, local, writeJson, projectEnvironment } = require('./lib.cjs');

function inspect() {
  return new Promise((resolve, reject) => {
    const child = spawn('codex', ['app-server', '--listen', 'stdio://'], {
      cwd: root, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: projectEnvironment(),
    });
    let buffer = '';
    let finished = false;
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => finish(new Error('Native hook discovery timed out after 20 seconds.')), 20000);
    const send = request => child.stdin.write(`${JSON.stringify(request)}\n`);
    child.on('error', error => finish(error));
    child.stdin.on('error', error => finish(error));
    child.on('exit', code => {
      if (!finished) finish(new Error(`Native app-server exited before hook discovery (${code}).`));
    });
    // Startup logs may contain unrelated user configuration; do not copy them.
    child.stderr.resume();
    child.stdout.on('data', chunk => {
      buffer += chunk.toString();
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 1) {
          if (message.error) { finish(new Error(`Native initialization failed: ${message.error.message}`)); return; }
          send({ method: 'initialized', params: {} });
          send({ id: 2, method: 'hooks/list', params: { cwds: [root] } });
        }
        if (message.id === 2) {
          if (message.error) { finish(new Error(`Native hook listing failed: ${message.error.message}`)); return; }
          const entries = message.result.data || [];
          const source = path.join(root, '.codex/hooks.json').toLowerCase();
          finish(null, {
            at: new Date().toISOString(),
            hooks: entries.flatMap(entry => entry.hooks).filter(hook => path.resolve(hook.sourcePath).toLowerCase() === source)
              .map(hook => ({ event: hook.eventName, enabled: hook.enabled, trust: hook.trustStatus })),
            errors: entries.flatMap(entry => entry.errors),
            warnings: entries.flatMap(entry => entry.warnings),
          });
        }
      }
    });
    send({ id: 1, method: 'initialize', params: {
      clientInfo: { name: 'insight-guardrail-status', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    } });
  });
}

if (require.main === module) inspect().then(result => {
  writeJson(path.join(local, 'reports', 'native-hooks.json'), result);
  console.log(JSON.stringify(result, null, 2));
  if (result.errors.length || result.hooks.length !== 4) process.exitCode = 1;
  else if (result.hooks.some(hook => !hook.enabled || !['trusted', 'managed'].includes(hook.trust))) process.exitCode = 2;
}).catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { inspect };

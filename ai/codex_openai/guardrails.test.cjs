'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { root, home, local, temp, projectEnvironment, run, git, isSecretPath, pathProblem, commandProblem,
  contentProblems, patchPaths, changedSince, removeLocal } = require('./lib.cjs');
const { preTool, handle } = require('./hook.cjs');
const { planChecks, pairedProblems, indexSnapshot } = require('./validate.cjs');
const { registration, temporaryConfiguration } = require('./install.cjs');

test('child processes use project temp defaults without changing the parent environment', () => {
  const before = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  const environment = projectEnvironment({ temp: 'outside', TMP: 'outside', GUARDRAIL_TEST_FLAG: 'preserved' });
  assert.equal(environment.TEMP, temp);
  assert.equal(environment.TMP, temp);
  assert.equal(environment.TMPDIR, temp);
  assert.equal(environment.temp, undefined);
  assert.equal(environment.GUARDRAIL_TEST_FLAG, 'preserved');
  const actual = run(process.execPath, ['-p', "require('node:os').tmpdir()"]);
  assert.equal(path.resolve(actual.trim()), temp);
  assert.deepEqual({ TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR }, before);
});

test('native project temp configuration points to the same ignored local folder', () => {
  const configuration = temporaryConfiguration();
  for (const name of ['TEMP', 'TMP', 'TMPDIR']) {
    assert.ok(configuration.includes(`${name} = ${JSON.stringify(temp.replaceAll('\\', '/'))}`));
  }
  assert.equal(fs.readFileSync(path.join(root, '.codex/config.toml'), 'utf8'), configuration);
});

test('cleanup retries a transient Windows file lock', { skip: process.platform !== 'win32' }, async () => {
  fs.mkdirSync(local, { recursive: true });
  const fixture = fs.mkdtempSync(path.join(local, 'test-lock-'));
  const file = path.join(fixture, 'held.txt');
  fs.writeFileSync(file, 'temporary test data');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$testLockStream = [System.IO.File]::Open($env:GUARDRAIL_TEST_LOCK_FILE, 'Open', 'ReadWrite', 'None'); " +
    "try { [Console]::WriteLine('locked'); Start-Sleep -Milliseconds 350 } finally { $testLockStream.Dispose() }"], {
    windowsHide: true, env: projectEnvironment({ GUARDRAIL_TEST_LOCK_FILE: file }),
  });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  child.stderr.resume();
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Windows test process did not acquire its temporary-file lock.')), 10000);
      const finish = error => { clearTimeout(timer); error ? reject(error) : resolve(); };
      child.stdout.once('data', data => finish(data.toString().includes('locked') ? null : new Error('Unexpected lock-test output.')));
      child.once('error', finish);
      child.once('exit', () => finish(new Error('Lock-test process exited before signaling its lock.')));
    });
    assert.throws(() => fs.rmSync(file), error => ['EPERM', 'EBUSY', 'EACCES'].includes(error.code));
    removeLocal(fixture);
    assert.equal(fs.existsSync(fixture), false);
    assert.equal(await exited, 0);
  } finally {
    if (child.exitCode === null) child.kill();
    await exited.catch(() => {});
    if (fs.existsSync(fixture)) removeLocal(fixture);
  }
});

test('normal inspection, builds, and ordinary authorized Git operations remain available', () => {
  for (const command of ['git status --short', 'git diff --check', 'git clean -nd',
    'git reset --soft HEAD~1', 'git push origin feature', 'git commit -m "fix"',
    'node ai/codex_openai/validate.cjs --all']) {
    assert.equal(commandProblem(command), null, command);
  }
});

test('destructive Git patterns are blocked across separators and common flags', () => {
  for (const command of ['git reset --hard HEAD', 'git -C backend reset --hard',
    'git.exe clean -fdx', 'git clean --force -d', 'git push -f origin main',
    'git push --force-with-lease', 'git push origin +main',
    'git status; git reset --hard', 'git status\ngit clean -fd',
    'git commit --no-verify', 'git -c core.hooksPath=/tmp/empty commit']) {
    assert.ok(commandProblem(command), command);
  }
});

test('tool hook denies unsafe commands without silently granting permissions', () => {
  const denied = preTool({ tool_name: 'Bash', tool_input: { command: 'git reset --hard' } });
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.deepEqual(preTool({ tool_name: 'Bash', tool_input: { cmd: 'git status' } }), {});
  assert.deepEqual(preTool({ tool_name: 'mcp__example__read', tool_input: { command: 'git reset --hard' } }), {});
});

test('secret filenames are rejected while example templates remain available', () => {
  for (const file of ['.env', 'backend/.env.production', 'secrets/openai_key.txt',
    'secrets\\password.txt', 'keys/deploy_key', 'keys/id_rsa', 'server.pem']) assert.ok(isSecretPath(file), file);
  for (const file of ['backend/.env.example', '.env.sample', 'frontend/src/App.jsx']) assert.equal(isSecretPath(file), false, file);
});

test('patch validation checks additions, updates, deletions, and move destinations', () => {
  const patch = ['*** Begin Patch', '*** Update File: frontend/src/App.jsx',
    '*** Move to: ../outside.jsx', '*** Add File: .env', '*** Delete File: old.txt', '*** End Patch'].join('\n');
  assert.deepEqual(patchPaths(patch), ['frontend/src/App.jsx', '../outside.jsx', '.env', 'old.txt']);
  const denied = preTool({ tool_name: 'apply_patch', cwd: root, tool_input: { command: patch } });
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(pathProblem('frontend/src/App.jsx'), null);
  assert.ok(pathProblem('../outside.jsx'));
  assert.ok(pathProblem('.env'));
});

test('edits through directory links cannot escape the repository', () => {
  fs.mkdirSync(local, { recursive: true });
  const fixture = fs.mkdtempSync(path.join(local, 'test-links-'));
  try {
    fs.symlinkSync(path.dirname(root), path.join(fixture, 'outside'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.ok(pathProblem(path.join(fixture, 'outside', 'new-file.txt')));
  } finally { removeLocal(fixture); }
});

test('credential detection reports types without returning secret values', () => {
  const token = ['sk', 'proj', 'x'.repeat(35)].join('-');
  const issues = contentProblems(`const token = '${token}'`);
  assert.ok(issues.includes('Possible OpenAI secret key'));
  assert.ok(!JSON.stringify(issues).includes(token));
  const privateHeader = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  assert.ok(contentProblems(privateHeader).includes('Private key material'));
  assert.deepEqual(contentProblems('const PUBLIC_API_BASE = "/api";'), []);
});

test('unresolved conflict markers fail validation', () => {
  assert.ok(contentProblems('<'.repeat(7) + ' HEAD\nbroken\n' + '='.repeat(7)).includes('Unresolved merge-conflict marker'));
});

test('baseline comparisons preserve pre-existing changes and notice additions/deletions', () => {
  assert.deepEqual(changedSince({ 'user-todo.md': 'dirty-hash', 'old.js': 'old' },
    { 'user-todo.md': 'dirty-hash', 'new.js': 'new' }), ['old.js', 'new.js']);
});

test('checks follow affected components and maintained backend pairs', () => {
  assert.deepEqual(planChecks(['README.md']), { backend: false, frontend: false, workflows: false, guardrails: false });
  assert.equal(planChecks(['frontend/src/App.jsx']).frontend, true);
  assert.equal(planChecks(['.github/workflows/ci.yml']).workflows, true);
  assert.equal(planChecks(['ai/codex_openai/policy.json']).guardrails, true);
  assert.equal(pairedProblems(['backend/server.js']).length, 1);
  assert.deepEqual(pairedProblems(['backend/server.js', 'backend/server.ts']), []);
});

test('staged snapshot is the index and does not include unrelated untracked work', () => {
  const snapshot = indexSnapshot();
  try {
    assert.equal(fs.readFileSync(path.join(snapshot, 'backend/server.js'), 'utf8'), git(['show', ':backend/server.js']));
    const trackedTodo = git(['ls-files', '--', 'INSIGHT_ENGINE_TODO.md']).trim();
    if (!trackedTodo) assert.equal(fs.existsSync(path.join(snapshot, 'INSIGHT_ENGINE_TODO.md')), false);
  } finally { removeLocal(snapshot); }
});

test('registration dispatches to the same hook from repository subdirectories', () => {
  const config = registration();
  assert.deepEqual(Object.keys(config.hooks), ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop']);
  const command = config.hooks.SessionStart[0].hooks[0].command;
  const prefix = 'node -e "';
  assert.ok(command.startsWith(prefix) && command.endsWith('"'));
  const result = spawnSync(process.execPath, ['-e', command.slice(prefix.length, -1)], {
    cwd: path.join(root, 'backend'), encoding: 'utf8', windowsHide: true,
    input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: path.join(root, 'backend') }),
  });
  assert.equal(result.status, 0, result.stderr);
  const context = JSON.parse(result.stdout).hookSpecificOutput;
  assert.equal(context.hookEventName, 'SessionStart');
  assert.match(context.additionalContext, /Verify unfamiliar capabilities/);
});

test('Codex registrations point at the AI setup and the Git hook stays independent', () => {
  const installed = JSON.parse(fs.readFileSync(path.join(root, '.codex/hooks.json'), 'utf8'));
  assert.deepEqual(installed, registration());
  assert.match(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), /ai\/codex_openai\/AGENTS\.md/);
  const gitHook = fs.readFileSync(path.join(root, '.githooks/pre-commit'), 'utf8');
  assert.doesNotMatch(gitHook, /codex_openai/);
  assert.match(gitHook, /^actionlint \|\| fail/m);
  for (const name of ['.gitignore', '.gitattributes', 'git-hooks']) {
    assert.equal(fs.existsSync(path.join(home, name)), false, `${name} belongs outside the AI folder`);
  }
});

test('malformed hook input fails visibly instead of reporting success', () => {
  const result = spawnSync(process.execPath, [path.join(home, 'hook.cjs')], {
    input: 'invalid JSON', encoding: 'utf8', windowsHide: true,
  });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /hook failed/);
});

test('a missing turn baseline produces a warning instead of a false pass', () => {
  const result = handle({ hook_event_name: 'Stop', session_id: 'regression-missing', turn_id: 'missing' });
  assert.match(result.systemMessage, /was not run/);
});

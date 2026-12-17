'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const home = __dirname;
const root = path.resolve(home, '../..');
const local = path.join(home, '.local');
const temp = path.join(local, 'tmp');
const policy = JSON.parse(fs.readFileSync(path.join(home, 'policy.json'), 'utf8'));

function projectEnvironment(overrides = {}) {
  fs.mkdirSync(temp, { recursive: true });
  const environment = { ...process.env, ...overrides };
  // Environment names are case-insensitive on Windows. Remove alternate casing
  // before setting the project-local defaults. Do not change the parent process.
  for (const key of Object.keys(environment)) {
    if (['TEMP', 'TMP', 'TMPDIR'].includes(key.toUpperCase())) delete environment[key];
  }
  return { ...environment, TEMP: temp, TMP: temp, TMPDIR: temp };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024,
    windowsHide: true, ...options, env: projectEnvironment(options.env),
  });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} failed: ${result.error?.message || result.stderr || result.stdout || result.status}`);
  }
  return result.stdout;
}

function git(args) { return run('git', args); }
function slash(file) { return file.replaceAll('\\', '/'); }
function splitNull(text) { return text.split('\0').filter(Boolean); }

function isSecretPath(file) {
  const normalized = slash(file).toLowerCase();
  const base = path.posix.basename(normalized);
  return normalized.split('/').includes('secrets') ||
    (/^\.env(?:\.|$)/.test(base) && !/^\.env\.(?:example|sample|template)$/.test(base)) ||
    /^(?:id_rsa|id_ed25519|deploy_key)(?:$|\.)/.test(base) || /\.(?:pem|key|p12|pfx)$/.test(base);
}

function pathProblem(file, cwd = root) {
  const absolute = path.resolve(cwd, file);
  const relative = path.relative(root, absolute);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return 'File edits must stay inside this repository.';
  }
  let existing = absolute;
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing);
  const realRoot = fs.realpathSync(root);
  const realRelative = path.relative(realRoot, fs.realpathSync(existing));
  if (realRelative === '..' || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) {
    return 'This edit follows a link outside the repository.';
  }
  if (isSecretPath(relative)) return 'Editing secret or credential files requires a separately reviewed exception.';
  return null;
}

function commandProblem(command) {
  for (const rule of policy.commandRules) {
    if (new RegExp(rule.pattern, 'i').test(command)) return rule.reason;
  }
  return null;
}

function patchPaths(patch) {
  const files = [];
  for (const line of patch.split(/\r?\n/)) {
    const match = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/.exec(line);
    if (match) files.push(match[1]);
  }
  return files;
}

function contentProblems(text) {
  const issues = [];
  if (/^(?:<{7}(?:\s|$)|={7}$|>{7}(?:\s|$))/m.test(text)) issues.push('Unresolved merge-conflict marker');
  if (/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/.test(text)) issues.push('Private key material');
  if (/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/.test(text)) issues.push('Possible OpenAI secret key');
  if (/\b(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16})\b/.test(text)) issues.push('Possible access token');
  return issues;
}

function changedFiles(staged = false) {
  return [...new Set(staged
    ? splitNull(git(['diff', '--cached', '--name-only', '--diff-filter=ACMRD', '-z']))
    : [...splitNull(git(['diff', 'HEAD', '--name-only', '-z'])),
      ...splitNull(git(['ls-files', '--others', '--exclude-standard', '-z']))])];
}

function fingerprint() {
  const files = splitNull(git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']));
  const entries = {};
  for (const file of files) {
    if (isSecretPath(file)) continue;
    const absolute = path.join(root, file);
    if (!fs.existsSync(absolute) || !fs.lstatSync(absolute).isFile()) continue;
    entries[file] = crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex');
  }
  return entries;
}

function changedSince(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(file => before[file] !== after[file]);
}

function sessionPath(input) {
  if (!input.session_id || !input.turn_id) throw new Error('Hook input is missing session_id or turn_id.');
  const key = crypto.createHash('sha256').update(`${input.session_id}\0${input.turn_id}`).digest('hex');
  return path.join(local, 'turns', `${key}.json`);
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
  fs.renameSync(temporary, file);
}

// Only disposable directories created beneath our own ignored runtime folder.
// Node removes directory links themselves; it does not recurse into their targets.
function removeLocal(directory) {
  const relative = path.relative(local, path.resolve(directory));
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('Refusing cleanup outside the guardrail runtime directory.');
  }
  const parent = fs.realpathSync(path.dirname(directory));
  const realRelative = path.relative(fs.realpathSync(local), parent);
  if (realRelative === '..' || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) {
    throw new Error('Refusing cleanup through a parent link outside the runtime directory.');
  }
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

module.exports = { home, root, local, temp, projectEnvironment, policy, run, git, slash, splitNull, isSecretPath,
  pathProblem, commandProblem, patchPaths, contentProblems, changedFiles, fingerprint,
  changedSince, sessionPath, writeJson, removeLocal };

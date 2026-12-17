'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { home, root, local, policy, run, git, splitNull, isSecretPath,
  contentProblems, changedFiles, writeJson, removeLocal } = require('./lib.cjs');

function planChecks(files, all = false) {
  return {
    backend: all || files.some(file => file.startsWith('backend/') || file === 'shared/highlight-client.txt'),
    frontend: all || files.some(file => file.startsWith('frontend/') || file === 'shared/highlight-client.txt'),
    workflows: all || files.some(file => file.startsWith('.github/workflows/')),
    guardrails: all || files.some(file => /^(?:ai\/codex_openai\/|\.codex\/|\.githooks\/|AGENTS\.md$)/.test(file)),
  };
}

function pairedProblems(files) {
  const set = new Set(files);
  return policy.pairedBackendModules.flatMap(name => {
    const js = `backend/${name}.js`;
    const ts = `backend/${name}.ts`;
    return set.has(js) !== set.has(ts) ? [`Review both ${js} and ${ts}; only one member of the maintained pair changed.`] : [];
  });
}

function indexSnapshot() {
  fs.mkdirSync(local, { recursive: true });
  const directory = fs.mkdtempSync(path.join(local, 'index-'));
  try {
    // Export the real index without staging, stashing, or changing user files.
    git(['checkout-index', '--all', `--prefix=${directory.replaceAll('\\', '/')}/`]);
    for (const component of ['backend', 'frontend']) {
      const installed = path.join(root, component, 'node_modules');
      const destination = path.join(directory, component, 'node_modules');
      if (fs.existsSync(installed) && fs.existsSync(path.dirname(destination))) {
        fs.symlinkSync(installed, destination, process.platform === 'win32' ? 'junction' : 'dir');
      }
    }
    return directory;
  } catch (error) {
    removeLocal(directory);
    throw error;
  }
}

function validate({ files, all = false, staged = false } = {}) {
  files ??= all
    ? [...new Set(splitNull(git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'])))]
    : changedFiles(staged);
  const checks = [];
  const check = (name, operation) => {
    try {
      const detail = operation();
      checks.push({ name, passed: true, detail: detail?.trim() || '' });
    } catch (error) {
      checks.push({ name, passed: false, detail: error.message });
    }
  };
  const planned = planChecks(files, all);
  let workspace = root;
  let buildDirectory;
  try {
    if (staged && files.length) workspace = indexSnapshot();
    check('Patch whitespace', () => {
      if (files.length) return git(['diff', ...(staged ? ['--cached'] : ['HEAD']), '--check', '--', ...files]);
    });
    check('Conflict markers and accidental credentials', () => {
      const issues = [];
      for (const file of files) {
        const absolute = path.join(workspace, file);
        if (!fs.existsSync(absolute)) continue; // Deleting a credential file is allowed.
        if (isSecretPath(file)) { issues.push(`${file}: credential files must not be committed or edited by this workflow`); continue; }
        if (!fs.lstatSync(absolute).isFile()) continue;
        // Only inspect text. Never print the matching token or private key.
        const bytes = fs.readFileSync(absolute);
        if (bytes.includes(0)) continue;
        for (const issue of contentProblems(bytes.toString('utf8'))) issues.push(`${file}: ${issue}`);
      }
      if (issues.length) throw new Error(issues.join('\n'));
    });
    if (!all) check('Backend JavaScript / TypeScript pairs', () => {
      const issues = pairedProblems(files);
      if (issues.length) throw new Error(issues.join('\n'));
    });
    if (planned.backend) {
      check('Backend JavaScript syntax', () => {
        for (const name of policy.pairedBackendModules) {
          run(process.execPath, ['--check', path.join(workspace, 'backend', `${name}.js`)]);
        }
      });
      check('Backend strict TypeScript', () => {
        const compiler = path.join(root, 'backend/node_modules/typescript/bin/tsc');
        if (!fs.existsSync(compiler)) throw new Error('Backend dependencies are missing. Install the locked project dependencies before validating.');
        return run(process.execPath, [compiler, '--noEmit', '-p', path.join(workspace, 'backend/tsconfig.json')]);
      });
    }
    if (planned.frontend) check('Frontend production build', () => {
      const vite = path.join(root, 'frontend/node_modules/vite/bin/vite.js');
      if (!fs.existsSync(vite)) throw new Error('Frontend dependencies are missing. Install the locked project dependencies before validating.');
      fs.mkdirSync(local, { recursive: true });
      buildDirectory = fs.mkdtempSync(path.join(local, 'build-'));
      return run(process.execPath, [vite, 'build', '--outDir', buildDirectory, '--emptyOutDir'], {
        cwd: path.join(workspace, 'frontend'),
      });
    });
    if (planned.workflows) check('GitHub Actions and shell scripts', () => {
      const directory = path.join(workspace, '.github/workflows');
      const workflows = fs.readdirSync(directory).filter(file => /\.ya?ml$/i.test(file)).map(file => path.join(directory, file));
      return run('actionlint', workflows, { cwd: workspace });
    });
    if (planned.guardrails) check('Guardrail regression tests', () =>
      run(process.execPath, ['--test', path.join(home, 'guardrails.test.cjs')]));
  } catch (error) {
    checks.push({ name: 'Validation setup', passed: false, detail: error.message });
  } finally {
    for (const directory of [buildDirectory, workspace !== root ? workspace : null].filter(Boolean)) {
      try { removeLocal(directory); } catch (error) {
        checks.push({ name: 'Temporary directory cleanup', passed: false,
          detail: `${directory}: ${error.message}. Close the process holding it and retry; cleanup was not completed.` });
      }
    }
  }
  const result = { at: new Date().toISOString(), mode: staged ? 'staged index' : all ? 'all' : 'selected changes',
    files, passed: checks.every(item => item.passed), checks,
    limitations: ['No live API evals or browser behavior tests.',
      'Frontend ESLint is not runnable: its packages and npm script are absent.',
      'Pair checks require both files to change; they do not prove JS/TS equivalence.'] };
  writeJson(path.join(local, 'reports', 'latest.json'), result);
  return result;
}

function format(result) {
  return result.checks.map(item => `${item.passed ? 'PASS' : 'FAIL'} ${item.name}${item.detail && !item.passed ? `\n${item.detail}` : ''}`).join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !['--all', '--changed', '--staged'].includes(args[0])) {
    console.error('Usage: node ai/codex_openai/validate.cjs --all|--changed|--staged');
    process.exitCode = 2;
  } else {
    try {
      const result = validate({ all: args[0] === '--all', staged: args[0] === '--staged' });
      console.log(format(result));
      console.log('Report: ai/codex_openai/.local/reports/latest.json');
      process.exitCode = result.passed ? 0 : 1;
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}

module.exports = { planChecks, pairedProblems, indexSnapshot, validate, format };

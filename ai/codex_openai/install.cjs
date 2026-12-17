'use strict';

// Only discovery metadata and temporary-directory pointers are written outside
// ai/codex_openai.
// Do not edit global config, credentials, trust records, or Git's config.
const fs = require('node:fs');
const path = require('node:path');
const { root, temp, projectEnvironment } = require('./lib.cjs');

function registration() {
  // Node resolves the Git root, so this works from frontend/, backend/, spaces
  // in checkout paths, and both PowerShell and POSIX hook shells.
  const command = 'node -e "require(\'node:child_process\').execFileSync(process.execPath,' +
    '[require(\'node:path\').join(require(\'node:child_process\').execFileSync(\'git\',' +
    '[\'rev-parse\',\'--show-toplevel\'],{encoding:\'utf8\'}).trim(),' +
    '\'ai/codex_openai/hook.cjs\')],{stdio:\'inherit\'})"';
  return {
    description: 'Registration only. All project policy and implementation lives in ai/codex_openai/.',
    hooks: Object.fromEntries(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop'].map(event => [event, [{
      hooks: [{ type: 'command', command,
        timeout: event === 'Stop' ? 180 : 30,
        ...(event === 'SessionStart' ? { additionalContextLimit: 2500 } : {}),
      }],
    }]])),
  };
}

function temporaryConfiguration() {
  const location = JSON.stringify(temp.replaceAll('\\', '/'));
  return '# Project-local temporary-file defaults only. No global configuration changes.\n' +
    '# Regenerate deliberately if this checkout moves to another absolute path.\n' +
    '[shell_environment_policy.set]\n' +
    ['TEMP', 'TMP', 'TMPDIR'].map(name => `${name} = ${location}`).join('\n') + '\n';
}

function install() {
  const directory = path.join(root, '.codex');
  const registrations = [
    ['hooks.json', `${JSON.stringify(registration(), null, 2)}\n`],
    ['config.toml', temporaryConfiguration()],
  ];
  for (const [name, expected] of registrations) {
    const target = path.join(directory, name);
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8').replaceAll('\r\n', '\n') !== expected) {
      throw new Error(`An existing .codex/${name} differs. Merge it deliberately; this installer will not overwrite it.`);
    }
  }
  projectEnvironment(); // Create the destination before commands receive it.
  fs.mkdirSync(directory, { recursive: true });
  for (const [name, expected] of registrations) {
    const target = path.join(directory, name);
    if (!fs.existsSync(target)) fs.writeFileSync(target, expected, { flag: 'wx' });
  }
  console.log('Registered project hooks in .codex/hooks.json.');
  console.log(`Project command TEMP/TMP/TMPDIR: ${temp}`);
  console.log('Open a new/resumed project session, then review and trust the hooks in the app.');
}

if (require.main === module) {
  try { install(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { registration, temporaryConfiguration, install };

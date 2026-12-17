'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { home, root, local, commandProblem, pathProblem, patchPaths, fingerprint,
  changedSince, sessionPath, writeJson } = require('./lib.cjs');

function context(event, text) {
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
}

function preTool(input) {
  const args = input.tool_input || {};
  let problem;
  if (['Bash', 'exec_command', 'shell', 'shell_command'].includes(input.tool_name)) {
    const command = typeof args.command === 'string' ? args.command
      : Array.isArray(args.command) ? args.command.join(' ') : args.cmd;
    if (typeof command === 'string') problem = commandProblem(command);
  } else if (['apply_patch', 'Edit', 'Write'].includes(input.tool_name)) {
    const patch = typeof args === 'string' ? args : args.command || args.patch || '';
    const files = patchPaths(patch);
    if (args.file_path) files.push(args.file_path);
    for (const file of files) {
      problem = pathProblem(file, input.cwd || root);
      if (problem) break;
    }
  }
  return problem ? { hookSpecificOutput: { hookEventName: 'PreToolUse',
    permissionDecision: 'deny', permissionDecisionReason: problem } } : {};
}

function handle(input) {
  const event = input.hook_event_name;
  if (event === 'SessionStart') {
    return context(event, fs.readFileSync(path.join(home, 'AGENTS.md'), 'utf8'));
  }
  if (event === 'UserPromptSubmit') {
    // Store hashes only: never prompts, transcripts, commands, or file contents.
    writeJson(sessionPath(input), { before: fingerprint() });
    return context(event, 'Preserve the accepted task and constraints. Verify capabilities before making claims. '+
      'Inspect Git status, keep edits scoped, and report only checks that actually ran. '+
      'Project rules: ai/codex_openai/AGENTS.md.');
  }
  if (event === 'PreToolUse') return preTool(input);
  if (event === 'Stop') {
    const stateFile = sessionPath(input);
    if (!fs.existsSync(stateFile)) {
      return { systemMessage: 'Codex validation was not run: this turn has no baseline. Run node ai/codex_openai/validate.cjs --changed before claiming verification.' };
    }
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const files = changedSince(state.before, fingerprint());
    if (!files.length) return {};
    const { validate, format } = require('./validate.cjs');
    const result = validate({ files });
    if (result.passed) return context('Stop', `Automatic validation passed:\n${format(result)}\nReport: ai/codex_openai/.local/reports/latest.json`);
    const feedback = `Automatic validation failed:\n${format(result)}\nFix failures in scope; do not weaken checks. `+
      'If blocked by the environment or unrelated work, report the exact limitation without claiming success.';
    // Ask for one corrective continuation, then surface persistent failures without a loop.
    return input.stop_hook_active ? { systemMessage: feedback } : { decision: 'block', reason: feedback };
  }
  throw new Error(`Unsupported hook event: ${event}`);
}

if (require.main === module) {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    console.log(JSON.stringify(handle(input)));
  } catch (error) {
    console.error(`Codex project hook failed: ${error.message}`);
    // Exit 2 blocks supported PreToolUse calls and requests continuation for Stop.
    process.exitCode = 2;
  }
}

module.exports = { context, preTool, handle };

# Codex project guardrails

This folder owns the project's AI instructions, policies, Codex lifecycle hooks,
validation scripts, tests, and local reports. Git configuration stays at the
repository root; actual Git hooks stay in `.githooks/`. This setup does not
replace the application's RAG guardrails.

## Layout and root configuration

| File | Purpose |
| --- | --- |
| `AGENTS.md` | Authoritative project working instructions |
| `policy.json` | Maintained JS/TS pairs and recognizable destructive-command rules |
| `hook.cjs` | Codex lifecycle dispatcher |
| `lib.cjs` | Policy checks, safe local paths, Git inspection, and hash baselines |
| `validate.cjs` | Validator for Codex and manual use |
| `guardrails.test.cjs` | Regression tests for the guardrails |
| `install.cjs` | Installs only project hook discovery metadata |
| `status.cjs` | Queries the installed native app-server for discovery and trust status |
| `.local/` | Ignored baselines, validation reports, and temporary builds/index exports |

These small registration files live elsewhere:

- `/AGENTS.md` tells Codex to read this folder's instructions. No policy is duplicated there.
- `/.codex/hooks.json` registers four calls to this folder's dispatcher. Generate it with the installer.
- `/.codex/config.toml` points project command `TEMP`, `TMP`, and `TMPDIR` at
  `ai/codex_openai/.local/tmp/`. Its paths are specific to this checkout.
- `/.githooks/pre-commit` remains the actual Git hook. It owns
  the code checks and does not call anything in this folder. The existing
  `core.hooksPath=.githooks` setting and backend `prepare` script continue to work.

Standard Git configuration stays at the repository root. The existing root
`.gitignore` includes an appended `/ai/codex_openai/.local/` exclusion; its
previous rules are preserved. The root `.gitattributes` scopes LF line endings
to `ai/codex_openai/**`. There are no nested Git configuration files or Git-hook
directories in this folder.

The GitHub workflow files remain where GitHub requires them. This setup does not
change them, global Codex settings, credentials, or the deployment pipeline.

## Activation

From the repository root:

```powershell
node ai/codex_openai/install.cjs
node ai/codex_openai/validate.cjs --all
node ai/codex_openai/status.cjs
git config --get core.hooksPath
```

The last command should print `.githooks`. On a fresh checkout where it does not,
register the existing hook directory with `git config --local core.hooksPath .githooks`.
The installer refuses to overwrite a different hook configuration.

Open a new or resumed project session so Codex discovers the registrations.
Review the four hooks in the desktop app's hook review UI (Settings > Hooks,
or Review hooks where offered). In the CLI, use `/hooks`. Trust review is a Codex
product requirement; creating these files does not establish trust. If the app
does not expose or run these hooks, treat lifecycle enforcement as unavailable,
not active. The root instruction loader and Git checks work independently.

The status command uses the installed native `hooks/list` API without granting
trust. Exit 0 means all four registrations are enabled and trusted in that native
process; exit 2 means review is still required; exit 1 means discovery failed.
It writes `.local/reports/native-hooks.json`. This confirms discovery and trust,
not an end-to-end turn in an already running desktop session.

Do not bypass hook trust. Hooks may need another review after their definitions
change. Never claim native lifecycle integration was tested merely because a
script passed when run manually.

## What runs

- `SessionStart` supplies the project instructions, including after compaction.
- `UserPromptSubmit` records a per-session, per-turn file-hash baseline and
  reinforces task continuity and evidence requirements. It stores no prompt,
  transcript, secret file contents, or command history.
- `PreToolUse` denies identifiable hard reset, forced clean/push, and Git hook
  bypass commands. For native patch edits, it checks credential paths, repository
  boundaries, directory links, and move destinations. It never grants extra permissions.
- `Stop` compares current files with that turn's baseline. It validates only
  newly modified files and relevant components, then asks for one corrective pass
  on failure. Persistent failures produce a warning instead of an endless loop.
- Git pre-commit runs its own checks and does not use this folder.

## Commands and checks

```powershell
node ai/codex_openai/validate.cjs --all
node ai/codex_openai/validate.cjs --changed
node ai/codex_openai/validate.cjs --staged
node --test ai/codex_openai/guardrails.test.cjs
```

Validation covers patch whitespace, conflict markers, common credential patterns,
backend JS syntax and strict TypeScript, the frontend production build, actionlint
(including ShellCheck), and the guardrail tests. Changed-file validation also
requires both maintained backend JS/TS files to be included when either changes.
This checks paired edits, not semantic equivalence. The `--all` command checks the
whole workspace without requiring every historical JS/TS pair to change.

Reports are written to `.local/reports/latest.json`. Temporary builds and index
exports stay beneath `.local/` and are removed after a check. Turn hash baselines
remain there for diagnosis; no generated state is committed. A missing tool or
dependency fails the relevant check. No packages are downloaded automatically.

Child processes launched by these scripts receive `TEMP`, `TMP`, and `TMPDIR`
pointing at `.local/tmp/`. The trusted project config sets the same defaults for
Codex shell commands after a new/resumed session loads it. It does not change the
machine-wide environment or relocate Codex's internal home/runtime folders.
Tools can still use their own explicit paths; temp variables are defaults, not a
filesystem boundary. Confirm the values in a new session before claiming they
apply to every command in the currently running desktop session.

Windows may lock a temporary file while a process uses it. Cleanup retries short
transient locks and reports persistent failures as failed checks, including the
remaining directory. Do not manually delete an active run's files or kill an
unrelated process. Any evidence/checkpoint output should stay beneath `.local/`
when those workflows are added; these names are not automatically created.

Frontend ESLint has a configuration file but currently lacks its packages and
an npm script. It is explicitly not counted as a passing check. Browser behavior
and live OpenAI evals are not run automatically. API calls require appropriate
authorization and can incur cost. The existing CI still runs its own checks.

## Boundaries and maintenance

These are practical guardrails, not an adversarial security boundary. Command
matching does not parse every shell language or inspect arbitrary scripts, MCP
actions, external applications, or later interactive terminal input. File-path
checks cover native patch calls, not every possible filesystem-writing tool.
Token detection is heuristic and cannot identify every secret. Written rules
about scope, authorization, and truthful reporting still require judgment.

Keep the sandbox and normal approval controls enabled. Local Git hooks can be
bypassed; server-side required checks and branch protection must be configured
separately by someone with repository permissions. Changes to these policies
must be deliberate and tested, not a workaround for a failed task.

Official references: [project instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md),
[hook events, discovery, trust, and limitations](https://learn.chatgpt.com/docs/hooks).

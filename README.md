# Insight Engine
### A Retrieval-Augmented Generation (RAG) MVP

A fully custom RAG pipeline with saved-page highlighting and page-retrieval fallbacks, built from scratch. No RAG frameworks, no wrappers, no vibe-coded shortcuts.

---

## What It Does

Insight Engine reads accessible public web pages and lets you ask questions about them. The system retrieves matching sections, generates an answer with citations, and offers original-source links and highlighted previews for verification. Some websites block automated readers, require sign-in or human verification, or depend on JavaScript; the app explains loading failures instead of guaranteeing access to every URL.

---

## Live MVP

[https://leelinkoff.com/mvps/rag/](https://leelinkoff.com/mvps/rag/)

---

## Core Features

### Intelligent Ingestion
- Tries the server reader first (Axios and Cheerio), then a direct browser read where the website permits it. Ordinary Wikipedia article URLs also have a public HTML API fallback.
- Shows which loading method is being tried and gives a clear explanation when retrieval fails. Technical info exposes attempt details and available raw responses; the browser may hide response details for blocked cross-origin requests.
- Saves the retrieved HTML and readable text so ingestion and highlighted previews can use the same page snapshot, without an extension or manual copying.
- Sends readable text to `/api/ingest`, which splits it into chunks for embedding
- Each chunk is embedded using OpenAI's text-embedding-3-small model and stored in an in-memory vector store

### Retrieval-Augmented Answering
- User questions are embedded and compared against all stored chunks using cosine similarity
- The top matching chunks are assembled into a grounded context block
- GPT-4o-mini is instructed to generate a concise answer from that context, with bracket citations
- If the context does not support an answer, the model is instructed to refuse. Citations and relevance scores help users inspect the result; they do not guarantee factual accuracy.

### Relevance Scores & Explanations

- Each source section shows its cosine-similarity score multiplied by 100 and rounded to a whole percentage.
- A **?** button immediately to the right of relevance opens an explanation of what the score means, why it helps rank sections, and how that section's percentage was calculated, with a plain-language example.
- Relevance measures similarity in meaning. It is not the probability that an answer is correct, a measure of source quality, or the percentage of a question answered.
- The explanation appears in a body-level dialog above cards, tabs and existing dialog layers. It scrolls on smaller screens and supports Close, Escape and clicking outside.

### Safety & Bias Guardrails

RAG systems fail in specific, known ways beyond simple hallucination. Insight Engine checks for the main ones explicitly rather than trusting the model's output by default:
- Content safety checking is on by default. When enabled, flagged answers and answers whose check cannot complete are withheld. Users can turn it off for the next question; skipped checks show an unchecked label, never a safety pass. Hover, focus or tap the setting's information button for an explanation. Moderation does not verify factual accuracy or citations.
- Responses are flagged when an answer is grounded in a single source only, since one skewed or outdated document could otherwise appear as broadly confirmed
- An 11-case eval harness checks refusals, citations parsed from answer text, exact factual values, multi-document answers and document prompt injection. It uses five fixed documents plus a real Wikipedia loading case and can gate CI.

### Saved-Page Highlighting

This is the most innovative feature and solves a real trust problem with RAG systems.

A source URL alone can leave users manually searching the original page to verify a claim. Highlighted passages make that comparison easier.

The Highlighter tab and source previews share a saved-page view under `/mvps/rag/?view=highlight`. It reuses the retrieved snapshot when available, removes source-page scripts and active content, and adds the shared highlighting script inside a sandboxed iframe. Source previews use the retrieved passage; the Highlighter tab uses the phrase entered by the user. Matching text is marked and scrolled into view.

Users can open the original source, open a highlighted copy in a new tab, or preview it inline. If a saved snapshot is unavailable, the same page reader attempts retrieval again and reports failures. The older `/api/ingest-urls` and `/api/highlight-proxy` endpoints remain available for compatibility; the current UI uses the shared retrieval flow.

### Modular Frontend Architecture

The React frontend is decomposed into focused components. `App.jsx` coordinates shared state and page loading, questions, health checks and clearing the store. The modules under `frontend/src/api/` handle network requests, retrieval fallbacks, saved snapshots and diagnostics. Presentation components own local interactions such as explanation dialogs.

```
App.jsx
├── PageErrorBoundary.jsx
├── HighlightPage.jsx           (standalone or iframe saved-page view)
├── AboutCard.jsx
├── PageUrlCard.jsx
│   ├── RetrievalStatus.jsx
│   └── TechnicalInfoDialog.jsx
├── RoutingErrorNotice.jsx      (shown if VITE_API_BASE is misconfigured, catching a whole class of broken-URL bugs)
├── HighlighterTab.jsx
├── AskQuestionTab.jsx
│   ├── SafetyCheckSetting.jsx   (default-on checkbox and explanation popup)
│   ├── AnswerCard.jsx           (renders the safety and source-diversity warnings)
│   ├── SourcesCard.jsx
│   │   └── RelevanceHelp.jsx    (per-section score explanation)
│   └── HighlightedPreviewCard.jsx
├── DisclaimerDialog.jsx
├── ErrorDialog.jsx
├── SystemCheckDialog.jsx
└── HowItWorksDialog.jsx
    ├── InstructionSection.jsx
    └── InstructionStep.jsx
```

Tabs and dialogs are built with Radix UI primitives (`@radix-ui/react-tabs`, `@radix-ui/react-dialog`) for accessible keyboard navigation and focus handling, with the visual styling layered on top in `App.css`.

### API Documentation

An interactive Swagger UI, generated from a static OpenAPI 3.0 spec (`swagger-spec.js`), is served at `/api/docs`. It lists the API routes, parameters and response descriptions, with detailed schemas and examples for the main RAG endpoints. Its top-level description explains the safety/bias guardrails. The spec is maintained manually; its presence does not automatically prove that every schema matches runtime behavior.

### Backend Deployment & Diagnostics
- API request start/end logging with timestamps
- 120-second watchdog with clean error response on timeout
- Character-based chunk-size limits for embedding requests
- Restart-safe Docker containerization with environment variable isolation
- Apache routes app API requests on the same origin; the deployment publishes the backend port on host loopback

---

## Project Structure

See the [complete file tree and purpose table](#project-files-and-structure) at the end of this README. `DEPLOYMENT_AND_ARCHITECTURE.md` covers VPS paths and deployment layout.

---

## Architecture

The diagram below shows the current deployment and UI flow, including retrieval fallbacks, saved-page highlighting and optional moderation. The compatibility endpoints remain available: `/api/ingest-urls` is still used by CI to load Wikipedia, while `/api/highlight-proxy` remains a callable HTML highlighter. The current UI uses neither compatibility route.

![Insight Engine current architecture: hosting, UI flow and compatibility endpoints](architecture.png)


**Request flow:**

1. User submits a URL. The shared reader tries the server, then permitted browser fallbacks, and saves a page snapshot. Readable text is posted to `/api/ingest`; the backend chunks and embeds it, storing vectors in memory.
2. User submits a question. Backend embeds the question, runs cosine similarity against stored vectors, selects top chunks.
3. Top chunks plus the question are sent to GPT-4o-mini. With content safety checking enabled, the answer is returned only after moderation completes without flagging it; failures return a withholding notice. Explicitly skipped checks return an unchecked label.
4. The answer and ranked sections are displayed with citations, relevance percentages and verification links. A highlighted view uses the saved page snapshot, adding the shared marker script inside a sandboxed iframe.

---

## Why This App Keeps a Vector Store

This app keeps document text and embeddings in its own store. For each answer, it sends the question and selected passages to Chat Completions; it does not upload the whole store or rely on the model to remember earlier page loads. Sending entire pages on every question would use more context and tokens. Selecting matching sections keeps each request focused.

The vector store solves this by separating two distinct problems, relevancy and reasoning.

**At ingest time**, the shared reader retrieves the target page and extracts readable text. The backend splits that text into chunks and sends them to OpenAI's embedding model. The model returns a vector (an array of numbers representing the semantic meaning of each chunk). All vectors are stored in memory alongside their source text.

**At query time**, the user's question is embedded the same way, producing a query vector. The backend runs cosine similarity between the query vector and every stored chunk vector and selects the top matching chunks. Only those chunks are sent to GPT as context.

GPT receives a focused, pre-filtered context window instead of the entire page. This reduces the amount of source text sent per question and helps keep the context manageable. Retrieval can still miss relevant facts, and generated answers still need verification.

Cosine similarity compares embeddings representing meaning rather than requiring identical words. A question about "pricing" can match a chunk that says "cost per month" even if the word "pricing" never appears in that chunk.

The vector store lives in process memory by design. It is fast and requires no external infrastructure for an MVP. The trade-off is that content must be re-ingested after a container restart. Production hardening would persist embeddings to a dedicated vector database such as Pinecone or pgvector.

---

## Known Issues Found & Fixed

These issues were reproduced during testing and are documented here:

- **Source ID collision.** URLs sharing a long common prefix (e.g. two Wikipedia pages under `/wiki/`) were silently assigned identical internal source IDs, because the ID was a truncated base64 encoding of the URL that only captured the first 9 bytes. Two genuinely different ingested pages were merging into one source in the vector store without any error. Fixed by hashing the full URL (SHA-256) instead of truncating a prefix.
- **Empty-chunk ingestion crash.** The chunking function could emit a whitespace-only chunk when a sentence ended right at the chunk-size boundary and was immediately followed by a long run of text with no period in it (common in citation/reference blocks). That empty string was rejected outright by OpenAI's embeddings API, crashing ingestion for the affected page. Fixed by guarding the chunk-flush condition against whitespace-only buffers and filtering any empty chunks that slip through regardless.
- **False safety pass after a moderation failure.** The backend previously returned an unchecked answer after a failed moderation call, and the UI could show a green pass. Enabled checks now withhold the answer when unavailable; green passes require a completed check. Deliberately disabled checks are labeled unchecked.
- **Citations never checked in answer text.** The eval harness previously checked only retrieved source IDs. It now requires citations in the answer, rejects IDs absent from the returned sources, and requires an expected cited source. Multi-document cases require both source IDs.
- **Safety popup behind the active tab.** The card's hover transform created a separate stacking context. The card is now raised while its explanation is open, preventing the Ask a Question tab from painting over the popup.

---

## Continuous Integration & Deployment

- **CI** (`.github/workflows/ci.yml`): on pushes to `main` and pull requests targeting `main`, syntax-checks the JavaScript files, type-checks the TypeScript files under `strict: true`, and runs the 11-case eval harness against a live server after loading Wikipedia and the five fixed documents. Live steps are skipped when `OPENAI_API_KEY` is unavailable, including forked PRs. CI selects an available temporary port, passes its URL to health checks and evals, then stops the test server. Normal application ports remain fixed at 3001.
- **CD** (`.github/workflows/deploy.yml`): on push to `main` or a manual dispatch, its own `verify-build` job checks backend syntax/types, builds the backend Docker image and builds the frontend on GitHub's runner. If that job passes, deployment syncs source to the VPS, rebuilds/restarts the backend container, builds the frontend in a throwaway container, publishes static files to Apache and checks `/api/health` through the public domain. **The separate CI/live-eval workflow is not a deployment dependency**; deployment does not currently wait for its result. The health check verifies process/routing availability, not OpenAI credentials or answer quality.

The move from Bluehost to Linode, and every pipeline failure it surfaced, is documented in `MIGRATION_BLUEHOST_TO_LINODE.md`.

**Test data stays out of deployment.** The Wikipedia page and fixed evaluation documents are loaded only into the temporary backend started by the separate CI eval job (or an explicitly run local eval setup). `deploy.yml` does not ingest Wikipedia or any other test documents into production. The backend starts with an empty in-memory document store; users load the content they want to query.

---

## Testing

With the backend and frontend dependencies installed, run these from the repository root:

```powershell
node --test tests/*.test.cjs
node ai/codex_openai/validate.cjs --changed
```

For detailed command-line results followed by a prominent summary banner, run
`dev_scripts\run_tests.bat`, or use
`node --test --test-reporter=./tests/summary-reporter.cjs tests/*.test.cjs`.
The banner shows passed, failed, cancelled, skipped and TODO totals, with bold
color in supported terminals. Font size is controlled by the terminal itself.
The launcher works from any working directory and preserves Node's exit code.

The application regression tests use mocks and do not make paid OpenAI calls. Repository validation checks syntax, types, the frontend production build, workflows and guardrails as selected by changed files; it does not run live evals or browser interaction checks. The browser regression fixtures in `tests/` cover highlighting, safety explanations and relevance dialogs separately.

The former multi-source batch scenario is now [tests/multi-source.test.cjs](tests/multi-source.test.cjs), included in the regular Node test suite. It exercises clearing an isolated test store, ingesting two coffee documents, retrieving both sources, completing the mocked moderation check and rendering the green passed-check message. It needs no running backend or credentials and makes no paid API calls. Run it alone with `node --test tests/multi-source.test.cjs`.

The **11 live eval cases** are a separate answer-quality suite. See [backend eval instructions](backend/README.md#running-the-evals) for starting the server, loading the fixed documents and Wikipedia, and running `node evals.js`. Live evals use the configured OpenAI account and incur API usage. Historical local results do not establish a passing hosted Actions run or a successful production smoke test.

---

## Local Development Tooling

### Running With or Without Docker

Docker is optional for the application. With a compatible Node installation, dependencies installed and the environment configured, run `npm start` from `backend/` and `npm run dev` from `frontend/`. The frontend can also be built directly with `npm run build` and served as static files.

Docker support remains in `backend/Dockerfile` and the developer scripts. The current automated deployment uses it to run the backend and build the frontend on the VPS, so that workflow requires Docker as written. A production deployment using Node directly would need corresponding deployment and process-startup changes. The original Bluehost host problems explain the Docker choice; they are not an application requirement or a claim about Linode's ability to run Node.

### Environment Templates

The repository includes [backend/.env.template](backend/.env.template) and [frontend/.env.template](frontend/.env.template). They preserve the required setting names, placeholders and safe local defaults so a fresh checkout can be configured without copying credentials into Git.

On a fresh checkout, copy the templates from the repository root. Keep any existing real environment files instead of overwriting them:

```powershell
Copy-Item backend/.env.template backend/.env
Copy-Item frontend/.env.template frontend/.env.local
```

Replace the backend's `OPENAI_API_KEY` placeholder with your own key. `PORT=3001` and `VITE_API_BASE=http://localhost:3001` match the local defaults. Start the backend from `backend/` and the frontend from `frontend/`. Templates are not loaded automatically; real `.env` variants remain ignored. These files document configuration; they do not back up secret values or preserve undocumented local customizations.

For production, the frontend build must receive an explicitly empty `VITE_API_BASE=` so `/api` uses the same origin. Keep secrets in backend/server or CI configuration; every `VITE_*` value is public browser configuration. Restart the local servers after editing their environment files, and rebuild the frontend for production changes.

### Windows Developer Scripts

Two folders exist locally that are never uploaded to the VPS and aren't part of the deployed application: `dev_scripts/` (batch scripts automating local dev, build, Docker, and git/TypeScript diagnostic workflows) and `dev_reports/` (the output of those scripts, e.g. `ts_check_report-SAFE_TO_DELETE.txt`, `staged-diffs-SAFE_TO_DELETE.txt`). The scripts are tracked in Git for portability; generated `dev_reports/` output is ignored by the root `.gitignore`. Neither folder is part of the VPS deployment uploads.

---

## Secrets & Git Hygiene

The backend reads `OPENAI_API_KEY` from its process environment or a local `.env` loaded from the backend working directory. Real environment files, private-key formats and any local `secrets/` folder are excluded by the root `.gitignore`. Placeholder-only `.env.template` files document the settings and may be committed. The application does not use a `secrets/openai_key.txt` reference file. Ignore rules do not remove files that were already tracked; check the staged changes before committing.

**Single root `.gitignore` by design.** Despite the project being split into `frontend/` and `backend/` folders, a single `.gitignore` at the repo root covers both, rather than maintaining a separate `.gitignore` in each. `backend/.gitignore` and `frontend/.gitignore` previously existed and were identical to each other and fully redundant against the root file (same `node_modules`, `.env`, `dist`, and log patterns, just duplicated). They were removed in favor of one consolidated file, since per-folder gitignores added no coverage the root file didn't already provide and only created a second place to keep in sync.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, Radix UI (Tabs, Dialog) |
| Backend | Node.js, Express |
| Embeddings | OpenAI text-embedding-3-small |
| Chat completion | OpenAI GPT-4o-mini |
| HTML extraction | Cheerio |
| HTTP client | Axios |
| API documentation | Swagger UI (OpenAPI 3.0) |
| CI/CD | GitHub Actions |
| Containerization | Docker |
| Web server | Apache with mod_proxy |
| Deployment | Linode VPS (Ubuntu) |

---

## Code Quality

`server.js` opens with an architectural overview, and comments throughout the project explain model choices, the in-memory store, past bugs and deployment tradeoffs. The README, backend/frontend guides and current file map provide additional context; comments and documentation are maintained alongside implementation changes.

TypeScript versions of the paired backend modules (`server.ts`, `evals.ts`, `highlight-safe.ts`, `swagger-spec.ts`) are maintained alongside the JavaScript originals and checked under `strict: true`. Production runs the JavaScript files. The shared `page-loader.cjs` module has a separate TypeScript declaration file. A single root `.gitignore` covers the backend, frontend and project tooling. Passing syntax/type/build checks does not establish live API or production behavior.

See `DEPLOYMENT_AND_ARCHITECTURE.md` for the full deployment guide including VPS environment constraints, Docker build process, Apache configuration, and security notes.

---

## What This Is Not

- Not a ChatGPT wrapper
- Not a tutorial project
- Not vibe-coded
- Not deployed on a clean server with everything pre-installed

This was built locally, then originally deployed on a VPS with a broken Node environment, missing system libraries, and no native build capability. Every constraint was diagnosed and solved with a real engineering decision.

---

## Project Files and Structure

This map lists the maintained files present in the current checkout, including new files awaiting commit. It omits dependencies (node_modules/), build output, Git internals, editor state, credentials/local environment files, generated dev_reports/, and ai/codex_openai/.local/ scratch files and reports. Refresh this section when maintained files are added, removed or renamed.

### File Tree

```text
insight-engine-rag/
├── .codex/
│   ├── config.toml
│   └── hooks.json
├── .githooks/
│   └── pre-commit
├── .github/
│   └── workflows/
│       ├── ci.yml
│       └── deploy.yml
├── ai/
│   └── codex_openai/
│       ├── AGENTS.md
│       ├── guardrails.test.cjs
│       ├── hook.cjs
│       ├── install.cjs
│       ├── lib.cjs
│       ├── policy.json
│       ├── README.md
│       ├── status.cjs
│       └── validate.cjs
├── backend/
│   ├── .env.template
│   ├── Dockerfile
│   ├── evals.js
│   ├── evals.ts
│   ├── highlight-safe.js
│   ├── highlight-safe.ts
│   ├── package-lock.json
│   ├── package.json
│   ├── page-loader.cjs
│   ├── page-loader.d.cts
│   ├── README.md
│   ├── server.js
│   ├── server.ts
│   ├── swagger-spec.js
│   ├── swagger-spec.ts
│   └── tsconfig.json
├── dev_scripts/
│   ├── act.bat
│   ├── build_back.bat
│   ├── build_front.bat
│   ├── clean_act.bat
│   ├── clear_actions_history.bat
│   ├── docker_status.bat
│   ├── git_staged_diff_report.bat
│   ├── git_status.bat
│   ├── git_unstaged_diff_report.bat
│   ├── run_back.bat
│   ├── run_backend_docker.bat
│   ├── run_front.bat
│   ├── run_tests.bat
│   ├── start_docker.bat
│   ├── test_ci_yml.bat
│   ├── test_deploy_yml.bat
│   ├── ts_check_report.bat
│   └── uninstall_act.bat
├── frontend/
│   ├── src/
│   │   ├── api/
│   │   │   ├── client.js
│   │   │   ├── page-cache.js
│   │   │   ├── page-content.js
│   │   │   ├── page-diagnostics.js
│   │   │   ├── page-errors.js
│   │   │   └── page-reader.js
│   │   ├── components/
│   │   │   ├── AboutCard.jsx
│   │   │   ├── AnswerCard.jsx
│   │   │   ├── AskQuestionTab.jsx
│   │   │   ├── ConfirmClearDialog.jsx
│   │   │   ├── DisclaimerDialog.jsx
│   │   │   ├── ErrorDialog.jsx
│   │   │   ├── HighlightedPreviewCard.jsx
│   │   │   ├── HighlighterTab.jsx
│   │   │   ├── HighlightPage.jsx
│   │   │   ├── HowItWorksDialog.jsx
│   │   │   ├── InstructionSection.jsx
│   │   │   ├── InstructionStep.jsx
│   │   │   ├── PageErrorBoundary.jsx
│   │   │   ├── PageUrlCard.jsx
│   │   │   ├── RelevanceHelp.jsx
│   │   │   ├── RetrievalStatus.jsx
│   │   │   ├── RoutingErrorNotice.jsx
│   │   │   ├── SafetyCheckSetting.jsx
│   │   │   ├── SourcesCard.jsx
│   │   │   ├── SuccessDialog.jsx
│   │   │   ├── SystemCheckDialog.jsx
│   │   │   └── TechnicalInfoDialog.jsx
│   │   ├── App.css
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── .env.template
│   ├── eslint.config.js
│   ├── index.html
│   ├── package-lock.json
│   ├── package.json
│   ├── README.md
│   └── vite.config.js
├── shared/
│   └── highlight-client.txt
├── tests/
│   ├── fixtures/
│   │   ├── eval-cases.json
│   │   └── eval-docs.json
│   ├── evals.test.cjs
│   ├── frontend-retrieval.test.cjs
│   ├── frontend-test-support.cjs
│   ├── highlight-browser.cjs
│   ├── highlight.test.cjs
│   ├── load-eval-docs.cjs
│   ├── multi-source.test.cjs
│   ├── page-diagnostics.test.cjs
│   ├── page-loader.test.cjs
│   ├── page-messages.test.cjs
│   ├── page-routes.test.cjs
│   ├── relevance-browser.cjs
│   ├── relevance-browser.jsx
│   ├── safety-browser.cjs
│   ├── safety-browser.jsx
│   ├── safety.test.cjs
│   ├── server-harness.cjs
│   └── summary-reporter.cjs
├── .dockerignore
├── .gitattributes
├── .gitignore
├── AGENTS.md
├── architecture.png
├── DEPLOYMENT_AND_ARCHITECTURE.md
├── MIGRATION_BLUEHOST_TO_LINODE.md
├── RAG_VPS_DEPLOYMENT.md
├── README.md
└── TODO.md
```

### File Purposes

Backend .js files run in production; their .ts counterparts are maintained and checked separately. Browser fixtures are separate from the Node regression tests and the 11 live eval cases. The Windows batch files are existing developer utilities; this table describes them rather than running them.

| File | Purpose |
| --- | --- |
| [.dockerignore](.dockerignore) | Limits the backend's repository-root Docker context to backend/shared inputs and excludes local environment files and generated output. |
| [.codex/config.toml](.codex/config.toml) | Checkout-specific temporary-directory settings for Codex commands. |
| [.codex/hooks.json](.codex/hooks.json) | Discovery metadata registering project Codex lifecycle hooks. |
| [.githooks/pre-commit](.githooks/pre-commit) | Git pre-commit checks for workflows, credentials, backend pairs, builds and application tests. |
| [.github/workflows/ci.yml](.github/workflows/ci.yml) | Backend syntax/types and the 11-case live evaluation workflow. |
| [.github/workflows/deploy.yml](.github/workflows/deploy.yml) | Build verification and deployment of backend and frontend to the VPS. |
| [ai/codex_openai/AGENTS.md](ai/codex_openai/AGENTS.md) | Authoritative instructions for working in this repository. |
| [ai/codex_openai/guardrails.test.cjs](ai/codex_openai/guardrails.test.cjs) | Regression tests for Codex policies, validation and hook registration. |
| [ai/codex_openai/hook.cjs](ai/codex_openai/hook.cjs) | Dispatcher for project Codex lifecycle hooks. |
| [ai/codex_openai/install.cjs](ai/codex_openai/install.cjs) | Installer for project hook discovery metadata. |
| [ai/codex_openai/lib.cjs](ai/codex_openai/lib.cjs) | Shared policy checks, Git inspection, baselines and local-path handling. |
| [ai/codex_openai/policy.json](ai/codex_openai/policy.json) | Maintained backend pairs and recognizable command-policy rules. |
| [ai/codex_openai/README.md](ai/codex_openai/README.md) | Guardrail setup, validation commands and documented limitations. |
| [ai/codex_openai/status.cjs](ai/codex_openai/status.cjs) | Queries the installed app-server for hook discovery and trust status. |
| [ai/codex_openai/validate.cjs](ai/codex_openai/validate.cjs) | Repository validator for changed files, staged snapshots or the full project. |
| [backend/.env.template](backend/.env.template) | Placeholder backend API key, local port and notes on the optional eval target. |
| [backend/Dockerfile](backend/Dockerfile) | Container build and startup instructions for the JavaScript backend. |
| [backend/evals.js](backend/evals.js) | Runnable live-answer evaluator: refusals, citations, expected values and source requirements. |
| [backend/evals.ts](backend/evals.ts) | Maintained TypeScript counterpart of the live-answer evaluator. |
| [shared/highlight-client.txt](shared/highlight-client.txt) | Common browser script read as text by the backend and frontend to mark matches and scroll to them. |
| [backend/highlight-safe.js](backend/highlight-safe.js) | Injects the shared highlighter into HTML for the compatibility proxy. |
| [backend/highlight-safe.ts](backend/highlight-safe.ts) | Maintained TypeScript counterpart of the highlighter injector. |
| [backend/package-lock.json](backend/package-lock.json) | Locked backend dependency versions. |
| [backend/package.json](backend/package.json) | Backend dependencies, start commands and Git-hook preparation script. |
| [backend/page-loader.cjs](backend/page-loader.cjs) | Server page retrieval, URL validation, extraction, snapshots and diagnostics. |
| [backend/page-loader.d.cts](backend/page-loader.d.cts) | TypeScript declarations for the CommonJS page loader. |
| [backend/README.md](backend/README.md) | Backend endpoints, behavior, evaluation setup and development notes. |
| [backend/server.js](backend/server.js) | Production Express entry point: ingestion, retrieval, answers, moderation and API routes. |
| [backend/server.ts](backend/server.ts) | Maintained TypeScript counterpart of the Express server. |
| [backend/swagger-spec.js](backend/swagger-spec.js) | Runtime OpenAPI specification served through Swagger UI. |
| [backend/swagger-spec.ts](backend/swagger-spec.ts) | Maintained TypeScript counterpart of the API specification. |
| [backend/tsconfig.json](backend/tsconfig.json) | Strict TypeScript compiler configuration for the backend. |
| [dev_scripts/act.bat](dev_scripts/act.bat) | Starts or checks Docker, then forwards arguments to the installed act executable. |
| [dev_scripts/build_back.bat](dev_scripts/build_back.bat) | Builds and runs the backend with Docker. |
| [dev_scripts/build_front.bat](dev_scripts/build_front.bat) | Installs frontend dependencies and creates the production bundle. |
| [dev_scripts/clean_act.bat](dev_scripts/clean_act.bat) | Removes act caches/configuration, stopped containers and dangling Docker images. |
| [dev_scripts/clear_actions_history.bat](dev_scripts/clear_actions_history.bat) | Deletes this repository's GitHub Actions run history after confirmation. |
| [dev_scripts/docker_status.bat](dev_scripts/docker_status.bat) | Writes a Docker status report and opens it in Notepad. |
| [dev_scripts/git_staged_diff_report.bat](dev_scripts/git_staged_diff_report.bat) | Writes staged changes to a review report. |
| [dev_scripts/git_status.bat](dev_scripts/git_status.bat) | Writes local and remote Git status information to a report. |
| [dev_scripts/git_unstaged_diff_report.bat](dev_scripts/git_unstaged_diff_report.bat) | Writes unstaged working-tree changes to a review report. |
| [dev_scripts/run_back.bat](dev_scripts/run_back.bat) | Checks local backend configuration, clears port 3001, installs dependencies and starts Node. |
| [dev_scripts/run_backend_docker.bat](dev_scripts/run_backend_docker.bat) | Checks Docker and builds/runs the backend container locally. |
| [dev_scripts/run_front.bat](dev_scripts/run_front.bat) | Checks local frontend configuration, installs dependencies and starts Vite. |
| [dev_scripts/run_tests.bat](dev_scripts/run_tests.bat) | Runs Node tests from any working directory with a prominent summary and preserved exit status. |
| [dev_scripts/start_docker.bat](dev_scripts/start_docker.bat) | Starts Docker Desktop if necessary and waits for the engine. |
| [dev_scripts/test_ci_yml.bat](dev_scripts/test_ci_yml.bat) | Runs the live eval-harness CI job locally through act using backend configuration. |
| [dev_scripts/test_deploy_yml.bat](dev_scripts/test_deploy_yml.bat) | Runs only deployment build verification through act; does not run the deploy job. |
| [dev_scripts/ts_check_report.bat](dev_scripts/ts_check_report.bat) | Produces a backend TypeScript verification report. |
| [dev_scripts/uninstall_act.bat](dev_scripts/uninstall_act.bat) | Removes the local act installation, cache and configuration after confirmation. |
| [frontend/src/api/client.js](frontend/src/api/client.js) | All frontend HTTP requests, retrieval fallbacks, ingestion, diagnostics and highlighted-view URLs. |
| [frontend/src/api/page-cache.js](frontend/src/api/page-cache.js) | Bounded page snapshots in memory and IndexedDB for reuse across views. |
| [frontend/src/api/page-content.js](frontend/src/api/page-content.js) | HTML parsing, bounded response reading, highlight preparation and source IDs; no HTTP requests. |
| [frontend/src/api/page-diagnostics.js](frontend/src/api/page-diagnostics.js) | Retrieval-attempt evidence, safe diagnostic fields and technical-info text. |
| [frontend/src/api/page-errors.js](frontend/src/api/page-errors.js) | Shared retrieval error codes and user-facing explanations. |
| [frontend/src/api/page-reader.js](frontend/src/api/page-reader.js) | Coordinates server/browser attempts, snapshot reuse and loading progress. |
| [frontend/src/components/AboutCard.jsx](frontend/src/components/AboutCard.jsx) | Brief app introduction and button for the detailed walkthrough. |
| [frontend/src/components/AnswerCard.jsx](frontend/src/components/AnswerCard.jsx) | Answer display, withholding notices and safety/source-diversity labels. |
| [frontend/src/components/AskQuestionTab.jsx](frontend/src/components/AskQuestionTab.jsx) | Question form, safety setting, answer, sources and preview layout. |
| [frontend/src/components/ConfirmClearDialog.jsx](frontend/src/components/ConfirmClearDialog.jsx) | Confirmation dialog before clearing the loaded document store. |
| [frontend/src/components/DisclaimerDialog.jsx](frontend/src/components/DisclaimerDialog.jsx) | Showcase scope and limitations of reading blocked or restricted websites. |
| [frontend/src/components/ErrorDialog.jsx](frontend/src/components/ErrorDialog.jsx) | Failure dialog with a nested technical-info option when evidence is available. |
| [frontend/src/components/HighlightedPreviewCard.jsx](frontend/src/components/HighlightedPreviewCard.jsx) | Shared iframe target for inline source previews. |
| [frontend/src/components/HighlighterTab.jsx](frontend/src/components/HighlighterTab.jsx) | Phrase-highlighting controls and inline preview for a page URL. |
| [frontend/src/components/HighlightPage.jsx](frontend/src/components/HighlightPage.jsx) | Loads and displays a highlighted snapshot in a sandboxed iframe. |
| [frontend/src/components/HowItWorksDialog.jsx](frontend/src/components/HowItWorksDialog.jsx) | Detailed walkthrough of loading, highlighting, asking and interpreting warnings. |
| [frontend/src/components/InstructionSection.jsx](frontend/src/components/InstructionSection.jsx) | Groups related steps in the walkthrough. |
| [frontend/src/components/InstructionStep.jsx](frontend/src/components/InstructionStep.jsx) | Renders one numbered walkthrough step. |
| [frontend/src/components/PageErrorBoundary.jsx](frontend/src/components/PageErrorBoundary.jsx) | Catches rendering failures and shows a recoverable error view. |
| [frontend/src/components/PageUrlCard.jsx](frontend/src/components/PageUrlCard.jsx) | Shared page URL field, Load Page controls and retrieval results. |
| [frontend/src/components/RelevanceHelp.jsx](frontend/src/components/RelevanceHelp.jsx) | Question-mark dialog explaining a section's relevance score and its limits. |
| [frontend/src/components/RetrievalStatus.jsx](frontend/src/components/RetrievalStatus.jsx) | Accessible live status text for page-loading progress. |
| [frontend/src/components/RoutingErrorNotice.jsx](frontend/src/components/RoutingErrorNotice.jsx) | Explains a missing frontend API-base configuration. |
| [frontend/src/components/SafetyCheckSetting.jsx](frontend/src/components/SafetyCheckSetting.jsx) | Default-on moderation checkbox and its adaptive explanation popup. |
| [frontend/src/components/SourcesCard.jsx](frontend/src/components/SourcesCard.jsx) | Ranked source sections, relevance help and original/highlighted-page links. |
| [frontend/src/components/SuccessDialog.jsx](frontend/src/components/SuccessDialog.jsx) | Confirmation of successful operations such as clearing the store. |
| [frontend/src/components/SystemCheckDialog.jsx](frontend/src/components/SystemCheckDialog.jsx) | Displays backend health-check results. |
| [frontend/src/components/TechnicalInfoDialog.jsx](frontend/src/components/TechnicalInfoDialog.jsx) | Retrieval attempts, available raw response text and copy controls. |
| [frontend/src/App.css](frontend/src/App.css) | Shared app styles, responsive layout and popup/dialog stacking rules. |
| [frontend/src/App.jsx](frontend/src/App.jsx) | Coordinates main-app state and selects the main or highlighted-page view. |
| [frontend/src/main.jsx](frontend/src/main.jsx) | Mounts the React application with StrictMode. |
| [frontend/.env.template](frontend/.env.template) | Public local API URL and instructions for an explicitly empty production value. |
| [frontend/eslint.config.js](frontend/eslint.config.js) | ESLint configuration; its required packages and npm script are currently absent. |
| [frontend/index.html](frontend/index.html) | HTML entry document mounting the React app. |
| [frontend/package-lock.json](frontend/package-lock.json) | Locked frontend dependency versions. |
| [frontend/package.json](frontend/package.json) | React/Radix/Vite dependencies and development/build commands. |
| [frontend/README.md](frontend/README.md) | Frontend architecture, state ownership and page-retrieval documentation. |
| [frontend/vite.config.js](frontend/vite.config.js) | Vite React setup, /mvps/rag/ base path and local API proxy. |
| [tests/fixtures/eval-cases.json](tests/fixtures/eval-cases.json) | Nine fixed-document cases supplementing Wikipedia and the original refusal case. |
| [tests/fixtures/eval-docs.json](tests/fixtures/eval-docs.json) | Five fixed documents with stable IDs and facts for live evaluations. |
| [tests/evals.test.cjs](tests/evals.test.cjs) | Offline regressions for citation validation, expected facts, refusals and fixture loading. |
| [tests/frontend-retrieval.test.cjs](tests/frontend-retrieval.test.cjs) | Offline checks of retrieval coordination, snapshots and frontend API behavior. |
| [tests/frontend-test-support.cjs](tests/frontend-test-support.cjs) | Shared bundled-client, DOM, response and page fixtures for frontend tests. |
| [tests/highlight-browser.cjs](tests/highlight-browser.cjs) | Builds browser regression fixtures for the shared text highlighter. |
| [tests/highlight.test.cjs](tests/highlight.test.cjs) | Automated regressions for highlighting behavior and HTML injection. |
| [tests/load-eval-docs.cjs](tests/load-eval-docs.cjs) | Posts the fixed documents to /api/ingest and validates the result. |
| [tests/multi-source.test.cjs](tests/multi-source.test.cjs) | Offline two-document ingestion/retrieval and completed safety-pass UI regression; replaces the batch smoke test. |
| [tests/page-diagnostics.test.cjs](tests/page-diagnostics.test.cjs) | Checks retrieval evidence, diagnostic formatting and safe error details. |
| [tests/page-loader.test.cjs](tests/page-loader.test.cjs) | Checks server page reading, URL validation, parsing and failure handling. |
| [tests/page-messages.test.cjs](tests/page-messages.test.cjs) | Checks consistent user-facing retrieval failure explanations. |
| [tests/page-routes.test.cjs](tests/page-routes.test.cjs) | Exercises page-retrieval and compatibility routes through a mocked server. |
| [tests/relevance-browser.cjs](tests/relevance-browser.cjs) | Bundles the real relevance components into desktop and phone browser fixtures. |
| [tests/relevance-browser.jsx](tests/relevance-browser.jsx) | Browser checks for relevance explanations, per-section values, stacking and dismissal. |
| [tests/safety-browser.cjs](tests/safety-browser.cjs) | Bundles the real safety components into desktop and phone browser fixtures. |
| [tests/safety-browser.jsx](tests/safety-browser.jsx) | Browser checks for safety controls, labels, popup placement and tab overlap. |
| [tests/safety.test.cjs](tests/safety.test.cjs) | Offline regressions for moderation outages, explicit skipping and answer labels. |
| [tests/server-harness.cjs](tests/server-harness.cjs) | Mocked Express/OpenAI harness used to exercise server behavior without model calls. |
| [tests/summary-reporter.cjs](tests/summary-reporter.cjs) | Preserves Node's detailed results and appends a bold, colored totals banner when supported. |
| [.gitattributes](.gitattributes) | Line-ending rules scoped to the Codex support directory. |
| [.gitignore](.gitignore) | Shared exclusions for dependencies, credentials, builds, logs and local reports. |
| [AGENTS.md](AGENTS.md) | Root pointer to the project instructions in ai/codex_openai/. |
| [architecture.png](architecture.png) | Current hosting and UI-flow diagram, including compatibility endpoints. |
| [DEPLOYMENT_AND_ARCHITECTURE.md](DEPLOYMENT_AND_ARCHITECTURE.md) | Detailed hosting architecture, configuration and deployment reference. |
| [MIGRATION_BLUEHOST_TO_LINODE.md](MIGRATION_BLUEHOST_TO_LINODE.md) | Migration history, diagnosed failures and historical verification results. |
| [RAG_VPS_DEPLOYMENT.md](RAG_VPS_DEPLOYMENT.md) | VPS setup and deployment instructions. |
| [README.md](README.md) | Project overview, features, architecture, testing and this file map. |
| [TODO.md](TODO.md) | Future work, including key-rotation automation and API routing changes. |

---

## Author

Lee Linkoff
https://leelinkoff.com
lee@leelinkoff.com

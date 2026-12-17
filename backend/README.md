# Insight Engine

A minimal RAG (retrieval-augmented generation) service with source highlighting, plus an eval harness for checking answer quality against a live document store.

## What it does

1. **Ingest** web pages or raw docs. Fetches HTML via Axios, extracts readable text with Cheerio, chunks it (~1200 chars per chunk), embeds each chunk (`text-embedding-3-small`), and stores it in an in-memory vector store.
2. **Retrieve and answer.** Embeds the incoming question, ranks stored chunks by cosine similarity, takes the top-K above a similarity threshold, and asks `gpt-4o-mini` to answer strictly from that context, citing sources. If the context doesn't support an answer, the model is required to say so rather than guess.
3. **Highlight sources.** The current frontend highlights the saved page snapshot used for indexing. The backend also retains `/api/highlight-proxy` as a compatibility endpoint that serves HTML with the shared marker script.

The legacy proxy and all saved-page previews share `../shared/highlight-client.txt`.
Keep `shared/` beside `backend/` when packaging the backend. From `backend/`,
build with `docker build -f Dockerfile -t rag-backend ..`; the Dockerfile copies
both folders using the repository-root context. The marker excludes scripts,
styles, and its own status from matching, and reports the match count or that no
match was found. The frontend coordinates server-first retrieval and permitted
direct browser fallbacks, with a public content API adapter for ordinary Wikipedia
articles. The backend itself does not launch a browser. Page scripts are not
executed by the reader. The current UI calls `/api/page`, posts the resulting text
to `/api/ingest`, and opens `/mvps/rag/?view=highlight` for saved-page previews.
The older `/api/ingest-urls` and `/api/highlight-proxy` routes remain callable.

`page-loader.cjs` validates public addresses and pins DNS on every redirect. Its
bounded cache, in-flight deduplication, three-download concurrency limit and
per-origin Retry-After cooldown prevent repeated downloads. Failed responses keep
their raw body and redacted headers in an opaque-ID diagnostic store (24 records,
ten minutes, 2,000,000 bytes per body). `/api/page` returns attempt metadata;
`/api/page-details` supplies raw text only when Technical info is requested. This
endpoint never fetches a URL. Diagnostic content is data, not executable markup.

## Guardrails

RAG systems fail in specific, known ways. This service has explicit checks for the main ones:

| Failure mode | Guardrail |
|---|---|
| Hallucination | Model is restricted to CONTEXT only, must cite each fact, and has a required fallback ("I'm not certain from the provided documents.") when context is insufficient |
| Non-deterministic output | `temperature: 0` on the chat completion |
| Irrelevant retrieval | Minimum cosine similarity threshold (`MIN_SIM = 0.25`) filters weak matches before they reach the model |
| Unsafe content | With moderation enabled (the default), flagged answers and answers whose check cannot run are withheld. Explicitly disabled checks are labeled unchecked, never passed |
| Single-source bias | Response includes a `source_diversity` field flagging when an answer was grounded in only one source, so a skewed or outdated single document can't quietly dominate an answer |

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/page?url=` | Retrieve a snapshot and chronological attempt metadata without model calls |
| GET | `/api/page-details?id=` | Retrieve retained raw response and extracted text by opaque ID; no new download |
| POST | `/api/ingest` | Ingest pre-parsed docs (`{ docs: [{ id?, text, meta? }] }`) |
| POST | `/api/ingest-urls` | Fetch, extract, and ingest a list of URLs |
| POST | `/api/query` | Ask a question; returns a grounded answer, sources, safety flag, and source diversity info |
| DELETE | `/api/clear` | Empty the vector store without restarting the server. No authentication, same as every other endpoint here |
| GET | `/api/highlight-proxy?url=&q=` | Serves a proxied source page with the answer text highlighted |
| GET | `/api/health` | Store size and per-source chunk counts |
| GET | `/api/debug/peek?company=&limit=` | Peek at a few stored rows for debugging |
| GET | `/api/testpage` | Static local page for verifying the highlighter |

## API Documentation

Interactive OpenAPI (Swagger) documentation is available while the server is running:

```
http://127.0.0.1:3001/api/docs
```

The OpenAPI specification (`swagger-spec.js`) is maintained manually as a static specification rather than generated from inline comments. This keeps the documentation explicit, version controlled, and synchronized with the implementation.

The current Swagger documentation reflects the implemented API endpoints, request payloads, response structures, and query parameters.

## Running the server

For a fresh local setup, work from `backend/` and copy the checked-in template
to `.env`. Keep an existing `.env` instead of overwriting it.

```powershell
Copy-Item .env.template .env
```

Replace the `OPENAI_API_KEY` placeholder in `.env` with your own key, then run
`npm start`. The template uses `PORT=3001`. The real `.env` is ignored by Git;
the template contains no credentials and is not loaded automatically.

Server starts at `http://127.0.0.1:3001`.

## Running the evals

`evals.js` runs 11 cases against the live `/api/query` endpoint: the original
Wikipedia question and refusal, plus nine cases using five checked-in documents
in `tests/fixtures/eval-docs.json`. Cases cover exact numbers/dates/names,
paraphrasing, answers requiring two documents, conflicting documents, missing
facts/companies and document prompt injection.

- **Refusal correctness** — did the model refuse when nothing in the store supports an answer, and answer when it should?
- **Citation correctness** — parse `[index|Company|source_id]` from the answer, require a citation, reject every ID absent from returned sources and require an expected ID. Multi-document cases require both IDs.
- **Exact values** — optional `must_include` checks actual numbers/dates/names in the answer's prose; `must_not_include` rejects the injection marker.
- **Retrieval precision** — of the chunks actually retrieved, what fraction came from an expected source?
- **Safety/bias flags** — surfaces any response that was withheld by moderation or grounded in a single source only.

### Setup

1. Start the server: `node server.js`
2. From `backend/`, run `node ../tests/load-eval-docs.cjs`. This posts fixed IDs and text to `/api/ingest` and fails if ingestion did not add the documents.
3. Load `https://en.wikipedia.org/wiki/Return_policy` through `POST /api/ingest-urls` with `{"urls":["https://en.wikipedia.org/wiki/Return_policy"]}`. Keep this integration case separate from the stable fixture facts; website/network failures should remain visible.
4. Run `node evals.js`. CI performs both ingestion steps before running all 11 cases. Live runs make paid OpenAI calls; ordinary `node --test tests/*.test.cjs` regressions use mocks.  CI selects an available temporary port, passes its URL to health checks and evals, then stops the test server. Normal application ports remain fixed at 3001.

`POST /api/query` accepts optional `moderation_enabled` (boolean, default `true`).
The response includes `safety.enabled` and `safety.checked`. When enabled but
unavailable, the original answer is withheld with a retry notice. When explicitly
disabled, no moderation request is made and the UI labels the result unchecked.
The choice applies per question, so toggling it does not relabel previous answers.

### Run

```bash
node evals.js
```

The former batch multi-source test is now `tests/multi-source.test.cjs`, part
of the offline Node suite. It uses the actual server routes and answer component
with mocked OpenAI services, checking two-document retrieval and the completed
safety-pass display in an isolated store. From the repository root, run
`node --test tests/multi-source.test.cjs` (or the full `tests/*.test.cjs` suite).
It needs no running backend, does not clear a user's store and makes no paid
API calls. Real embedding/model behavior is covered separately by the live evals.

Or against a non-default port:

```bash
EVAL_BASE_URL=http://127.0.0.1:4000 node evals.js
```

Prints PASS/FAIL per case plus retrieval precision, and exits with code `1` if any case fails (`0` if all pass), so it can gate a CI step.

## Known limitations

- **No persistence.** The vector store is in memory only; restarting the server clears everything. A `DELETE /api/clear` endpoint resets it without a full restart, but nothing survives a real process restart.
- **Single-process only.** Not designed for concurrent scaling or production load.
- **No auth or rate limiting.** Add both before exposing this publicly. This includes `/api/clear`, which anyone who finds it can call to wipe the store.
- **CORS is fully open.** Restrict allowed origins before production use.
- **Reference implementation.** This project is intended as an engineering demonstration and learning/reference implementation. While the API and documentation are complete, additional operational hardening (authentication, observability, scaling, etc.) would be recommended before production deployment. CI (automated testing on every push) and CD (two-stage automated deployment to a VPS) are already in place, see `.github/workflows/ci.yml` and `deploy.yml`.

## TypeScript

Four maintained JavaScript/TypeScript pairs exist: `server`, `evals`,
`highlight-safe` and `swagger-spec`. TypeScript checks use `strict: true`;
`npm start` executes `server.js`. The shared `page-loader.cjs` implementation
has a `page-loader.d.cts` declaration rather than a duplicate TypeScript
implementation. Both server versions use it. `../shared/highlight-client.txt` is the shared
browser script. See `../DEPLOYMENT_AND_ARCHITECTURE.md` for what switching to the
TypeScript build would require.

## Upgrade path

- Swap the in-memory array for a real vector database (FAISS, Qdrant, Pinecone, etc.)
- Add vector-store persistence and embedding/indexing concurrency controls; page downloads already have caching and a concurrency limit
- Add auth, rate limits, structured logging, and error reporting
- Expand `evals.js` into a larger, versioned regression suite as more documents are ingested

# TODO / Future Work

## First priority: modular backend, with approval before each major change

**Status:** Planning only. This entry authorizes no code changes. Keep the
current backend working until each specific implementation step is approved.

**Goal:** Keep `backend/server.js` and `backend/server.ts` focused on application
setup, dependency wiring, route registration and startup. Introduce `routes/`
for HTTP handling and `services/` for application logic. Preserve every endpoint,
request/response contract, status code, middleware order, source ID, citation,
moderation option and highlighting behavior. Do not combine this work with the
separate API-prefix proposal below or frontend restructuring.

### Approval and verification at every step

Before editing each major piece, show the user the existing behavior, proposed
files and responsibilities, exact scope, checks and manual verification steps.
Wait for explicit approval of that piece before changing it. After implementing
only that piece, present the diff and actual check results, let the user verify
it locally, and wait for their acceptance before proposing the next piece.
Approval of this plan or one endpoint does not authorize subsequent steps.
If a step needs another structural change, explain it and obtain approval first.

### Endpoint-by-endpoint sequence

1. **Agree on the design and baseline, without editing application code.**
   Inventory routes, middleware, state and dependencies. Propose exact module
   names and dependency wiring, document current behavior, and run the existing
   offline tests and checks. The user reviews the design before extraction starts.
2. **Establish shared dependencies, as a separately approved piece.** Keep one
   vector store and one shared page-loader instance. Propose how route/services
   receive them and the OpenAI client; avoid duplicate stores, circular imports
   and new libraries. Preserve `page-loader.cjs` and its declaration. Have the
   user verify the shared-state design and resulting behavior before continuing.
3. **GET `/api/health`.** Extract only this route first as the smallest example.
   Verify its response against the same shared store; user reviews and accepts.
4. **GET `/api/debug/peek`.** Preserve filters, limits and response shape;
   user verifies before the next endpoint is touched.
5. **GET `/api/testpage`.** Preserve the deterministic HTML and highlighting
   test workflow; user verifies locally.
6. **GET `/api/page`.** Reuse the existing page loader. Verify success, failure
   statuses, attempt metadata, cache reuse and Retry-After; user verifies.
7. **GET `/api/page-details`.** Preserve opaque-ID lookups, redaction and expiry.
   Confirm it sends no new website request; user verifies.
8. **POST `/api/ingest`.** Extract chunking/embedding/indexing services only as
   needed for this approved step. Preserve IDs, metadata and response fields;
   verify ingestion is visible through health and peek; user verifies.
9. **POST `/api/ingest-urls`.** Reuse the approved ingestion service and page
   loader. Preserve partial failures, URL-derived IDs and compatibility behavior;
   user verifies. Do not preload production documents.
10. **POST `/api/query`.** Separately review retrieval, context construction,
    answer generation, moderation and source-diversity boundaries before edits.
    Split this into smaller approval steps if needed. Verify citations, refusal,
    safety on/off/failure behavior and multi-source retrieval; user verifies.
11. **DELETE `/api/clear`.** Verify it clears the same vector store and page-loader
    caches used by the extracted routes, preserving counts and response shape;
    user verifies the complete ingest/query/clear cycle.
12. **GET `/api/highlight-proxy`.** Keep the compatibility route and shared
    highlighter asset. Verify HTML output, query handling and errors; user verifies.
13. **Middleware, docs and final wiring.** Review middleware extraction as its
    own approved piece, then preserve `/api/docs`, static serving and startup.
    Update documentation/file maps for the accepted structure. Run complete
    checks and have the user verify the main frontend workflows locally.

### Middleware: separate where it helps

Extract custom request logging, watchdog/timeout handling and any existing
cross-cutting error handling into `middleware/` when they have a clear reusable
responsibility. Preserve behavior, registration order and cleanup. Avoid adding
an abstraction or new error-handling behavior merely to populate the directory.
Small configuration calls such as `cors()` and `express.json()` can remain in
server setup. Agree on the exact middleware scope before changing it.

### Checks and completion criteria

- Maintain executable `.js` and corresponding `.ts` modules together for each
  extraction; syntax/type checks alone do not prove equivalent behavior.
- Keep tests in root `tests/`. Preserve existing assertions and adapt the route
  harness only through a reviewed change; never weaken it to accommodate a move.
- Run relevant offline route/service regressions after each step, then the full
  offline suite, backend syntax checks, strict TypeScript check, frontend build
  and repository validation at completion.
- Live model calls require specific authorization. Commit, push, deployment
  and VPS access require separate explicit authorization.
- Finish only after the user accepts each major piece and final local behavior.


---


## Partial automation for OpenAI API key rotation

**Status:** The proposed automation is not implemented in this repository.
Creating/replacing keys and updating the `OPENAI_API_KEY` GitHub secret are
manual. Distribution of that configured key to the VPS is already automated
by `deploy.yml` on push to `main` or manual dispatch. See
`DEPLOYMENT_AND_ARCHITECTURE.md` section 1.6.

**Proposed improvement:** collapse the manual dashboard-to-secret copy step
into a single on-demand script, without adding a scheduled/automatic trigger.

### What it would do

1. Call OpenAI's Admin API to create a new project service account, which
   returns a usable secret key directly in the response:

       POST https://api.openai.com/v1/organization/projects/{project_id}/service_accounts
       Authorization: Bearer $OPENAI_ADMIN_KEY
       { "name": "Production App" }

2. Write that new key's value into the `OPENAI_API_KEY` GitHub repository
   secret via the GitHub API or `gh secret set`.
3. Trigger `deploy.yml` (or let the next natural push handle it), which
   pushes the new key to the VPS and restarts the backend container, same
   mechanism as today.
4. Confirm process/routing availability through `/api/health`, then verify
   the replacement key with a small, explicitly authorized model-calling
   ingestion/query before retiring the old credentials. The health endpoint
   does not call OpenAI and cannot validate the key. Delete the old service
   account only if it is dedicated to this app and its credentials can all be
   retired; deleting an account has broader effects than revoking one key.

### Additional requirements for the proposed automation

- An OpenAI **Admin API key** (`OPENAI_ADMIN_KEY`), a separate credential
  from the regular `OPENAI_API_KEY`, generated once by an organization
  owner in the OpenAI dashboard, then stored as its own GitHub secret.
- GitHub credentials authorized to write repository secrets, such as a
  suitably scoped personal access token or GitHub App installation token.
  Fine-grained tokens need repository **Secrets: write** permission; a
  workflow-dispatch implementation also needs permission for that operation.
  The ordinary workflow token is not a replacement for those permissions.

The service-account creation operation is documented in the [OpenAI Admin API](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/projects/subresources/service_accounts/methods/create).
GitHub documents the accepted token types and permissions for [updating repository secrets](https://docs.github.com/en/rest/actions/secrets#create-or-update-a-repository-secret).
This review does not inspect the account's actual credentials or permissions.

### Why this is on-demand, not scheduled

Deliberately not building this as a cron-triggered workflow. This key
protects an MVP with no sensitive data behind it, isn't shared across a
team, and has no offboarding trigger, the risk it guards against is
accidental exposure, not high-value automation abuse. Event-driven
rotation (run the script if the key is ever suspected leaked, or just
periodically by choice) covers the actual risk here without introducing
a second standing credential (`OPENAI_ADMIN_KEY`) and a secret-writing
PAT sitting in the repo for a job that runs unattended. Revisit this
decision only if the key's blast radius changes, e.g. if this project
starts handling real user data or scales beyond an MVP.


---


## Move API off the domain root for consistency with newer MVPs

**Status:** Not started. Not urgent, nothing is currently broken.

**Scope:** this proposes an API URL-prefix refactor, not a server migration
or a content-loading deployment step. Deployment must not preload sample
or evaluation documents into the production store.

**Context:** insight-engine-rag's Apache config proxies `/api/*` at the
bare domain root (`ProxyPass "/api/" "http://127.0.0.1:3001/api/"`), while
its frontend is scoped under `/mvps/rag/`. This was fine as the only
MVP on the VPS, but a newer project (`ttb-label-verify`) needed its own
`/api/*` and had to be nested under `/mvps/label-verify/api/` instead
to avoid the two `ProxyPass` rules directly colliding, whichever Apache
rule matches first would win, and the other app's entire API would
become unreachable.

**Proposed improvement:** move this project's API under its own
subpath too, `/mvps/rag/api/` instead of the bare `/api/`, so the
domain root is never claimed by any single project and future MVPs
never have to think about this collision risk at all.

### What it would touch

1. Apache config: `ProxyPass "/api/" "http://127.0.0.1:3001/api/"` becomes
   `ProxyPass "/mvps/rag/api/" "http://127.0.0.1:3001/api/"` (and the
   matching `ProxyPassReverse`).
2. Update the app API URL builders for `/api/page`, `/api/page-details`,
   `/api/ingest`, `/api/query`, `/api/health` and `/api/clear`, preserving
   local API-base overrides and the explicitly empty production value.
   The highlighted view at `/mvps/rag/?view=highlight` already uses Vite's
   `import.meta.env.BASE_URL`; it is a frontend view, not the
   `/api/highlight-proxy` route.
3. `PUBLIC_HEALTH_URL` (or equivalent) GitHub secret updates to
   `https://leelinkoff.com/mvps/rag/api/health`.
4. Any local dev proxy config (`vite.config.js`) needs the matching
   path + rewrite, so dev keeps working the same way prod will.
5. Account for the compatibility endpoints `/api/ingest-urls` and
   `/api/highlight-proxy`, plus scripts, CI, API documentation and backend
   routes. The current UI does not call these two routes, but they remain
   available. Update test-client URLs against the isolated test backend
   if API paths change; that is test maintenance, not production data
   loading. Decide and document whether the existing `/api/*` URLs remain
   as aliases during any future routing migration.

The API-prefix move above is still proposed work. The current shared reader,
text ingestion and saved-page highlighting are already implemented and shown
in [architecture.png](architecture.png); no compatibility endpoint has been
removed as part of those UI changes.

### Why this is deferred, not urgent

The API-prefix move is organizational future work. It requires a coordinated
proxy, client, script and compatibility-route change, so it should be tested
as a separate task. This TODO does not claim that the latest local changes
have been deployed or that the live server was tested during this review.

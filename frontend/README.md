# Insight Engine Frontend Architecture

This document explains the engineering decisions behind the Insight Engine frontend. Rather than documenting React itself, it describes why the application is structured the way it is, how data flows through the system, and the tradeoffs made during implementation.

The frontend was intentionally designed to remain simple while still following architectural principles appropriate for a production-quality application. Each component has a clearly defined responsibility, shared application state has a single owner, and the user interface is separated from application orchestration to make future enhancements straightforward.

---

## Local Environment

For a fresh local setup, copy `.env.template` to `.env.local` inside `frontend/`,
then run `npm run dev` after installing dependencies. Keep any existing
`.env.local` instead of overwriting it. The template points `VITE_API_BASE` at
`http://localhost:3001`; real environment files stay ignored by Git.
For production builds behind Apache, provide an explicitly empty
`VITE_API_BASE=`. All `VITE_*` settings are public browser configuration, so
keep OpenAI credentials in the backend. Restart Vite after environment changes.

---

# 1. Design Goals

- Single ownership of application state
- Predictable one-way data flow
- Components with one clearly defined responsibility
- Separation of presentation from orchestration
- Separation of networking from UI (dedicated API layer)
- Accessibility by default
- Minimal coupling between components
- Straightforward extensibility

---

# 2. Directory Structure

```text
frontend/src/
├── api/
│   ├── client.js          (all application HTTP requests)
│   ├── page-cache.js      (bounded page/evidence storage)
│   ├── page-content.js    (HTML parsing, highlights and source IDs)
│   ├── page-diagnostics.js (evidence storage, redaction and formatting)
│   ├── page-errors.js     (failure codes and messages)
│   └── page-reader.js     (retrieval coordination; injected readers)
├── components/
│   ├── AboutCard.jsx
│   ├── AnswerCard.jsx
│   ├── AskQuestionTab.jsx
│   ├── ConfirmClearDialog.jsx
│   ├── DisclaimerDialog.jsx
│   ├── ErrorDialog.jsx
│   ├── HighlightedPreviewCard.jsx
│   ├── HighlightPage.jsx
│   ├── HighlighterTab.jsx
│   ├── HowItWorksDialog.jsx
│   ├── InstructionSection.jsx
│   ├── InstructionStep.jsx
│   ├── PageErrorBoundary.jsx
│   ├── PageUrlCard.jsx
│   ├── RelevanceHelp.jsx
│   ├── RetrievalStatus.jsx
│   ├── RoutingErrorNotice.jsx
│   ├── SafetyCheckSetting.jsx
│   ├── SourcesCard.jsx
│   ├── SuccessDialog.jsx
│   ├── SystemCheckDialog.jsx
│   └── TechnicalInfoDialog.jsx
├── App.jsx
├── App.css
└── main.jsx
```

`api/` is a dedicated networking layer, separate from `components/`, since backend communication is not a UI concern. `components/` holds every presentation component. `App.jsx` and `main.jsx` stay at the `src/` root as entry points.

---

# 3. High-Level Architecture

```text
Browser
    │
    ▼
 App.jsx ──── api/client.js (all application HTTP requests)
    │
 ├───────────────┐
 │               │
 ▼               ▼
AboutCard    PageUrlCard
    │
    ▼
   Tabs
 ├───────────────┐
 │               │
 ▼               ▼
Highlighter   Ask Question
                  │
      ┌───────────┼────────────┐
      ▼           ▼            ▼
 AnswerCard  SourcesCard  HighlightedPreviewCard

Dialogs
 ├─ DisclaimerDialog
 ├─ TechnicalInfoDialog
 ├─ SystemCheckDialog
 ├─ ErrorDialog
 ├─ ConfirmClearDialog
 ├─ SuccessDialog
 └─ HowItWorksDialog
      ├─ InstructionSection
      └─ InstructionStep
```

`App.jsx` owns the application's shared state and calls into `api/client.js` for all backend communication. Components own local display state where needed, such as open dialogs and preview progress. `PageErrorBoundary` catches rendering failures; `?view=highlight` selects the standalone `HighlightPage` instead of the main tabs.

---

# 4. State Management Philosophy

The application intentionally keeps shared state inside `App.jsx` rather than introducing Redux, Zustand, MobX, or global Context.

Current workflow:

```text
Enter URL
↓
Load Document
↓
Ask Question
↓
Display Answer
↓
Display Sources
↓
Highlight Evidence
```

This provides one source of truth, predictable rendering, easier debugging, and avoids unnecessary architectural complexity.

---

# 5. Component Responsibilities

## App.jsx
- Owns shared application state
- Calls into `api/client.js` for backend communication
- Manages loading and error state
- Passes data to presentation components

## api/client.js
- Owns every application HTTP request: page retrieval, built-in test page, optional browser/API fallback, diagnostic details, ingestion, query, health and clear
- Keeps request URLs, timeouts, retries and response handling in one place
- Builds the saved-page highlight view URL (the helper retains its legacy name `buildHighlightProxyUrl`)
- Uses separate helpers for parsing, cache storage, retrieval coordination and diagnostic formatting; those helpers send no HTTP requests
- Exposes `API_BASE_ERROR` for routing misconfiguration
- Has no knowledge of UI state or rendering

## AboutCard
Introduces the application and links to detailed documentation.

## PageUrlCard
Collects the target URL and initiates ingestion.

## HighlighterTab
Displays highlighted source material.

## HighlightPage
Loads the same saved page snapshot used for indexing and renders the shared
highlighter in an isolated iframe. The same view supports previews and new tabs.
Original page scripts and event handlers are removed before rendering.

## AskQuestionTab
Coordinates the question-answering experience.

## AnswerCard
Renders answers together with safety and source-diversity information.

## SourcesCard
Displays retrieved source sections independently of the answer. The list can include sections the answer did not cite.
Each relevance percentage has a question-mark button that opens `RelevanceHelp`.
The dialog explains semantic matching, why it ranks source sections, and the
section's cosine-similarity-to-percentage calculation. It distinguishes relevance
from accuracy or answer completeness. A body portal and dedicated overlay layers
keep the explanation above transformed cards and tabs; Escape, Close, or clicking
outside dismisses it and restores focus to its trigger.

## HighlightedPreviewCard
Displays highlighted evidence from the shared saved-page view.

## SystemCheckDialog
Displays the backend health result requested by the System Check button. It does not validate the OpenAI key or run automatically before every action.

## ErrorDialog
Shows a warning-icon modal whenever a backend call fails (ingest, query, health, or clear), rather than surfacing failures only as an easy-to-miss inline status line.

## ConfirmClearDialog
Gates the destructive Clear Store action behind an explicit confirm/cancel step, replacing the native browser `confirm()` dialog so the app stays visually consistent instead of exposing the raw origin/port.

## SuccessDialog
Shows a success-icon modal for actions like Clear Store, where a small inline status line could easily go unnoticed.

## HowItWorksDialog
Provides a detailed walkthrough.

## InstructionSection / InstructionStep
Reusable instructional components.

---

# 6. Backend Communication

All backend communication is isolated to `api/client.js`. `App.jsx` calls the
backend operations, `HighlightPage` calls the browser preview loader, and
`SourcesCard` uses the passage-selection helper.

- GET `/api/page?url=...`
- GET `/api/page-details?id=...` (only when Technical info is opened)
- GET `/api/testpage` (built-in same-origin highlighting test page)
- POST `/api/ingest`
- POST `/api/query`
- GET `/api/health`
- DELETE `/api/clear`

Loading a page for indexing tries the server first, then a direct browser read
where the website permits it. Ordinary Wikipedia articles also have a public
HTML API adapter. Highlighting first reuses a saved snapshot, then uses the same
retrieval flow if none is available. Invalid URLs and terminal failures such as
HTTP 404 stop without unnecessary fallback requests. The built-in same-origin
`/api/testpage` is read directly.
No installation or copying is required. The reader does not execute website
JavaScript and cannot guarantee access to sites requiring sign-in or human checks.
Failures use the same plain-English messages in Load Page and the preview.
Embeddings and queries remain on the backend; full-URL SHA-256 source IDs and
citation contracts are unchanged. Legacy URL ingestion and proxy endpoints remain.

Page retrieval, indexing and server diagnostic details use `VITE_API_BASE`.
Health, query and clear requests use relative `/api` URLs, which Vite proxies
locally and Apache proxies in production. These calls therefore still require
the same-origin `/api` route even when a separate API base is configured.

All highlight links use `?view=highlight&source=...&q=...` and the same bounded
page snapshot. The marker in `shared/highlight-client.txt` reports match counts
or no matches. Source result buttons highlight the retrieved snippet rather than
the separate Highlighter field; a truncated final word is omitted.

Technical info is available after success or failure. It lists attempts in order,
including unsuccessful reads before a later success. Raw diagnostic bodies load
only when the popup opens and are displayed as escaped text with Copy all.
Server evidence is bounded to 24 responses, 2,000,000 bytes each, for ten minutes;
browser evidence uses the same bounds in a separate local cache. Set-Cookie values
are hidden. The main page keeps errors after dismissal and includes an amber
Important Disclaimer button above Page URL.

---

# 7. User Interaction Lifecycle

```text
User enters URL
↓
Document ingested
↓
Content chunked
↓
Embeddings generated
↓
Question submitted
↓
Relevant context retrieved
↓
Grounded answer generated
↓
Content safety check (default on; user can turn it off)
↓
Sources displayed
↓
Evidence highlighted
```

---

When the enabled safety check cannot run, the answer is withheld and a warning
explains why. A flagged answer is also withheld. Turning the check off explicitly
labels the answer as unchecked. The green message requires a completed, passing
check and more than one source document. `SafetyCheckSetting` explains the setting
in its question-mark popup.

# 8. Error Handling

The frontend explicitly handles:

- Backend unavailable
- Invalid routing configuration
- Invalid URLs
- Ingestion failures
- Query failures
- Loading states
- Failed health checks

Page retrieval failures carry a failure code and ordered attempts, with the same
plain-English explanation for loading and highlighting. Technical info opens the
retained response details on demand. Failed retrieval never starts indexing.
The legacy error formatter still recognizes Cheerio errors for compatibility;
the current UI retrieves pages through `/api/page` and submits text to `/api/ingest`.
A website HTTP 429 means that website limited the read; it is separate from an
OpenAI quota or rate-limit error during indexing or answering.

---

# 9. Accessibility

Radix UI provides accessible dialogs and tabs, including keyboard navigation, focus management, and screen-reader-friendly behavior.

---

# 10. Extensibility

The architecture supports future additions including:

- Authentication
- Persistent vector databases
- Conversation history
- Streaming responses
- Additional document sources
- User workspaces

---

# 11. Architectural Tradeoffs

- Centralized state keeps behavior predictable.
- Props make dependencies explicit.
- Radix UI provides mature accessibility primitives.
- Presentation remains separate from orchestration.
- A dedicated `api/` folder keeps networking swappable and testable independent of UI code.

---

# 12. Evolution

The project evolved from a large `App.jsx` into focused components with clear responsibilities, and from a flat `src/` directory into a structure with dedicated `api/` and `components/` folders, improving maintainability, extensibility, and readability.

---

# 13. Conclusion

The frontend emphasizes clear ownership, predictable state management, separation of concerns, accessibility, and extensibility. Although built as an MVP, its architecture follows engineering practices intended to support future growth without major restructuring.


## Local checks

Run the backend separately on port 3001, then run `npm run dev` from `frontend/`
for Vite on port 5173. Vite serves the app under `/mvps/rag/` and proxies `/api`
to the local backend. `npm run build` creates the production bundle in `dist/`;
it does not start either server. An unset `VITE_API_BASE` is a configuration error,
whereas an explicitly empty value selects same-origin production requests.

The frontend loads the browser marker as raw text from
`../shared/highlight-client.txt`; it does not import backend source files.
Keep `shared/` beside `frontend/` for local builds. Deployment mounts `frontend/`
at `/app` and `shared/` read-only at `/shared` inside the build container.

From the repository root, run `node --test tests/*.test.cjs` for the offline
application tests, or `dev_scripts\run_tests.bat` for the prominent summary.
Retrieval tests mock HTTP responses; they do not guarantee live access to websites.
There is no frontend `test` or `lint` npm script.

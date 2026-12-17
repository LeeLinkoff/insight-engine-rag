# RAG MVP VPS Deployment and Architecture

This project was built and tested locally first. The original Bluehost VPS had system library issues and an unusable native Node installation, which led to Docker-based builds and backend hosting. The app has since migrated to Linode and retains that deployment approach.

**Docker is optional for the application, but required by the current deployment workflow.** On a compatible Node installation, the backend can run with `npm start` from `backend/`, and the frontend can run with `npm run dev` or build with `npm run build` from `frontend/`, after installing dependencies and configuring the environment. The workflow in `.github/workflows/deploy.yml` explicitly uses Docker for the backend runtime and the VPS frontend build. Running production directly with Node would require adapting deployment and process startup; it is not a switch in the existing workflow.

**Note:** the process below was originally fully manual. It's now automated by `.github/workflows/deploy.yml` (see the project README's "Continuous Integration & Deployment" section), which runs these same steps via SSH on every push to `main`, after first verifying the frontend builds cleanly on GitHub's own runner. This document remains accurate as a reference for what the pipeline actually does under the hood, and as a manual fallback if the pipeline itself needs debugging.

---

# PART 1: DEPLOYMENT

---

## 1.1 Connecting to the VPS

The deployment shell commands in Part 1 are Bash commands for an SSH session on the VPS, except where local connection setup or GitHub settings are explicitly discussed. They are reference instructions, not commands executed by reading this document.

### PuTTY (Windows)
- Host: 172.239.135.228
- User: lee
- Port: 22

The recorded migration configuration disables root SSH login and gives `lee` sudo and Docker-group access. These host/user paths and server settings are documented deployment assumptions, not a fresh inspection of the live VPS; verify them when provisioning or changing servers.

### Verify you are in the right place

    whoami

Should return: lee

---

## 1.2 Uploading Files to the VPS

Use SFTP (FileZilla or WinSCP) to upload source files before running any build commands.

| Local path | VPS destination |
|---|---|
| `frontend/` | `$PROJECT/frontend/` |
| `backend/` | `$PROJECT/backend/` |
| `shared/` | `$PROJECT/shared/` |
| `.dockerignore` | `$PROJECT/.dockerignore` |

Do not upload local `node_modules/`, `dist/`, or real environment files. Dependencies/builds are produced on the VPS; automated deployment writes the backend `.env` from GitHub Secrets and the frontend production API setting before building. Manual fallback deployments must supply the equivalent configuration. Placeholder `.env.template` files may be uploaded with source.

**Also never uploaded:** `dev_scripts/` and `dev_reports/`. Both are local-only developer tooling (batch scripts for local dev/build/Docker/git workflows, and their output reports), not part of the deployed application.

---

## 1.3 Pre-Flight: Session Setup

Run this once at the start of every SSH session before doing anything else.

### Set your project root

Replace the path with wherever you uploaded the repo on the VPS:

    export PROJECT=/opt/rag

Use `export` so child processes can also read `PROJECT` from their environment. A plain `PROJECT=/opt/rag` assignment still works for paths expanded by the current Bash shell; it is not automatically exported to children. `set PROJECT=/opt/rag` is not Bash assignment syntax.

All commands in this document use `$PROJECT` so nothing else needs to change.

---

## 1.4 Frontend Deployment

### Step 1: Build the frontend

    cd $PROJECT/frontend
    docker run --rm -it \
      -v "$PROJECT/frontend:/app" \
      -v "$PROJECT/shared:/shared:ro" \
      -w /app node:20-alpine sh

Inside the container:

    npm install
    VITE_API_BASE= npm run build
    exit

The explicitly empty API value matches the current production setup and takes precedence over loaded environment files for this build. If an existing production configuration already provides that value, the build can use it; this command makes the requirement explicit without overwriting environment files.

This writes the production build to `$PROJECT/frontend/dist/` on the VPS filesystem via the mounted volume. The container is discarded after exit. The `dist/` folder stays on disk.

### Step 2: Deploy to Apache

    mkdir -p /var/www/leelinkoff.com/public/mvps/rag
    rsync -a --delete $PROJECT/frontend/dist/ /var/www/leelinkoff.com/public/mvps/rag/

Apache serves the UI immediately. No Apache restart required. The proxy configuration is already in place and static file serving is always live.

### Step 3: Verify frontend

Open in a browser:

    https://leelinkoff.com/mvps/rag/

The UI should load. If it appears blank or broken, check that `vite.config.js` has the correct base path (see Section 1.7).

---

## 1.5 Backend Deployment

### Step 1: Build and start the backend container

    cd $PROJECT/backend
    docker rm -f rag-backend
    docker build -f Dockerfile -t rag-backend ..
    docker run -d \
      --name rag-backend \
      --restart unless-stopped \
      -p 127.0.0.1:3001:3001 \
      --env-file .env \
      rag-backend

### Step 2: Verify backend is running directly

    curl http://127.0.0.1:3001/api/health

A fresh, empty-store server returns JSON like:

    {"ok":true,"chunks":0,"sources":{}}

`chunks:0` is expected on a fresh start. Content is loaded at runtime when the user clicks Load Page in the UI.

`ok:true` verifies that the process is responding; `/api/health` does not call OpenAI and cannot validate the API key or model access.

### Step 3: Verify backend through Apache end-to-end

    curl https://leelinkoff.com/api/health

Expect `ok:true` and the current store counts. If the direct check succeeds but the public check fails, investigate Apache/TLS/proxy routing. These checks establish availability, not answer quality or API-key validity.

---

## 1.6 Rotating the OpenAI API Key

**Key distribution is automated; creating/replacing the key is still manual.** Create the replacement key and update the `OPENAI_API_KEY` GitHub Actions repository secret (Settings → Secrets and variables → Actions). The next push to `main` or manual `workflow_dispatch` writes that configured key into `/opt/rag/backend/.env` and restarts the container. The workflow does not create or revoke OpenAI keys. Local development configuration is separate and must be updated separately if it should use the replacement key.

**Do not edit `/opt/rag/backend/.env` directly on the VPS.** That step in the pipeline overwrites the file on every deploy, so a manual edit only lasts until the next push, and creates a false sense that the key was rotated when it will silently revert.

The steps below are the manual fallback only, for debugging the pipeline itself or if GitHub Actions is unavailable.

### Step 1: Edit the .env file

    nano /opt/rag/backend/.env

Update the `OPENAI_API_KEY` line. Save and exit (`Ctrl+O`, `Enter`, `Ctrl+X`).

### Step 2: Restart the container with the new key

    docker rm -f rag-backend
    docker run -d \
      --name rag-backend \
      --restart unless-stopped \
      -p 127.0.0.1:3001:3001 \
      --env-file /opt/rag/backend/.env \
      rag-backend

### Step 3: Verify

    curl http://127.0.0.1:3001/api/health

Expect `ok:true`; an empty store after restart reports `chunks:0`. This confirms availability only. Before retiring the old key, perform an explicitly authorized small ingestion/query using the replacement key to verify the required OpenAI services. That check incurs API usage; the health endpoint alone does not prove that the key is valid.

**Reminder:** this manual change will be overwritten on the next automated deploy. If you rotate the key this way, also update the `OPENAI_API_KEY` GitHub secret to match, or the next push will revert it.

---

## 1.7 IMPORTANT: Vite Base Path

When the frontend is not served from the root of the domain, the following must be set in `vite.config.js`:

    base: '/mvps/rag/'

Without this, all asset paths will be wrong and the app will appear blank or broken.

---

# PART 2: ARCHITECTURE

---

## 2.1 Original Bluehost Constraints and Current Deployment Choice

The original Bluehost VPS had:

* A broken and extremely old Node environment
* Missing shared libraries such as `libbrotlidec.so.1`
* No ability to run modern Node or build JS projects natively

Docker provided a working, isolated Node environment on that host. These are historical reasons for the deployment choice, not a restriction in the app or proof that the current Linode host cannot run Node.

The current workflow retains Docker for repeatable backend hosting and frontend builds. The same application can also run directly on a compatible Node installation; a production setup that chooses that route must supply its own process startup and adapt the Docker-specific workflow steps.

---

## 2.2 Frontend Architecture

The frontend is a React/Vite app. The current VPS deployment builds it inside Docker, so that build does not require Node installed on the VPS host. It can also be built directly with Node/npm on a compatible machine.

In the current workflow, a throwaway Docker container provides the build environment. The frontend source directory is mounted at `/app` and `shared/` is mounted read-only at `/shared`, supplying the common browser highlighting script without importing backend source files. When `npm run build` writes the `dist/` output, it writes directly to the VPS filesystem through the frontend mount. The container exits and is discarded, but the `dist/` folder remains on disk.

This means:

* The container provides the Node runtime and build tools
* The VPS filesystem provides persistent storage
* This frontend build uses Node inside the container rather than relying on a host Node installation

### Frontend directory structure on VPS

    $PROJECT/frontend/
      src/
        App.jsx                    <- Shared state and main/highlight view selection
        App.css
        main.jsx
        api/                       <- Requests, page readers, snapshots and diagnostics
        components/                <- Forms, answers, source previews and dialogs
          HighlightPage.jsx        <- Sandboxed saved-page highlighting
          SafetyCheckSetting.jsx   <- Default-on moderation control and explanation
          RelevanceHelp.jsx        <- Per-section score explanation
      dist/             <- Vite build output (generated by Docker build step)
      package.json
      vite.config.js

The frontend uses Radix UI primitives (`@radix-ui/react-tabs`, `@radix-ui/react-dialog`) for the tabbed interface and dialogs, pulled in as normal npm dependencies, so no changes to the build process are required, `npm install && npm run build` picks them up the same as any other dependency.

See the [complete file tree in README.md](README.md#project-files-and-structure) for all current components and tests.

### Apache serves static files from

    /var/www/leelinkoff.com/public/mvps/rag/

---

## 2.3 Backend Architecture

The backend is a Node.js/Express server. The current deployment runs it inside Docker, independently of the host Node installation. The same `server.js` entry point can run directly with `npm start` on a compatible Node installation with its dependencies and environment configured.

### Dockerfile

    FROM node:20-alpine
    WORKDIR /app/backend
    COPY backend/package.json backend/package-lock.json ./
    RUN npm install --omit=dev
    COPY backend/ ./
    COPY shared/highlight-client.txt /app/shared/highlight-client.txt
    EXPOSE 3001
    CMD ["node", "server.js"]

`--omit=dev` excludes devDependencies from the production image, keeping it lean.

### .env

**Location on VPS: `/opt/rag/backend/.env`**

    OPENAI_API_KEY=...
    PORT=3001

Note: Never commit `.env`. It must be in `.gitignore`. The deploy pipeline writes it automatically on every deploy from the `OPENAI_API_KEY` GitHub secret (see 1.6).

**Note on safety/moderation:** the additional content check is enabled by default and uses OpenAI's moderation endpoint under the same backend `OPENAI_API_KEY`. Users can deliberately skip it for a question, which labels the answer unchecked. When enabled, flagged answers or unavailable checks withhold the generated answer. No extra credentials or deployment steps are required.

### How Docker image and container relate

- `$PROJECT/backend` contains the source files and Dockerfile. This is the blueprint.
- `docker build` reads the blueprint and creates a named image stored internally by Docker under `/var/lib/docker/`.
- `docker run` starts a live container from that image. The container is an isolated running process.
- The source files in `$PROJECT/backend` are not mounted into the running container. They are copied in at build time. To pick up code changes, you must rebuild the image and restart the container.

---

## 2.4 Apache Reverse Proxy

Apache fronts the domain and forwards all `/api/*` requests to the backend container. This was a one-time setup and does not need to be repeated on each deploy.

Two reasons this architecture was chosen:

* No CORS problems: the frontend and API appear to the browser as the same origin, eliminating cross-origin request blocks.
* The workflow publishes container port 3001 on host loopback (`127.0.0.1:3001`), so this Docker port mapping does not expose it on public interfaces. Apache provides the intended public API entry point.

### Config file location

    /etc/apache2/sites-available/leelinkoff.com-le-ssl.conf

The proxy lines go inside the `<VirtualHost *:443>` block, right after `</Directory>`. This is the HTTPS vhost Certbot created. Service name is `apache2` (Ubuntu).

### Config contents

    ProxyPreserveHost On
    ProxyPass        "/api/" "http://127.0.0.1:3001/api/"
    ProxyPassReverse "/api/" "http://127.0.0.1:3001/api/"

The `/api/` path is preserved because the backend serves its routes under `/api/` (for example `/api/health`). Requires `mod_proxy` and `mod_proxy_http` (`sudo a2enmod proxy proxy_http`).

### To apply config changes (only needed if the proxy config itself changes)

    sudo apache2ctl configtest
    sudo systemctl reload apache2

---

## 2.5 API Routing Rule

In production, the frontend uses an explicitly empty `VITE_API_BASE=` so app API requests go to Apache on the same origin. Apache forwards `/api/*` to the backend container at `127.0.0.1:3001`. These are the routes used by the current UI:

    GET    /api/page?url=...       Read page HTML and text without model calls
    GET    /api/page-details?id=...  Read retained diagnostic details
    POST   /api/ingest             Index the retrieved text
    POST   /api/query              Generate an answer from matching sections
    GET    /api/health             Check backend health
    DELETE /api/clear              Clear the document store

The reader tries the server first, then permitted direct browser reads; ordinary Wikipedia articles also have a public HTML API fallback. Those fallback requests go from the browser to the external website, outside Apache's `/api` proxy. Cross-origin restrictions or website blocks may prevent access.

Highlighted previews use `/mvps/rag/?view=highlight` and a saved snapshot with the marker script inside a sandboxed iframe. They retrieve the page again through the shared reader if the snapshot is unavailable.

**Compatibility endpoints are still implemented:** `POST /api/ingest-urls` and `GET /api/highlight-proxy`. The current UI no longer calls them, but CI still uses `/api/ingest-urls` to ingest Wikipedia for the live eval suite. They have not been removed or disabled.

This gives:

* Same-origin app API requests in production; direct external browser reads still require the website to permit them
* No port exposure
* Identical frontend behavior locally (via Vite proxy) and on VPS (via Apache proxy)
* Clean separation between static file serving and API handling

---

## 2.6 Final Architecture Diagram

See the [current architecture image](architecture.png) for the UI flow, retrieval fallbacks, optional moderation and compatibility endpoints. The deployment topology is:

    Browser
      |
      v
    Apache (HTTPS) -- leelinkoff.com
      |
      |-- /api/*           --->  Docker container (127.0.0.1:3001, internal only)
      |
      |-- /mvps/rag/*      --->  /var/www/leelinkoff.com/public/mvps/rag (static files)

### Backend
* Dockerized -- isolated from host OS
* Restart-safe -- `--restart unless-stopped` brings it back after VPS reboots
* Independent of host Node installation

### Frontend
* Built inside Docker using a throwaway container
* Deployed as static files served directly by Apache
* Zero runtime Node dependency on the VPS host

---

## 2.7 Security Notes

* `OPENAI_API_KEY` must stay in `.env` and never be committed to the repository. Always verify `.env` is in `.gitignore` before any `git push`.
* Git ignore rules do not control Docker's build context. The backend build now uses the repository root to include `backend/` and `shared/`; the root `.dockerignore` excludes unrelated folders, dependencies, build output and local environment files. The deployment supplies the backend environment at runtime through `--env-file`.
* No request rate limit is currently implemented on the model-calling `/api/ingest`, `/api/ingest-urls` or `/api/query` routes. The page reader's concurrency limits and website cooldowns do not limit model usage. For a public MVP, anyone who finds those routes can incur OpenAI API costs; production hardening should address that separately.
* The recorded Linode setup uses `lee`, disables root SSH login and grants Docker-group access, which is effectively root-equivalent on the host. The workflow takes its SSH user from `VPS_USER`; this local review does not inspect that secret or recheck the server's current user/group/SSH configuration.
* The Docker command publishes port 3001 on host `127.0.0.1`, rather than all host interfaces. Apache and other local host processes can reach that port. This describes the checked-in mapping, not an independent network audit of the VPS.

---

## 2.8 TypeScript Source (Not Currently Deployed)

Type-checked TypeScript versions of the backend exist alongside the JavaScript originals (`server.ts`, `evals.ts`, `highlight-safe.ts`, `swagger-spec.ts`), and compile cleanly under `strict: true`. **Production still deploys the plain JavaScript files** (`server.js` via the Dockerfile's `CMD ["node", "server.js"]`); the TypeScript versions are not currently built or run on the VPS.

Switching production to compiled TypeScript is future work, not a two-line Dockerfile change:

* Install the compiler/type dependencies for a build stage and run the TypeScript compiler.
* Change the runtime entry point to the generated `dist/server.js`.
* Package non-compiled runtime files at the paths the generated modules expect. In particular, `dist/server.js` still imports `./page-loader.cjs`, and `dist/highlight-safe.js` would read `../shared/highlight-client.txt` relative to `dist/`; compiling alone does not create those runtime paths. The current source layout has `shared/` beside `backend/`, so a compiled deployment must deliberately arrange the asset path.
* Review `public/` assets and the eval fixture paths if the compiled evaluator is also used. Its current relative fixture import would need to resolve from the compiled location.
* Build and exercise the resulting image before adopting it. Passing `tsc --noEmit` does not prove that runtime packaging is complete.

Until that switch is made, the TypeScript files are a development-time type-checking and documentation aid only, not part of the deployed runtime.

---

## 2.9 What This Demonstrates

This was not toy deployment. It required:

* Recognizing broken system-level dependencies
* Using Docker as an isolation boundary for both build and runtime
* Designing a clean reverse-proxy interface
* Keeping frontend and backend routing consistent across local and VPS environments
* Separating build-time Node from runtime hosting
* Hardening restart behavior with `--restart unless-stopped`
* Fixing real-world Apache configuration issues
* Recovering from document-root corruption
* Eliminating double-API path issues caused by incorrect base path configuration

This is production-grade deployment thinking, not tutorial-level DevOps.


---


## 2.10 Continuous Integration & Deployment Architecture

The project now uses GitHub Actions to automate validation and deployment while
keeping backend runtime execution on the VPS and the React UI in the browser.

`ci.yml` and `deploy.yml` are independent workflows. Deployment depends on its
own `verify-build` job (backend syntax/types, Docker build and frontend build),
not on the separate live eval job. A failing or skipped live eval does not
currently prevent `deploy.yml` from proceeding after its own verification passes.

```text
Developer
     │
 git push main
     │
     ▼
GitHub Repository
     │
     ▼
GitHub Actions
     │
     ├── CI validation
     ├── Frontend build verification
     └── SSH deployment
            │
            ▼
          VPS
     Sync source (rsync)
     Write backend .env from secrets
     Rebuild backend image
     Restart backend container
     Build frontend (Docker)
     Deploy static files
            │
            ▼
          Apache
            │
            ▼
          End Users
```

This architecture provides repeatable deployments, prevents broken frontend
builds from reaching production, keeps deployment logic under version control,
and eliminates manual deployment steps while preserving the same Docker- and
Apache-based runtime architecture described throughout this document.


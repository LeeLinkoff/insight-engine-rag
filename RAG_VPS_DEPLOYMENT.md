# RAG Demo VPS Deployment Summary

This project was built and tested locally first. The original Bluehost VPS had system library issues and an unusable native Node installation. Docker provided a working Node environment for that deployment. The app has since migrated to Linode, where the deployment workflow retains Docker for the backend and frontend builds. This document describes that deployment approach, not an application requirement to use Docker.

**Note:** this process is now automated by `.github/workflows/deploy.yml`, which runs these same steps via SSH on every push to `main`. This doc remains accurate as a reference/fallback.

**Also note:** `dev_scripts/` and `dev_reports/` (local batch scripts and their output reports) are never uploaded to the VPS, local-only developer tooling, not part of the deployed application.

## 1. Original Bluehost Constraints and Current Deployment Choice

The original Bluehost VPS had:

* A broken / extremely old Node environment
* Missing shared libraries such as `libbrotlidec.so.1`
* No ability to run modern Node or build JS projects natively

**Deployment choice:** Docker isolated the app's Node runtime and build tools from those host problems. These historical constraints do not establish that the current Linode host cannot run Node directly.

**The app can run without Docker** on a compatible Node installation: use `npm start` from `backend/`, and `npm run dev` or `npm run build` from `frontend/`, after installing dependencies and configuring the environment. The current automated deployment still requires Docker because it explicitly builds/runs the backend container and builds the frontend in a throwaway container. A direct-Node production deployment would need corresponding startup and workflow changes.

## 2. Backend: Fully Containerized

The current deployment runs the backend inside Docker. The application entry point is ordinary Node.js (`server.js`), so Docker is one supported way to package and run it rather than an intrinsic application dependency.

### Dockerfile

```dockerfile
FROM node:20-alpine
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm install --omit=dev
COPY backend/ ./
COPY shared/highlight-client.txt /app/shared/highlight-client.txt
EXPOSE 3001
CMD ["node", "server.js"]
```

The build context is the repository root so Docker can include `backend/` and
the common `shared/highlight-client.txt` asset. The root `.dockerignore` limits
that context to these folders and excludes dependencies, build output and local
environment files. Upload `.dockerignore` and `shared/` along with the app source.

### Build

Run the backend build/run commands from `/opt/rag/backend`. Automated deployment supplies `.env` from GitHub Secrets; a manual fallback must configure it first, using the checked-in backend template as a guide.

```bash
docker build -f Dockerfile -t rag-backend ..
```

### Run

```bash
docker run -d \
  --name rag-backend \
  --restart unless-stopped \
  -p 127.0.0.1:3001:3001 \
  --env-file .env \
  rag-backend
```

### .env

```env
OPENAI_API_KEY=...
PORT=3001
```

The additional moderation check uses this same backend `OPENAI_API_KEY`. It is enabled by default: flagged answers and unavailable checks withhold the generated answer. Users can deliberately skip it for a question, which labels the result unchecked. No extra environment variables are required.

**Note:** key distribution is automated. Creating/replacing/revoking keys and updating the GitHub secret are still manual; the next deploy writes the configured `OPENAI_API_KEY` to the VPS. See `DEPLOYMENT_AND_ARCHITECTURE.md` section 1.6 for the mechanism and manual fallback. Local development settings are separate.

### Verification

```bash
curl http://127.0.0.1:3001/api/health
```

Must return JSON, not HTML.

## 3. Apache Reverse Proxy

Apache fronts the domain and forwards API requests to the backend container.

### Config file

```
/etc/apache2/sites-available/leelinkoff.com-le-ssl.conf
```

Inside the `<VirtualHost *:443>` block, right after `</Directory>`.

```apache
    ProxyPreserveHost On
    ProxyPass        "/api/" "http://127.0.0.1:3001/api/"
    ProxyPassReverse "/api/" "http://127.0.0.1:3001/api/"
```

The `/api/` path is preserved because the backend serves its routes under `/api/` (for example `/api/health`). Requires `mod_proxy` and `mod_proxy_http` (`sudo a2enmod proxy proxy_http`).

### Apply

```bash
sudo apache2ctl configtest
sudo systemctl reload apache2
```

### Verification

```bash
curl https://leelinkoff.com/api/health
```

Must return backend JSON.

## 4. Frontend Build in the Current Docker Workflow

The current workflow builds the frontend inside Docker, so the VPS host needs no Node install for that build. With a compatible local or server Node installation, `npm install` followed by `npm run build` in `frontend/` produces the same kind of static `dist/` output without Docker. Apache serves the resulting files; the browser does not need Docker or a Node runtime.

The frontend separates application state, API/retrieval modules and components, with Radix UI tabs/dialogs installed as npm dependencies. See the [current file tree](README.md#project-files-and-structure) for all components rather than treating an older component list as exhaustive.

From `/opt/rag/frontend`:

```bash
docker run --rm -it \
  -v /opt/rag/frontend:/app \
  -v /opt/rag/shared:/shared:ro \
  -w /app \
  node:20-alpine sh
```

Inside container:

```bash
npm install
VITE_API_BASE= npm run build
```

The empty production API value is supplied explicitly for this build. An existing production environment file can already supply it; the command above makes the requirement clear without overwriting that file.

This generates:

```
/opt/rag/frontend/dist
```

## 5. Deploy Frontend to Apache

Static files live under:

```
/var/www/leelinkoff.com/public/mvps/rag/
```

### Deploy

```bash
mkdir -p /var/www/leelinkoff.com/public/mvps/rag
rsync -a --delete /opt/rag/frontend/dist/ /var/www/leelinkoff.com/public/mvps/rag/
```

Apache now serves the UI.

## 6. Continuous Integration & Deployment

Deployment is now fully automated through GitHub Actions using the workflows in
`.github/workflows/ci.yml` and `.github/workflows/deploy.yml`.

The CI and deployment workflows run independently. `deploy.yml` waits for its
own `verify-build` job (backend syntax/types, backend Docker build and frontend
build), then connects to the VPS over SSH. It does not wait for `ci.yml`'s live
eval result. Its final health check confirms process/routing availability and
does not validate OpenAI credentials or answer quality.

Deployment pipeline:

```text
Developer
    │
git push main
    │
    ▼
GitHub Actions
    │
    ├── Checkout repository
    ├── Install dependencies
    ├── Verify frontend build
    ├── SSH to VPS
    ├── Sync source with rsync
    ├── Write backend .env from secrets
    ├── Rebuild backend Docker image
    ├── Replace running container
    ├── Build frontend in Docker
    ├── Deploy Vite dist/ to Apache
    └── Verify deployment

```

The GitHub Actions runners are used only for validation and deployment orchestration.
The backend runtime executes on the VPS; the React UI, saved snapshots and highlighted-page view execute in the user's browser.

## 7. API Routing Rule

In production, app API requests use the same-origin Apache proxy (`VITE_API_BASE=`), which forwards `/api/*` to the backend container:

```text
GET    /api/page?url=...        Retrieve page HTML and text
GET    /api/page-details?id=...  Read retained diagnostics
POST   /api/ingest             Index retrieved text
POST   /api/query              Ask a question
GET    /api/health             Check backend health
DELETE /api/clear              Clear the document store
```

The reader tries the server first and then permitted direct browser reads, including a public HTML API fallback for ordinary Wikipedia articles. Those external browser requests bypass Apache and remain subject to the website's access and cross-origin restrictions.

Highlighted previews now use `/mvps/rag/?view=highlight`, reusing a saved page snapshot inside a sandboxed iframe. If no snapshot is available, the shared reader attempts retrieval again.

**The compatibility endpoints remain available:** `POST /api/ingest-urls` and `GET /api/highlight-proxy`. The current UI does not use them. CI still calls `/api/ingest-urls` to load Wikipedia for its live evaluations; `/api/highlight-proxy` remains callable for HTML highlighting.

This gives:

* Same-origin app API requests; external browser fallback reads still need permission from the website
* No port exposure
* Clean environment separation
* Identical frontend behavior locally and on VPS

## 8. Final Architecture

See [architecture.png](architecture.png) for the current UI flow and compatibility endpoints. The hosting layout remains:

```
Browser
  |
  v
Apache (HTTPS)
  |
  |-- /api/*  ---> Docker container (127.0.0.1:3001)
  |
  |-- static frontend ---> /var/www/leelinkoff.com/public/mvps/rag
```

### Backend

* Dockerized
* Restart-safe
* Independent of host OS libraries

### Frontend

* Built in Docker
* Served as static files
* Zero runtime Node dependency

## 9. TypeScript Source (Not Currently Deployed)

TypeScript counterparts of the paired backend modules (`server.ts`, `evals.ts`, `highlight-safe.ts`, `swagger-spec.ts`) are checked under `strict: true`; production runs the JavaScript entry point shown above. A compiled TypeScript deployment would also need runtime-asset packaging and relative-path checks, including `page-loader.cjs` beside the generated server and the shared script at the path expected by `highlight-safe.js`. See `DEPLOYMENT_AND_ARCHITECTURE.md` section 2.8; that migration has not been implemented.

## 10. What This Demonstrates

This was not "toy deployment." It required:

* Recognizing broken system-level dependencies
* Using Docker as an isolation boundary
* Designing a clean reverse-proxy interface
* Keeping frontend and backend routing consistent
* Separating build-time Node from runtime hosting
* Hardening restart behavior with `--restart unless-stopped`
* Fixing real-world Apache configuration failures
* Recovering from document-root corruption
* Eliminating double-API path issues

This is production-grade deployment thinking, not tutorial-level DevOps.

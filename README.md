# Passport Photo Maker & PDF Studio

Offline-first studio for Indian passport / Govt-exam photos, CR80 PVC ID cards, document scanning
and a fully client-side PDF suite. Everything heavy (face landmarking, background removal, OCR,
print sheets) runs in the browser; the Node server only proxies the optional Gemini AI routes and
serves the built app.

**Live:** https://sunilxerox.onrender.com

---

## Features

- **Passport & exam photos** — exact pixel/DPI presets (passport, SSC, UPSC, NEET/JEE, PAN, DL, DigiLocker), name + date-of-photo strip, signature cleaner with 10–20 KB / 20–50 KB targets.
- **Background & enhancement** — MediaPipe portrait segmentation, studio backdrop palette, HD deblur, edge feather.
- **Print studio** — A4 / A6 / 4x6 multi-photo sheets, 300 DPI output, millimetre printer calibration with saved profiles.
- **ID & document scanner** — perspective flatten, ADF batch, PVC card templates, ZIP export.
- **OCR** — offline Hindi + English (Tesseract) plus optional AI HD OCR, exporting editable `.docx` and searchable PDFs.
- **PDF suite** — edit, merge, split, compress to a target KB, lock/unlock, sign.
- **PWA** — installable, offline after first warm-up, IndexedDB draft recovery, self-updating service worker.

## Tech stack

React 19 · TypeScript 7 (strict) · Vite 8 (Rolldown) · Tailwind CSS 4 · Express 5 · `@google/genai` ·
MediaPipe Tasks Vision · Tesseract.js · pdf-lib / pdf.js · vite-plugin-pwa (Workbox) ·
Vitest + Playwright

---

## Local development

Requirements: **Node.js 20+** and npm.

```bash
npm install
cp .env.example .env      # then put your real GEMINI_API_KEY in .env
npm run dev               # http://localhost:3000
```

`npm run dev` runs `server.ts`, which boots Vite in middleware mode and serves the API routes.

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | For AI routes only | Enables `/api/gemini/*` (AI HD OCR, background removal, enhance, image studio). Everything else works without it. |
| `PORT` | No | Server port (default `3000`). |

Photos, PDFs and OCR never leave the device unless you explicitly invoke an AI route.

---

## Build & run in production

```bash
npm ci
npm run build     # vite build -> dist/ + esbuild bundle of server.ts -> dist/server.cjs
npm start         # node dist/server.cjs
```

Sanity check once the server is up:

```bash
curl http://localhost:3000/api/health
```

---

## Verification

Three layers of tests live in the repo:

| Command | What it covers |
|---|---|
| `npm run test:unit` | Vitest unit tests for pure logic: PDF page-range parsing, byte formatting, ZIP name sanitisation, printer-calibration clamping, print-quality/DPI scoring |
| `npm run verify` | 19-test regression, performance and security suite (`scripts/verify-studio-math.ts`) — DOCX/PDF generation, Hindi font rendering, PVC cursor math, DPI math, ZIP path sanitisation, IndexedDB atomicity, server headers, repo weight, PWA hygiene |
| `npm run test:e2e` | Playwright smoke suite against the real production build — all 5 tools load with zero console errors, CSP/headers, upload → crop flow, service-worker registration, manifest, offline shell |

```bash
npm run test                       # unit + regression suite
npm run test:unit                  # unit tests only
npm run test:e2e                   # Playwright (uses your installed Chrome; set PLAYWRIGHT_CHANNEL=msedge to switch)
npm run verify                     # static + engine tests (live API tests are skipped)
REQUIRE_LIVE_API=1 npm run verify  # fail instead of skipping when the server is not running
VERIFY_BASE_URL=http://127.0.0.1:3000 REQUIRE_LIVE_API=1 npm run verify
```

CI (`.github/workflows/ci.yml`) runs `lint → test:unit → build → verify → audit` on every push and
pull request, and a Playwright job on `main` and manual dispatches.

---

## Deployment (Render)

The app is a **Web Service** (not a static site) because the AI routes live in Express.

| Setting | Value |
|---|---|
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Environment | `GEMINI_API_KEY` = your key |
| Auto-deploy | On, branch `main` |

Notes:

- `render.yaml` is committed as a blueprint with the same build/start/health settings, so the
  service can be recreated from the repo alone. Node is pinned to 22 via `.nvmrc`, `render.yaml`
  (`NODE_VERSION`) and the `engines` field in `package.json`.
- Hashed assets are served `immutable` for a year; `index.html` is `no-cache`, so a new deploy is
  picked up on the next load.
- The service worker activates new builds immediately (`skipWaiting`), re-checks every 15 minutes and
  on focus/reconnect, and a tab that requests a removed chunk reloads itself once.
- `public/mediapipe/` and `public/assets/aistudio/` are intentionally **not** in the repo. MediaPipe
  WASM and the portrait model load from pinned CDNs and are cached by the service worker; the first
  background-removal run needs a network connection.
- Installed-app icons: `public/favicon.ico` is generated from `public/pwa-512x512.png`
  (`npm run generate:icons`). Windows builds the desktop/taskbar icon from the manifest icons **once**
  and then caches it, so after an icon change bump `ICON_VERSION` in `vite.config.ts` (and the `?v=`
  values in `index.html`) and re-install the app: see "Desktop icon kept the old / blank image" below.

### Desktop icon kept the old / blank image (Windows)

Chrome/Edge store the installed PWA icon in the profile (`…\User Data\<Profile>\Web Applications\_crx_*\*.ico`)
and Windows caches that `.ico` path in its shell icon cache
(`%LOCALAPPDATA%\Microsoft\Windows\Explorer\iconcache_*.db`). A fresh deploy alone will **not** repaint an
existing shortcut — the `.ico` itself is usually already correct.

1. Re-install the app (Chrome: `chrome://apps` → right-click → *Remove from Chrome*, then *Install app* on
   the site). The install folder is under `…\Chrome\User Data\<Profile>\Web Applications\_crx_*` — with
   several Chrome profiles, check the one the app was installed from (`chrome://version` shows the
   profile path).
2. Rebuild the shell cache: `powershell -ExecutionPolicy Bypass -File scripts/refresh-windows-icon-cache.ps1`
   (restarts Explorer twice; open apps stay running), or manually `ie4uinit.exe -show` after clearing
   `iconcache_*.db`.
3. Verify: right-click the shortcut → Properties → *Change Icon* should list the current artwork.

Also fine to just wait: Windows eventually rebuilds the cache on its own after a few sign-ins.

---

## Repository layout

```
src/
  App.tsx                  # shell: routing, drafts, undo/redo, layout
  components/              # Passport, ID scanner, PDF suite, compressor, AI studio …
  utils/                   # engines: OCR, DOCX/PDF export, segmentation, calibration …
    __tests__/             # Vitest unit tests for the pure helpers
  hooks/                   # theme, PWA install
e2e/                       # Playwright smoke flows (tools, upload, PWA, headers)
scripts/verify-studio-math.ts
server.ts                  # Express: API routes, headers, compression, static serving
vite.config.ts             # build + PWA manifest / Workbox runtime caching
vitest.config.ts           # unit-test runner config
playwright.config.ts       # E2E runner config (uses the installed Chrome)
docs/                      # audit and verification notes
```

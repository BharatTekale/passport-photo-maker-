# Security Audit Report

## 1. Secret Management & API Proxy Architecture
- **GEMINI_API_KEY Isolation**: Exclusively read server-side in `server.ts` via `process.env.GEMINI_API_KEY`. Zero API keys or secrets exist in `src/` client bundles or `VITE_*` variables.
- **Minimal Health Endpoint**: `GET /api/health` exposes only `{ status, hasApiKey, uptimeSec, compression, timestamp }` — never internal keys, stack traces, or environment dumps.
- **Graceful Error Mapping**: Upstream Gemini errors (`429`, `403`, `503`, `DEADLINE_EXCEEDED`, `SAFETY`) are mapped to clean JSON error responses with appropriate HTTP status codes (`429`, `503`, `504`, `422`, `500`), never leaking raw upstream internals to clients.

## 2. Input Validation & Binary Magic-Byte Verification
- **Image Payload Validation (`server.ts`)**: Every AI endpoint (`/api/gemini/bg-remove`, `/api/gemini/enhance`, `/api/gemini/image-studio`, `/api/gemini/ocr`) enforces:
  - Strict 30 MB JSON body ceiling (`413` JSON on overflow) and 28 MB base64 ceiling.
  - Binary magic-byte header verification (`FF D8 FF` JPEG, `89 50 4E 47` PNG, `RIFF....WEBP` WebP) — forged `data:image/png` strings with non-image payloads return `400` (verified live in Test 15).
  - Control-character stripping and length caps on prompts (`1500` chars) and backdrop color labels (`120` chars).
- **XML & Document Injection Prevention (`docxExport.ts`)**: Strips illegal XML 1.0 control bytes and escapes `<`, `>`, `&`, `"`, `'` before writing `word/document.xml` (verified in Test 1).
- **Local Bridge & LAN Printer SSRF Prevention (`printerScannerBridge.ts`)**:
  - Companion bridge URLs strictly limited to loopback (`127.0.0.1` / `localhost`).
  - LAN printer discovery strictly limited to RFC1918 private IP ranges and `.local` mDNS; blocks cloud metadata (`169.254.169.254`), loopback, and public IPs (verified in Test 7).

## 3. HTTP Security Headers & Abuse Protection (`server.ts`)
- `app.disable("x-powered-by")` — hides Express fingerprint (verified live in Test 15).
- `X-Content-Type-Options: nosniff` — prevents MIME sniffing (verified live).
- `Referrer-Policy: strict-origin-when-cross-origin` — prevents URL leakage.
- `Cross-Origin-Opener-Policy: same-origin-allow-popups` — isolates browsing context while keeping OAuth popups compatible.
- `Permissions-Policy: camera=(self), microphone=(), geolocation=()` — grants camera strictly to same-origin studio capture; blocks mic & geolocation.
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` — enabled when `NODE_ENV === "production"`.
- `Cache-Control: no-store` + random `X-Request-Id` on all `/api/*` responses (verified live).
- **Per-IP Rate Limiting**: Sliding 5-minute window (`25` AI requests / IP) with `Retry-After` header and periodic `.unref()` background map pruning (`pruneRateLimitMap`).
- **Iframe Compatibility**: Deliberately omits `X-Frame-Options: DENY` so AI Studio preview/iframe embedding works reliably.

## 4. Dependency Security (`npm audit --omit=dev`)
- **Before Audit Fix**: 10 production vulnerabilities (1 Critical: `proxy-addr` IPv4-mapped IPv6 trust spoofing; 7 High: `body-parser`, `browserslist`, `nanoid`, `postcss`, `source-map-js`, `vite`, `ws`; 2 Moderate).
- **Remediation Executed**: Ran semver-safe `npm audit fix --omit=dev`.
- **After Audit Fix**: **0 Critical, 0 High** vulnerabilities!
- **Remaining Low-Risk Moderate Items (Accepted for Current Major)**:
  - `glob` / `minimatch` via `workbox-build` → `vite-plugin-pwa`: build-time only (never executes on user inputs at runtime); upgrading requires a breaking major downgrade/bump.
  - `qs` via Express 4.x: our API uses JSON POST bodies (not `qs.stringify` or complex nested query strings). Tracked in `IMPROVEMENT_ROADMAP.md` for future Express 5 upgrade.

## 5. Privacy-by-Design Posture
- All 6 offline studio engines (Passport crop/matte/deblur, Govt KB compression, CR80 ID card maker, Offline Tesseract OCR, PDF merge/split/edit/encrypt, and EXIF inspector) execute **100% client-side in browser memory & IndexedDB** — sensitive Indian ID cards (Aadhaar, PAN, Voter ID) never leave the user's device unless the user explicitly invokes an online AI enhancement/OCR button.

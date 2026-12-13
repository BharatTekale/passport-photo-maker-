# Testing Evidence & Verification Log

All results listed below were actually executed in this workspace. Unexecuted tests (such as physical hardware webcam/printer tests or real paid Gemini quota exhaustion tests) are explicitly marked as not executed.

## 1. Automated Verification Commands Executed

| Suite / Tool | Command / Tool Executed | Outcome | Key Evidence |
| :--- | :--- | :--- | :--- |
| **TypeScript Strict Check** | `npx tsc --noEmit --noUnusedLocals` | **PASS (0 errors)** | Zero type errors, zero unused locals across `src/`, `server.ts`, and `scripts/`. |
| **Production Vite Build** | `compile_applet` (`npm run build`) | **PASS** | Clean Vite production bundle + Workbox PWA service worker manifest generated. |
| **ESLint / Syntax Validation** | `lint_applet` (`npm run lint`) | **PASS** | Zero lint errors, zero undefined references, zero missing imports. |
| **Regression, Math, Security & Live API Suite** | `REQUIRE_LIVE_API=1 npx tsx scripts/verify-studio-math.ts` | **PASS (19/19)** | All 19 tests passed against live Express server (`127.0.0.1:3000`). |
| **Passport Hint E2E Suite** | `npm run test:e2e` (Playwright 1.66 + installed Chrome) | **PASS (19/19)** | 3 hint tests (step-2 only, AI Studio handoff with the photo, mobile tap) plus 2 telemetry tests (uncaught error reported + oversized report rejected). |
| **Client Error Telemetry** | `npm run test:unit` (+ live `POST /api/client-error`) | **PASS (36/36 unit)** | Sanitiser, de-dupe, per-session cap and offline-safe sender covered; live endpoint returns 204 / 413 / 400 as specified. |
| **Mobile Crop & Stage Fit** | Playwright + installed Chrome, 390x844 touch viewport | **PASS** | Phones open in Free Crop; 1200x1600, 1080x1920 and 1920x1080 photos fully inside the stage with the tool sheet closed and open (292 px canvas vs 190 px before); framed canvas stays inside its wrapper; draw / resize / rotate / apply verified; 0 console errors. |
| **Lighthouse Budgets** | `npm run lighthouse` | **PASS** | Homepage 95–97 perf / 100 a11y / 100 best-practices / 100 SEO; Passport step 2 snapshot 100 a11y / 100 best-practices / 100 SEO, click → AI Studio ≈350 ms. |
| **Live Brotli/Gzip Streaming Verification** | `curl` against `http://127.0.0.1:3000/` and `/mediapipe/wasm/vision_wasm_internal.wasm` | **PASS** | HTML served `Content-Encoding: br`; 14,665,716-byte WASM streamed cleanly at 4,177,379 bytes (`gzip`, -71.5%) and 3,861,816 bytes (`br`, -73.7%). |
| **Production Dependency Audit** | `npm audit --omit=dev` | **PASS (0 Critical / 0 High)** | Reduced from 1 Critical + 7 High + 2 Moderate down to 0 Critical, 0 High, 6 Moderate (build-time `workbox-build`/`glob` + Express 4 `qs`). |

## 2. Automated Test Matrix (`scripts/verify-studio-math.ts` — 19/19 Passing)
1. **DOCX XML Control-Char Sanitization & Devanagari UTF-8**: Strips `\x00-\x08`, `\x0B`, `\x0C`, `\x0E-\x1F`, `\x7F`, escapes entities, preserves Hindi text.
2. **Searchable PDF with True Hindi Devanagari Font**: Generates valid `%PDF-` with embedded Hind/Noto Devanagari TTF subset (`8,188 bytes`).
3. **PVC Multi-Customer Duplex Cursor Indexing**: Side-by-side & 2-page duplex mapping for 4 customers.
4. **Printer Calibration Center-Scale Math**: Center invariance `< 1e-9` and `85.6 × 1.02 = 87.312 mm`.
5. **DOCX Mixed Page Sizes & Landscape Sections**: Emits 2 `<w:sectPr>` blocks with `w:orient="landscape"` on Legal Landscape page.
6. **Searchable PDF Full Long-Line Wrapping**: 477-char bilingual record wraps without truncation (`9,219 bytes`).
7. **Scanner Bridge Loopback & RFC1918 Printer Host Validation**: Rejects non-loopback bridges and non-RFC1918 LAN hosts.
8. **All 7 Indian ID Card PVC/Lamination Templates**: Verifies exact CR80 (`85.6×54.0 mm`) and Ration Card (`88.0×56.0 mm`) metadata.
9. **PWA Precache Hygiene, WebP Home Assets & Gemini Model**: Verifies `assets/aistudio/**` Workbox exclusion, 4 manifest shortcuts, 5 `.webp` cards, and `gemini-nano-banana-3`.
10. **Mobile Responsive Layout Invariants & Clean Deploy Assets**: Verifies collapsible drawer (`max-h-[44dvh]`), `h-[100dvh]`, mobile `<768px` PDF auto-fit, and absence of deleted 8.1 MB `public/assets/aistudio/`.
11. **Printer Calibration Clamp Boundary & Non-Finite Matrix**: Verifies rounding, min/max clamping, and `NaN`/`±Infinity` fallback preservation.
12. **Independent DPI Math, Zoom Scaling, Boundary Guards & Presets**: Verifies 300/150/100 DPI tiers, corrupt input guards, and all 8 Passport, 4 Sheet, and 11 Govt presets.
13. **PDF Page-Range Strict Parsing, Error Rejection & `formatBytes`**: Verifies valid ranges, reversed ranges, duplicate deduplication, and strict rejection of `"1abc"`, `"2.5"`, `"0"`, `"-2"`, `"1-99"`, `totalPages <= 0`, and `NaN`.
14. **Server Compression, HSTS, SEO JSON-LD, Offline Font Cache & Per-Tool ErrorBoundary**: Static + JSON-LD parser invariants.
15. **Live Express API Security Headers, Magic-Byte Rejection, 404 JSON & HTML Serving**: Live HTTP requests to `/api/health`, `/api/nonexistent-audit-probe`, `/api/gemini/bg-remove`, `/api/gemini/image-studio`, and `/`.
16. **ZIP-Slip Path Sanitization, Windows Reserved Guards & Deduplication**: Verifies `".."`, `"."`, `"../../../etc/passwd"`, control bytes, `CON`/`NUL.txt`/`COM1.png`, and real ZIP archive deduplication.
17. **DataURL Decoding, Zero-Alloc Enhance LUT, Atomic IndexedDB & Worker Timeout**: Verifies whitespace-wrapped base64 & URL-encoded SVG decoding plus Round 5 engine reliability invariants.
18. **Live `/api/v1/*` Backward-Compatible Versioning & Structured API Telemetry**: Live HTTP checks on `GET /api/v1/health` and `POST /api/v1/gemini/image-studio` validating `X-API-Version: 1` and `X-Request-Id`.
19. **Repository Weight, MediaPipe CDN & PWA Offline Cache Guards**: Asserts `src + public` stays under budget, MediaPipe assets load from CDN rather than the bundle, precache manifest stays complete, and the removed `formalOutfits.ts` overlay cannot reappear.

## 3. Explicitly Untested External Hardware / Infrastructure
- Physical USB/Bluetooth mobile rear camera torch hardware (`track.applyConstraints({ advanced: [{ torch: true }] })`) — guarded with runtime capability checks (`caps?.torch`), not tested on physical phone hardware in this container.
- Physical Epson/HP/Canon PVC tray print output — verified mathematically at 300 DPI and center-scale mm invariance; physical paper alignment depends on operator calibration.
- Live upstream Gemini API image generation under active billing quota — not invoked during automated tests to avoid consuming user API quota; error handling & input validation were verified live.

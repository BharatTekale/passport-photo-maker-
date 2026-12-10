# Improvement Roadmap (Short-Term & 10-Year Vision)

## Completed High-Impact Improvements
1. **Zero-Dependency Brotli/Gzip Streaming Compression (`server.ts`)**: Cut 14.66 MB offline MediaPipe WASM transfer to 3.86 MB (`br`, -73.7%) and 4.17 MB (`gzip`, -71.5%) for fast loading on Indian 4G networks.
2. **Per-Tool Fault Isolation (`ErrorBoundary.tsx`, `App.tsx`)**: Isolated all 7 workspaces behind keyed boundaries so a corrupted PDF or giant image in one module never interrupts other tools.
3. **Offline Hindi Searchable PDF Font Cache (`ocrEngine.ts`)**: Persists Devanagari TTF font in Cache Storage so Hindi OCR PDFs remain searchable even with zero internet.
4. **Mobile-First Live Studio Camera (`CameraCapture.tsx`)**: Portrait `3:4` mobile framing, 3-second hands-free countdown timer, switchable Passport Oval / CR80 ID Card / Off guides, and rear flashlight toggle.
5. **Search & Social Metadata (`index.html`)**: Added OpenGraph, Twitter Card, and `Schema.org WebApplication` JSON-LD structured data.
6. **Pure Runtime-Agnostic Math Module (`src/utils/pdfPageRange.ts`)**: Decoupled pure parsing logic from Vite PDF.js worker URLs for fast Node/CI testing.

## Deferred Phase (Saved Per User Request — Ready to Activate)
### Monetization, User Accounts & Admin Dashboard (`bharat.tekale@gmail.com`)
- **Trigger**: Deferred by user (`"ye bad me kareenge firebase ka memory save kare"`). Activate once Firebase provisioning is approved.
- **Business Model (Confirmed by User)**:
  - **Offline Tools**: 100% free, zero login required (Passport Maker, Offline Neural BG, HD Deblur, Govt Exam KB Compressor, CR80 ID Scanner, Offline OCR, PDF Toolkit).
  - **AI Tools Login Gate**: Google Sign-In via Firebase Auth required only when launching AI Background Removal, AI Studio Enhance, AI Image Studio, or AI HD OCR.
  - **Signup Bonus**: 5 free AI credits automatically granted on first sign-up (atomic Firestore transaction / server-enforced rules).
  - **Revenue Model**: AI Credit Packs + Pro Plans via **UPI QR + WhatsApp Payment Verification** (UTR/reference submission → Admin 1-click approval).
  - **BYOK (Bring Your Own Gemini API Key)**: Signed-in users can optionally supply their own free Google AI Studio key (stored securely per-user / encrypted or session-scoped) to run unlimited AI studio generations while keeping usage telemetry visible to the Admin.
  - **Admin Panel (`bharat.tekale@gmail.com`)**: Live user directory, credit balances, AI request logs, pending UPI upgrade requests, 1-click credit top-up / Pro activation, and revenue analytics.

## Next-Phase Engineering Backlog (Prioritized)
| Priority | Initiative | Business & Technical Value | Effort |
| :--- | :--- | :--- | :--- |
| **P1** | **Decompose `src/App.tsx` (6,600 lines)** into `PassportWorkbench.tsx`, `StudioHeader.tsx`, and `usePassportCanvasEngine.ts` | Eliminates monolith cognitive load, speeds up Vite HMR/build, and improves maintainability over a 5–10 year lifecycle. | Medium |
| **P1** | **Automated Headless Browser E2E Suite (Playwright)** | Tests real Canvas rendering, drag-crop, PDF upload, and mobile 390×844 / desktop 1440×900 visual regressions automatically on every PR. | Medium |
| **P2** | **Structured JSON Request Logging & Metrics Hook (`server.ts`)** | Enables production latency percentiles (`p50`/`p95`), AI error-rate alerting, and Cloud Run log correlation via `X-Request-Id`. | Low |
| **P2** | **API Versioning (`/api/v1/gemini/*`)** with backward-compatible `/api/gemini/*` aliases | Ensures zero breaking changes when adding Firebase JWT auth, credit deduction, and streaming AI responses. | Low |
| **P3** | **Web Worker Offloading for Heavy Canvas Kernels** (`edgeMatting.ts`, `imageEnhance.ts`) | Prevents main-thread jank on budget Android phones when deblurring 12 MP photos. | Medium |
| **P3** | **Express 5 / Workbox Major Upgrade** | Clears remaining moderate transitive advisories (`qs` in Express 4, `glob`/`minimatch` in `vite-plugin-pwa`). | Medium |

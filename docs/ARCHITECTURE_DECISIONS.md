# Architecture Decisions Record (ADR)

## ADR-001: Offline-First Client Processing with Optional Server-Side Gemini Proxy
- **Decision**: Keep all core Passport, ID Card, PDF, OCR (Tesseract), and Compression pipelines 100% browser-local (Canvas + WASM + IndexedDB), routing only optional AI Studio features through Express `/api/gemini/*`.
- **Rationale**: Protects sensitive citizen PII (Aadhaar, PAN, Voter ID, passport photos), enables zero-latency offline operation for Indian CSC / photo studio counters on unstable internet, and keeps `GEMINI_API_KEY` completely isolated on the server.

## ADR-002: Zero-Dependency Streaming Brotli/Gzip Middleware in `server.ts`
- **Decision**: Implement streaming `br`/`gzip` compression using Node's built-in `zlib` module instead of adding external Express compression packages.
- **Rationale**: Eliminates third-party supply-chain surface while shrinking 14.66 MB MediaPipe WASM by 73.7% (`br`) and 71.5% (`gzip`), with explicit `compressor.on("drain") → res.emit("drain")` backpressure forwarding and `res.once("close")` teardown so multi-MB static streams never stall or leak memory.

## ADR-003: Pure Runtime-Agnostic Utility Extraction (`src/utils/pdfPageRange.ts`)
- **Decision**: Separate pure PDF page-range parsing and byte formatting from `src/utils/pdfToolkitEngine.ts` (which imports `pdfjs-dist` with Vite `?url` worker resolution).
- **Rationale**: Enables direct Node/CLI regression testing (`tsx`), cleaner tree-shaking, and safe reuse across Web Workers without browser bundler dependencies.

## ADR-004: Keyed Per-Tool `<ErrorBoundary>` Fault Isolation
- **Decision**: Wrap the active studio workspace inside `<ErrorBoundary key={activeApp} compact toolName={...} onResetToHome={...}>` in `src/App.tsx` in addition to the root `ErrorBoundary` in `src/main.tsx`.
- **Rationale**: Canvas memory exhaustion or malformed third-party PDFs in one tool cannot break navigation or force a full page reload; switching tools via the header/bottom dock automatically resets the boundary via React's `key` prop.

## ADR-005: Persistent Cache Storage for Devanagari Searchable PDF Fonts
- **Decision**: Persist downloaded `Hind-Regular.ttf` / `NotoSansDevanagari` font bytes into `caches.open("offline-ocr-tesseract-cache")` inside `src/utils/ocrEngine.ts` alongside an exported `prewarmDevanagariFontCache()` helper.
- **Rationale**: Previously, Hindi searchable PDF font bytes lived only in RAM and failed after an offline page refresh. Cache Storage preserves true Devanagari text search layers offline while falling back gracefully to WinAnsi Helvetica if never prewarmed.

## ADR-006: Deferred Firebase / Monetization Architecture
- **Decision**: Keep Firebase Auth, Firestore Credit Ledger, BYOK Gemini Key vault, and Admin Panel (`bharat.tekale@gmail.com`) out of the codebase until the user approves provisioning.
- **Rationale**: Avoids half-wired mock authentication or unauthorized cloud provisioning while keeping clean seam points (`/api/gemini/*` middleware + top header slot) ready for seamless Firebase integration later.

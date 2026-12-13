# Docs Index

These files are **point-in-time engineering records** produced during the hardening and upgrade
passes of 10–11 December 2026. They are kept for traceability, not as living documentation — the
source of truth is the code plus `npm run test`, `npm run verify` and `npm run test:e2e`.

| File | What it covers | Status |
|---|---|---|
| `ARCHITECTURE_DECISIONS.md` | ADRs: offline-first client processing, server AI proxy, print math | Current |
| `SECURITY_AUDIT.md` | Secrets, headers, rate limiting, upload validation | Current (CSP + health trimming landed in `91b24f7`) |
| `MATHEMATICAL_VERIFICATION.md` | DPI, scaling, calibration, byte-formatting proofs | Current |
| `BUSINESS_LOGIC_VERIFICATION.md` | Studio-operator workflow walkthroughs | Current |
| `TESTING_EVIDENCE.md` | Executed vs. not-executed test log | Current |
| `BUG_TRACKER.md` | Defects found and their regression coverage | Current |
| `AUTONOMOUS_AUDIT_MASTER.md` | Full audit ledger | Snapshot |
| `FINAL_PROJECT_HEALTH_REPORT.md` | Health summary from the same pass | Snapshot |
| `IMPROVEMENT_ROADMAP.md` | Short-term and long-term roadmap | Snapshot |
| `FUTURE_RISK_REGISTER.md` | 10-year risk horizon | Snapshot |

## Reproducing the numbers

```bash
npm run lint       # tsc --noEmit (strict, TypeScript 7)
npm run test:unit  # 36 Vitest unit tests
npm run build      # vite build + esbuild server bundle
npm run verify     # 19-test regression, performance, security & hygiene suite
npm run test:e2e   # 19 Playwright checks against the production build
npm run lighthouse # Lighthouse budgets: homepage + passport step 2 user flow
npm audit          # must stay at 0 vulnerabilities
```

Last full pass (12 Dec 2026): typecheck clean, warm build ~1 s, unit 36/36, regression 19/19
(live-API tests included), Playwright 19/19, `npm audit` 0, Lighthouse homepage
95–97 performance / 100 accessibility / 100 best-practices / 100 SEO, passport step-2
snapshot 100/100/100 with click → AI Studio ≈350 ms, `src + public` 1.91 MB, `dist` 4.45 MB,
41 precache entries.

## Toolchain (Dec 2026)

| Layer | Version |
|---|---|
| Node | 22 (pinned via `.nvmrc`, `engines`, `render.yaml`) |
| TypeScript | 7.0.2, `strict: true` |
| Vite | 8.4.2 (Rolldown) |
| React | 19.3.1 |
| Express | 5.3.0 |
| vite-plugin-pwa | 1.3.0 (Workbox `skipWaiting`) |
| Test runners | Vitest 5.1.2 · Playwright 1.66 |
| Audits | Lighthouse 13.8 · LHCI 0.17 (`npm run lighthouse`) |

## Runtime error telemetry (Dec 2026)

Browser crashes are reported to `POST /api/client-error`. The client strips `data:`/`blob:`
URLs and query strings, de-duplicates repeats within 60 s, and sends at most 5 reports per
session. The endpoint caps bodies at 16 KB, throttles per IP, and logs only the sanitised
message, stack, source file and page path — never photos or user input. Set
`window.__STUDIO_TELEMETRY_DISABLED__ = true` before the app loads to switch it off.

## Known accepted trade-offs (deliberately not changed)

- 30 MB JSON body ceiling on the AI routes (`server.ts`) — the client caps uploads far below it,
  and the routes are per-IP rate limited.
- In-memory per-IP rate limiter — correct for the single Render instance; needs a shared store
  before horizontal scaling.
- `IdCardScannerStudio` remains a single lazy route chunk (~524 KB / ~196 KB gzip). It is only
  fetched when the scanner opens, so splitting it further was not worth the regression risk.
- 43 explicit `any` remain in UI/PDF components (pdf.js interop). The server and all pure helpers
  are fully typed.
- `App.tsx` is now a ~300-line shell. Phases 1-6 (Dec 2026) extracted the upload stage, the
  crash-recovery bar, the workspace skeleton, the passport constants, the three mobile docks, the
  canvas stage, the full left tool panel (crop, background, colour/DOP panels plus the sidebar shell
  and pinned step navigation), the adaptive header, the `PassportStudioWorkspace` body and the
  `usePassportStudioController` hook that owns all studio state, effects and handlers.
- On phones the passport tool sheet is capped at `30dvh` and scrolls internally, so the crop canvas
  keeps a usable height while the tools are open. Desktop keeps the full-height sidebar.
- The full Hindi UI translation is still pending; it needs a string-extraction and dictionary pass.

## Removed (Dec 2026)

- The offline vector formal-suit overlay (`src/utils/formalOutfits.ts`) was removed. It had no
  face/shoulder alignment, so it only looked right after manual slider tweaks, and it still read as
  a flat sticker at 300 DPI. The passport flow now links to the AI Image Studio "Formal Blazer &
  Tie" preset, which preserves the face and returns the photo via `onSendToPassport`.

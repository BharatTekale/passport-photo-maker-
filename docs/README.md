# Docs Index

These files are **point-in-time engineering records** produced during the hardening pass of
10 December 2026. They are kept for traceability, not as living documentation — the source of truth
is the code plus `scripts/verify-studio-math.ts`.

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
npm run lint      # tsc --noEmit (strict)
npm run build     # vite build + esbuild server bundle
npm run verify    # 19-test regression, performance, security & hygiene suite
npm audit         # must stay at 0 vulnerabilities
```

The last full pass (10 Dec 2026) ended with: typecheck clean, build ~7 s, `verify` 19/19 PASS
(2 live-API tests skipped without a running server), `npm audit` 0 vulnerabilities,
Lighthouse accessibility/best-practices/SEO 100/100/100, `src + public` 1.91 MB.

Known accepted trade-offs (deliberately not changed):

- 30 MB JSON body ceiling on the AI routes (`server.ts`) — the client caps uploads far below it,
  and the routes are per-IP rate limited.
- In-memory per-IP rate limiter — correct for the single Render instance; needs a shared store
  before horizontal scaling.
- `IdCardScannerStudio` is a single lazy route chunk (~531 KB / 199 KB gzip). It is only fetched
  when the scanner is opened, so splitting it further was not worth the risk.

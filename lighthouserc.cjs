/** Lighthouse CI configuration — homepage (navigation) audit. */
module.exports = {
  ci: {
    collect: {
      url: ["http://127.0.0.1:4173/"],
      numberOfRuns: 3,
      startServerCommand: "node scripts/serve-audit.cjs",
      startServerReadyPattern: "Server running on port",
      settings: {
        chromeFlags: "--headless=new --no-sandbox --disable-dev-shm-usage",
      },
    },
    assert: {
      assertions: {
        // Performance is a warning so a noisy runner cannot block a release,
        // but a real drop below the budget is visible in the job summary.
        "categories:performance": ["warn", { minScore: 0.85 }],
        // These three are 100 today and must stay there.
        "categories:accessibility": ["error", { minScore: 1 }],
        "categories:best-practices": ["error", { minScore: 1 }],
        "categories:seo": ["error", { minScore: 1 }],
        "total-byte-weight": ["warn", { maxNumericValue: 3000000 }],
      },
    },
  },
};

// LHCI writes the LHR JSON/HTML artifacts into .lighthouseci/ by default; the CI
// job uploads that folder. No remote upload target is configured on purpose.

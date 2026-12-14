import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT) || 4310;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "on-first-retry",
    // Uses the locally installed Chrome/Edge so no browser download is required.
    // Set PLAYWRIGHT_CHANNEL=msedge to switch engines.
    channel: process.env.PLAYWRIGHT_CHANNEL || "chrome",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Runs the real production build; CI executes `npm run build` before the suite.
    command: "node dist/server.cjs",
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { PORT: String(PORT), NODE_ENV: "production" },
  },
});

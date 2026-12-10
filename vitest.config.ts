import { defineConfig } from "vitest/config";

// Unit tests only cover runtime-agnostic helpers, so a plain Node environment is enough.
// Browser-level behaviour lives in the Playwright suite (e2e/).
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    reporters: ["default"],
  },
});

import { expect, test } from "@playwright/test";

interface Report {
  body: string;
}

test("an uncaught error is reported to /api/client-error without leaking query strings", async ({
  page,
}) => {
  const reports: Report[] = [];

  // Force the fetch fallback so the request body is inspectable in Playwright.
  // (sendBeacon bodies are not exposed through the request event.)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "sendBeacon", { value: () => false, configurable: true });
  });

  page.on("request", (request) => {
    if (!request.url().endsWith("/api/client-error")) return;
    reports.push({ body: request.postData() ?? "" });
  });

  await page.goto("/");
  await expect(page.locator("#root")).not.toBeEmpty();

  // Simulate a real uncaught script error carrying a sensitive query string.
  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent("error", {
        message: "e2e telemetry probe",
        filename: "https://example.test/assets/app.js?token=super-secret",
        lineno: 7,
        colno: 3,
      })
    );
  });

  await expect.poll(() => reports.length, { timeout: 10_000 }).toBeGreaterThan(0);

  const payload = JSON.parse(reports[0].body) as {
    type?: string;
    message?: string;
    path?: string;
    source?: string;
  };
  expect(payload.type).toBe("error");
  expect(payload.message).toBe("e2e telemetry probe");
  expect(payload.source).toBe("https://example.test/assets/app.js");
  expect(payload.path ?? "/").not.toContain("?");
  expect(reports[0].body).not.toContain("super-secret");
});

test("server rejects an oversized client error report", async ({ request }) => {
  const response = await request.post("/api/client-error", {
    data: { type: "error", message: "x".repeat(20_000) },
  });
  expect(response.status()).toBe(413);
});

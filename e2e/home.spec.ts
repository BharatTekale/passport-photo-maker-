import { expect, test, type Page } from "@playwright/test";

/** Collects console errors and uncaught page errors for the duration of a test. */
function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));
  return errors;
}

/** Filters noise that is not caused by our code (extensions, devtools fetch cancellations). */
function realErrors(errors: string[]): string[] {
  return errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
}

test.describe("home hub", () => {
  test("renders the studio shell without console errors", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");

    await expect(page).toHaveTitle(/Passport Photo Maker/i);
    await expect(page.getByText("Photo, PDF & ID Print Studio")).toBeVisible();
    await expect(page.getByText(/Passport Photo/i).first()).toBeVisible();
    await expect(page.locator("#root")).not.toBeEmpty();

    expect(realErrors(errors)).toEqual([]);
  });

  test("serves a CSP and hardened headers", async ({ request }) => {
    const res = await request.get("/");
    expect(res.status()).toBe(200);

    const headers = res.headers();
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });

  test("health endpoint stays liveness-only", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body).not.toHaveProperty("hasApiKey");
  });

  test("missing assets 404 instead of returning the SPA shell", async ({ request }) => {
    const res = await request.get("/assets/does-not-exist-12345.js");
    expect(res.status()).toBe(404);
    expect(res.headers()["content-type"]).not.toContain("text/html");
  });
});

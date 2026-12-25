import { expect, test } from "@playwright/test";

test("service worker registers, activates and serves an updatable cache", async ({ page, request }) => {
  await page.goto("/");

  const swBody = await (await request.get("/sw.js")).text();
  expect(swBody).toContain("skipWaiting");
  expect(swBody.length).toBeGreaterThan(1000);

  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), null, {
    timeout: 20_000,
  });

  const state = await page.evaluate(async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    return {
      count: regs.length,
      scope: regs[0]?.scope ?? null,
      active: regs[0]?.active?.state ?? null,
    };
  });

  expect(state.count).toBe(1);
  expect(state.scope).toContain("/");
  expect(["activating", "activated"]).toContain(state.active);
});

test("manifest is installable and declares icons + shortcuts", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);

  const manifest = await res.json();
  expect(manifest.display).toBe("standalone");
  expect(manifest.start_url).toBe("/");
  expect(Array.isArray(manifest.icons)).toBe(true);
  expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
  expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === "maskable")).toBe(true);
  expect((manifest.shortcuts ?? []).length).toBeGreaterThanOrEqual(3);
});

test("installed app title bar theme color stays brand yellow in light and dark themes", async ({
  page,
  request,
}) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);
  const manifest = await res.json();
  expect(manifest.theme_color).toBe("#fbbf24");

  await page.goto("/");
  const themeMeta = page.locator('meta[name="theme-color"]');
  await expect(themeMeta).toHaveAttribute("content", "#fbbf24");

  await page.evaluate(() => window.localStorage.setItem("studio-theme", "dark"));
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(themeMeta).toHaveAttribute("content", "#fbbf24");
});

test("favicon.ico is a real icon so Windows shortcuts get an app icon", async ({ request }) => {
  // Regression guard: /favicon.ico used to fall through to the SPA and answer
  // 200 + text/html, which makes Windows/Chrome cache a broken icon.
  const res = await request.get("/favicon.ico");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("image");
  const body = await res.body();
  expect(body.subarray(0, 4).toString("hex")).toBe("00000100");
  expect(body.length).toBeGreaterThan(10_000);

  const missing = await request.get("/apple-touch-icon-precomposed.png");
  expect(missing.status()).toBe(404);
});

test("offline shell is served from cache after warm-up", async ({ page, context }) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), null, {
    timeout: 20_000,
  });
  // Give the precache a moment to finish populating.
  await page.waitForTimeout(2000);

  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.getByText("Photo, PDF & ID Print Studio")).toBeVisible({ timeout: 15_000 });
  } finally {
    await context.setOffline(false);
  }
});

test("shows prominent update banner immediately when server has a newer build", async ({ page }) => {
  await page.route("**/api/version", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ buildId: "newer-deploy-9999" }),
    });
  });

  await page.goto("/");
  const banner = page.getByTestId("pwa-update-banner");
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await expect(banner).toHaveCSS("background-color", "rgb(251, 191, 36)");
  await expect(banner).toContainText("New App Update Available");
  await expect(banner.getByRole("button", { name: "Update Now" })).toBeVisible();
});

test("shows PWA install button and opens install guide when clicked", async ({ page }) => {
  await page.goto("/");
  const installBtn = page.getByTestId("pwa-install-button").first();
  await expect(installBtn).toBeVisible({ timeout: 10_000 });
  await installBtn.click();

  const dialog = page.getByRole("dialog", { name: /Install Offline Studio App/i });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Got it" }).click();
  await expect(dialog).toBeHidden();
});

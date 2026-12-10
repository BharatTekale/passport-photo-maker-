import { expect, test } from "@playwright/test";

test("passport flow: upload opens the crop studio without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  await page.goto("/?tool=passport");

  const fileInput = page.locator('input[type="file"]').first();
  await expect(fileInput).toHaveCount(1);
  await fileInput.setInputFiles("public/pwa-192x192.png");

  // The editor switches to the crop step and renders the uploaded photo.
  await expect(page.getByText(/Apply Crop/i).first()).toBeVisible({ timeout: 20_000 });
  expect(await page.locator("canvas").count()).toBeGreaterThanOrEqual(1);
  // DPI readout proves the image actually decoded and was measured.
  await expect(page.getByText(/DPI/i).first()).toBeVisible();

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

import { expect, test, type Page } from "@playwright/test";

const HINT = "Need formal attire? Use the AI suit preset";
const OLD_SUIT_LABEL = "Formal Suit / Blazer (Offline)";
const PRESET = "Formal Blazer & Tie";

const REAL_ERRORS =
  /ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i;

async function uploadPassportPhoto(page: Page) {
  await page.goto("/?tool=passport");
  const fileInput = page.locator('input[type="file"]').first();
  await expect(fileInput).toHaveCount(1);
  await fileInput.setInputFiles("public/pwa-192x192.png");
  // The simplified studio exposes the 1-click CTA as the primary step-1 action.
  // On phone widths the step-1 sidebar is a docked sheet, so open Tools first.
  const cta = page.getByRole("button", { name: /1-Click Print Preview/i }).first();
  if (!(await cta.isVisible())) {
    const tools = page
      .getByRole("navigation", { name: "Passport Editor Tools" })
      .getByRole("button", { name: /^Tools$/i });
    if (await tools.isVisible()) await tools.tap();
  }
  await expect(cta).toBeVisible({ timeout: 20_000 });
}

async function continueToBackground(page: Page) {
  await page.getByRole("button", { name: /Advanced Edit/i }).first().click();
  await page.getByRole("button", { name: /^BG Touch-up$/i }).first().click();
  await expect(page.getByText(HINT)).toBeVisible({ timeout: 20_000 });
}

function watchConsole(page: Page) {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));
  return () => errors.filter((e) => !REAL_ERRORS.test(e));
}

test.describe("passport formal-attire hint", () => {
  test("hint appears only on the background step and replaces the old suit UI", async ({ page }) => {
    await uploadPassportPhoto(page);

    // Upload/crop state: the background-step hint must not be rendered yet.
    await expect(page.getByText(HINT)).toHaveCount(0);
    await expect(page.getByText(OLD_SUIT_LABEL)).toHaveCount(0);

    await continueToBackground(page);

    await expect(page.getByText(HINT)).toBeVisible();
    await expect(page.getByText(OLD_SUIT_LABEL)).toHaveCount(0);

    // Going forward to Color and back must keep the same single hint.
    await page.getByRole("button", { name: /^Color$/i }).first().click();
    await page.getByRole("button", { name: /^BG Touch-up$/i }).first().click();
    await expect(page.getByText(HINT)).toBeVisible();
  });

  test("hint opens AI Image Studio in edit mode with the current passport photo", async ({ page }) => {
    const realErrors = watchConsole(page);
    await uploadPassportPhoto(page);
    await continueToBackground(page);

    await page.getByText(HINT).click();

    await expect(page.getByRole("button", { name: PRESET })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('img[alt="Source preview"]')).toHaveCount(1);
    // Edit mode is active when the studio opens from the passport flow.
    await expect(page.getByRole("button", { name: /Edit Photo/i })).toHaveClass(/bg-white/);

    // The preset must pre-fill the formal-outfit prompt, not just be decorative.
    await page.getByRole("button", { name: PRESET }).click();
    await expect(page.locator("textarea")).toHaveValue(/tailored dark navy formal blazer/i);

    expect(realErrors()).toEqual([]);
  });

  test.describe("mobile viewport", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("hint stays tappable on a mobile viewport", async ({ page }) => {
      await uploadPassportPhoto(page);

      // Mobile uses the bottom dock to reveal the step-1 tool sheet.
      const dock = page.getByRole("navigation", { name: "Passport Editor Tools" });
      const tools = dock.getByRole("button", { name: /^Tools$/i });
      if (await tools.isVisible()) await tools.tap();
      await page.getByRole("button", { name: /Advanced Edit/i }).first().tap();
      await page.getByRole("button", { name: /^BG Touch-up$/i }).first().tap();
      await expect(page.getByText(HINT)).toBeVisible({ timeout: 20_000 });

      await page.getByText(HINT).tap();
      await expect(page.getByRole("button", { name: PRESET })).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('img[alt="Source preview"]')).toHaveCount(1);
    });
  });
});

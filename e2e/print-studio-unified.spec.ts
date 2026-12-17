import { test, expect } from "@playwright/test";
import { PDFDocument } from "@cantoo/pdf-lib";

test("doc scanner Print Now opens Print Studio and reflows paper", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });

  await page.goto("/?tool=id-scan");
  await page.getByRole("button", { name: /Document Scanner/ }).click();
  await page
    .locator('input[type="file"][accept*="application/pdf"]')
    .first()
    .setInputFiles("public/pwa-192x192.png");
  await expect(page.getByText("Documents (1)")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Print Preview/ }).first().click();
  const printNow = page.getByRole("button", { name: /Print Now \(/ }).first();
  await expect(printNow).toBeVisible();
  await printNow.click();
  const modal = page.getByRole("dialog", { name: /Print Studio/i });
  await expect(modal).toBeVisible({ timeout: 15_000 });
  const img = modal.locator('[data-testid="print-studio-preview-sheet"] img');
  const size = () =>
    img.evaluate((el) => {
      const i = el as HTMLImageElement;
      return { w: i.naturalWidth, h: i.naturalHeight };
    });
  await expect.poll(size).toEqual({ w: 1839, h: 2600 });
  await modal.getByRole("button", { name: "A6", exact: true }).click();
  await expect.poll(size).toEqual({ w: 1515, h: 1075 });
  await modal.getByRole("button", { name: "Close Print Studio" }).click();
  await expect(modal).toBeHidden();
  await expect(page.getByText(/A6 Landscape · 148 × 105 mm/)).toBeVisible();
  expect(errors.filter((e) => !/ResizeObserver|Failed to fetch/i.test(e))).toEqual([]);
});

test("Aadhaar PVC Print Now opens Print Studio and reflows paper", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });

  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  const bytes = await doc.save();

  await page.goto("/?tool=pdf");
  await page.getByRole("button", { name: "Sign, Verify & Annotate" }).click();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "aadhaar.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(bytes),
  });
  const pvcBtn = page.getByRole("button", { name: "PVC Card" }).first();
  await expect(pvcBtn).toBeVisible({ timeout: 20_000 });
  await pvcBtn.click();
  await expect(page.getByRole("button", { name: "Download PDF" }).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "Print Now" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Print Now" }).first().click();
  const modal = page.getByRole("dialog", { name: /Print Studio/i });
  await expect(modal).toBeVisible({ timeout: 15_000 });
  const img = modal.locator('[data-testid="print-studio-preview-sheet"] img');
  const size = () =>
    img.evaluate((el) => {
      const i = el as HTMLImageElement;
      return { w: i.naturalWidth, h: i.naturalHeight };
    });
  await expect.poll(size).toEqual({ w: 2480, h: 3508 });
  await modal.getByRole("button", { name: "A6", exact: true }).click();
  await expect.poll(size).toEqual({ w: 1748, h: 1240 });
  await modal.getByRole("button", { name: "Close Print Studio" }).click();
  await expect(modal).toBeHidden();
  await page.getByRole("button", { name: "Print Now" }).first().click();
  await expect(modal).toBeVisible();
  await expect(modal.getByRole("button", { name: "A6", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(modal.getByRole("button", { name: "Landscape", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await modal.getByRole("button", { name: "Close Print Studio" }).click();
  await expect(modal).toBeHidden();
  expect(errors.filter((e) => !/ResizeObserver|Failed to fetch/i.test(e))).toEqual([]);
});

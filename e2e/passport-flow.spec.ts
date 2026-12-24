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
  await expect(page.getByText(/1-Click Print Preview/i).first()).toBeVisible({ timeout: 20_000 });
  // Upload starts unlocked in Free Crop on desktop too
  await expect(page.getByRole("button", { name: "Free Crop" }).first()).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  expect(await page.locator("canvas").count()).toBeGreaterThanOrEqual(1);
  // DPI readout proves the image actually decoded and was measured.
  await expect(page.getByText(/DPI/i).first()).toBeVisible();

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

test("2-step 1-click print preview, header re-entry, border options & multi-photo split", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  await page.goto("/?tool=passport");
  await page.locator('input[type="file"]').first().setInputFiles("public/pwa-192x192.png");

  const cta = page.getByRole("button", { name: /1-Click Print Preview/i }).first();
  await expect(cta).toBeVisible({ timeout: 20_000 });

  // Step 1 defaults: Smart Auto active, Auto BG ON, 2px Black Border ON, Advanced Edit collapsed
  const smartAutoBtn = page.getByRole("button", { name: "Smart Auto background" }).first();
  await expect(smartAutoBtn).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Red background" }).first()).toHaveAttribute(
    "aria-pressed",
    "false"
  );
  // Manual swatch turns off Smart Auto; clicking Smart Auto re-enables it
  await page.getByRole("button", { name: "Blue background" }).first().click();
  await expect(smartAutoBtn).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Blue background" }).first()).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await smartAutoBtn.click();
  await expect(smartAutoBtn).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("switch", { name: /Auto BG Remove/i })).toHaveAttribute(
    "aria-checked",
    "true"
  );
  await expect(page.getByRole("switch", { name: /2px Black Border/i })).toHaveAttribute(
    "aria-checked",
    "true"
  );
  await expect(page.getByRole("switch", { name: /Auto HD Enhance/i })).toHaveAttribute(
    "aria-checked",
    "true"
  );
  await expect(page.getByRole("button", { name: /Advanced Edit/i })).toHaveAttribute(
    "aria-expanded",
    "false"
  );

  // 1-Click CTA -> Step 2 A6 Landscape 4x2 with Smart Auto Studio Red backdrop (dark/blue icon frame triggers Red)
  await cta.click();
  await expect(page.getByText(/A6 Landscape/i)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText(/Grid Capacity 4×2/i)).toBeVisible();
  await expect(
    page.getByTestId("a6-layout-toggle").getByRole("button", { name: "8 Photos", exact: true })
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/8 Photos · 300 DPI/i)).toBeVisible();

  // Backdrop smart auto + border controls live in the Sheet Settings popover
  const previewPanel = page.locator("#print-layout-component");
  const sheetSettingsBtn = previewPanel
    .getByRole("button", { name: /^Settings\b/i })
    .first();
  const sheetSettingsDialog = page.getByRole("dialog", {
    name: "Sheet formatting and printer settings",
  });
  await sheetSettingsBtn.click();
  await expect(sheetSettingsDialog).toBeVisible();
  await expect(sheetSettingsDialog.getByRole("button", { name: "Smart Auto background" })).toHaveText(
    /Auto \(Red\)/i
  );
  // 192x192 low-res source triggers Tier 1 Auto-HD badge & >= 600x771 upscaling
  await expect(page.getByTestId("hd-enhanced-badge")).toHaveText(/HD Enhanced/i);

  const sampleSheetCell = async (col: number, row: number) =>
    page.evaluate(
      ({ c, r }) => {
        const canvas = document.querySelector("#print-layout-component canvas") as HTMLCanvasElement | null;
        if (!canvas) return null;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        const x = Math.round(canvas.width * (0.04 + c * 0.24));
        const y = Math.round(canvas.height * (0.08 + r * 0.46));
        const d = ctx.getImageData(x, y, 1, 1).data;
        return { r: d[0], g: d[1], b: d[2] };
      },
      { c: col, r: row }
    );

  // Wait for async proof canvas draw (#D32F2F Studio Red)
  await expect
    .poll(async () => (await sampleSheetCell(0, 0))?.r ?? 0, { timeout: 10_000 })
    .toBeGreaterThan(180);
  const firstCell = await sampleSheetCell(0, 0);
  expect(firstCell!.r).toBeGreaterThan(180);
  expect(firstCell!.b).toBeLessThan(80);

  // Border group supports Off / 1px / 2px
  const borderGroup = sheetSettingsDialog.getByRole("group", { name: "Photo outline border" });
  await borderGroup.getByRole("button", { name: "1px" }).click();
  await expect(borderGroup.getByRole("button", { name: "1px" })).toHaveAttribute("aria-pressed", "true");
  await borderGroup.getByRole("button", { name: "2px" }).click();
  await expect(borderGroup.getByRole("button", { name: "2px" })).toHaveAttribute("aria-pressed", "true");

  // Custom paper size reveals inline W x H inputs
  await previewPanel.getByRole("button", { name: "Custom", exact: true }).click();
  await expect(page.getByRole("spinbutton", { name: "Custom paper width mm" })).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: "Custom paper height mm" })).toBeVisible();
  await previewPanel.getByRole("button", { name: "A6", exact: true }).click();

  // Header Step 2 re-entry must preserve flattened Studio Red backdrop
  await page.getByRole("button", { name: /Back to Crop/i }).click();
  await page.getByRole("button", { name: /2\. Print Preview/i }).click();
  await expect(page.getByText(/A6 Landscape/i)).toBeVisible({ timeout: 45_000 });
  await expect
    .poll(async () => (await sampleSheetCell(0, 0))?.r ?? 0, { timeout: 10_000 })
    .toBeGreaterThan(180);
  const afterHeaderReentry = await sampleSheetCell(0, 0);
  expect(afterHeaderReentry!.b).toBeLessThan(80);

  // 1-Click Multi-Photo -> Quick Crop modal -> Add to Sheet -> 4+4 even split
  await page
    .locator('#print-layout-component input[type="file"]')
    .setInputFiles("public/pwa-192x192.png");
  const dialog = page.getByRole("dialog", { name: /Crop and add photo to print sheet/i });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  // Large split-pane crop editor: Free Crop default + frame toolbar + pipeline controls.
  await expect(dialog.getByRole("button", { name: "Free Crop" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(dialog.getByRole("button", { name: "+90°" })).toBeVisible();
  await expect(dialog.getByRole("slider", { name: "Quick crop zoom" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Auto Split 4\+4/ })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(dialog.getByRole("switch", { name: "Auto HD Enhance" })).toHaveAttribute(
    "aria-checked",
    "true"
  );
  await expect(dialog.getByRole("switch", { name: "2px Black Border" })).toHaveAttribute(
    "aria-checked",
    "true"
  );
  await dialog.getByRole("button", { name: /Add to Sheet/i }).click();

  await expect(page.getByText(/8 Photos \(2 sets\)/i)).toBeVisible({ timeout: 15_000 });

  // Multi-Photo pill card exposes an Edit button that opens Step 1 with Update & Return CTA
  await page.getByRole("button", { name: "Edit Photo B" }).click();
  const updateReturnBtn = page.getByRole("button", { name: /Update & Return to Preview/i }).first();
  await expect(updateReturnBtn).toBeVisible({ timeout: 10_000 });
  await updateReturnBtn.click();
  await expect(page.getByText(/8 Photos \(2 sets\)/i)).toBeVisible({ timeout: 15_000 });

  // Per-photo BG swap on Photo B -> White, while Photo A stays Studio Red
  await page.getByRole("button", { name: "Photo B White background" }).click();
  await expect
    .poll(async () => (await sampleSheetCell(0, 1))?.g ?? 0, { timeout: 10_000 })
    .toBeGreaterThan(230);
  const row1Red = await sampleSheetCell(0, 0);
  expect(row1Red!.r).toBeGreaterThan(180);
  expect(row1Red!.b).toBeLessThan(80);

  // Decrement Photo B then click Even Split -> restores 4+4
  await page.getByRole("button", { name: "Decrease Photo B copies" }).click();
  await expect(page.getByText(/7 Photos \(2 sets\)/i)).toBeVisible();
  await page.getByRole("button", { name: /Even Split/i }).click();
  await expect(page.getByText(/8 Photos \(2 sets\)/i)).toBeVisible();

  // Turning off 2px Black Border in Step 1 is respected by 1-Click Print Preview
  await page.getByRole("button", { name: /Back to Crop/i }).click();
  await page.getByRole("switch", { name: /2px Black Border/i }).click();
  await expect(page.getByRole("switch", { name: /2px Black Border/i })).toHaveAttribute(
    "aria-checked",
    "false"
  );
  await page.getByRole("button", { name: /1-Click Print Preview/i }).first().click();
  await expect(page.getByText(/A6 Landscape/i)).toBeVisible({ timeout: 45_000 });
  await sheetSettingsBtn.click();
  await expect(sheetSettingsDialog).toBeVisible();
  await expect(sheetSettingsDialog.getByRole("group", { name: "Photo outline border" }).getByRole("button", { name: "Off" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

test("print studio modal: printer selection, glossy paper type, quality, shop default & quick print", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  const executedJobs: Array<Record<string, unknown>> = [];

  await page.route("**/api/print/printers", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        supported: true,
        platform: "win32",
        defaultPrinter: "HP Smart Tank 520_540",
        printers: [
          {
            name: "HP Smart Tank 520_540",
            isDefault: true,
            driverName: "HP Smart Tank 520-540 series",
            portName: "USB001",
            status: "Ready",
            isOffline: false,
            isPaperOut: false,
            hasError: false,
            isVirtual: false,
            mediaTypes: [
              { name: "psk:Plain", displayName: "Plain Paper" },
              { name: "ns0000:HP_PHOTO", displayName: "HP Photo Papers" },
              {
                name: "ns0000:HP_GLOSSY",
                displayName: "HP Glossy Brochure or Professional Paper",
              },
              {
                name: "ns0000:HP_MATTE",
                displayName: "HP Matte Brochure or Professional Paper",
              },
            ],
            paperSources: [
              { name: "psk:AutoSelect", displayName: "Auto Select" },
              { name: "ns0000:MAIN_TRAY", displayName: "Main Tray" },
              { name: "ns0000:PHOTO_TRAY", displayName: "Photo Tray" },
            ],
            paperSizes: [
              { name: "psk:ISOA6", displayName: "A6", widthMm: 105, heightMm: 148 },
              { name: "psk:ISOA4", displayName: "A4", widthMm: 210, heightMm: 297 },
            ],
            qualities: [
              { name: "psk:Draft", displayName: "Fast Draft" },
              { name: "psk:Normal", displayName: "Normal" },
              { name: "psk:High", displayName: "Best" },
            ],
            colorModes: [
              { name: "psk:Color", displayName: "Color" },
              { name: "psk:Grayscale", displayName: "Grayscale" },
            ],
          },
        ],
      }),
    });
  });

  await page.route("**/api/print/execute", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    executedJobs.push(body);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        printerName: String(body.printerName || "HP Smart Tank 520_540"),
        pageCount: 1,
        copies: Number(body.copies) || 1,
        scale: 100,
        applied: {
          mediaType: "HP Glossy Brochure or Professional Paper",
          quality: "Best",
          colorMode: "Color",
          paperSize: "A6",
          orientation: "landscape",
        },
      }),
    });
  });

  await page.goto("/?tool=passport");
  await page.locator('input[type="file"]').first().setInputFiles("public/pwa-192x192.png");
  const cta = page.getByRole("button", { name: /1-Click Print Preview/i }).first();
  await expect(cta).toBeVisible({ timeout: 20_000 });
  await cta.click();

  await expect(page.getByText(/A6 Landscape/i)).toBeVisible({ timeout: 45_000 });

  // Clicking Print Now opens the Print Studio modal instead of window.print()
  await page.getByRole("button", { name: /^Print Now$/i }).click();
  const modal = page.getByRole("dialog", { name: /Print Studio/i });
  await expect(modal).toBeVisible({ timeout: 15_000 });

  // Defaults: A6 Glossy preset, Glossy Photo, Best (Photo), 100% scale, Remember as My Shop Default checked
  await expect(modal.getByRole("button", { name: "A6 Glossy" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(modal.getByRole("button", { name: "Glossy Photo" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(modal.getByRole("button", { name: "Best (Photo)" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(modal.locator("#print-studio-media-select")).toHaveValue("ns0000:HP_GLOSSY");
  await expect(modal.locator("#print-studio-source-select")).toHaveValue("ns0000:MAIN_TRAY");
  await expect(modal.getByRole("button", { name: /Driver Properties/i })).toBeVisible();

  // Verify Safe Margin switch and 4x6 Photo preset reactive updates
  const safeMarginSwitch = modal.getByRole("switch", { name: /Safe Margin/i });
  await safeMarginSwitch.click();
  await expect(modal.getByTestId("print-safe-margin-guide")).toBeVisible();
  await safeMarginSwitch.click();

  await modal.getByRole("button", { name: "4×6 Photo" }).click();
  await expect(modal.getByText("4×6 Landscape").first()).toBeVisible();
  await modal.getByRole("button", { name: "A6 Glossy" }).click();
  await expect(modal.getByText("A6 Landscape").first()).toBeVisible();

  // Switch copies to 2, toggle With Border & Two-Sided, and submit
  await modal.getByRole("button", { name: "With Border" }).click();
  await modal.getByRole("button", { name: "Two-Sided" }).click();
  await modal.getByRole("button", { name: "Increase print copies" }).click();
  await modal.getByRole("button", { name: /Print Now \(1 Sheet, 2 Copies\)/i }).click();

  await expect(modal).toBeHidden({ timeout: 10_000 });
  await expect(page.getByTestId("print-success-toast")).toContainText(
    "Sent to HP Smart Tank 520_540 (A6 • Glossy • Best • 2 copies)"
  );

  expect(executedJobs.length).toBe(1);
  expect(executedJobs[0]).toMatchObject({
    printerName: "HP Smart Tank 520_540",
    paperSize: "a6",
    orientation: "landscape",
    paperType: "ns0000:HP_GLOSSY",
    paperSource: "ns0000:MAIN_TRAY",
    printQuality: "best",
    colorMode: "color",
    duplex: "duplex",
    borderless: false,
    collate: true,
    scaleMode: "exact100",
    copies: 2,
    scale: 100,
  });

  // Saved shop preset enables 1-click Quick Print button
  const quickPrintBtn = page.getByRole("button", { name: /Quick Print/i });
  await expect(quickPrintBtn).toBeVisible();
  await quickPrintBtn.click();
  await expect(page.getByTestId("print-success-toast")).toContainText(
    "Sent to HP Smart Tank 520_540 (A6 • Glossy • Best)"
  );
  expect(executedJobs.length).toBe(2);

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

test("print studio modal shows Paper Type & .bat Print Bridge download even when local bridge is offline", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  await page.route("**/api/print/printers", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        supported: false,
        platform: "linux",
        defaultPrinter: null,
        printers: [],
      }),
    });
  });

  await page.goto("/?tool=passport");
  await page.locator('input[type="file"]').first().setInputFiles("public/pwa-192x192.png");
  const cta = page.getByRole("button", { name: /1-Click Print Preview/i }).first();
  await expect(cta).toBeVisible({ timeout: 20_000 });
  await cta.click();
  await expect(page.getByText(/A6 Landscape/i)).toBeVisible({ timeout: 45_000 });

  await page.getByRole("button", { name: /^Print Now$/i }).click();
  const modal = page.getByRole("dialog", { name: /Print Studio/i });
  await expect(modal).toBeVisible({ timeout: 15_000 });

  await expect(modal.locator("#print-studio-printer-select")).toBeVisible();
  await expect(modal.locator("#print-studio-printer-select")).toHaveValue("epson-ecotank");
  // Offline shop-profile fallback lets users pick a printer family and reveal the .bat bridge setup
  await modal.getByRole("button", { name: "USB Bridge" }).click();
  await expect(modal.getByText(/Optional Windows USB Bridge/i)).toBeVisible();
  await expect(modal.getByRole("button", { name: /Download Windows Print Bridge/i })).toBeVisible();
  await expect(modal.getByRole("button", { name: "Glossy Photo" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(modal.getByRole("button", { name: /^Matte$/ })).toBeVisible();
  await expect(modal.getByRole("button", { name: /^Plain$/ })).toBeVisible();
  await expect(modal.getByRole("button", { name: "PVC / Dragon" })).toBeVisible();
  await expect(modal.locator("#print-studio-media-select")).toBeVisible();
  await expect(modal.locator("#print-studio-source-select")).toBeVisible();
  await expect(modal.locator("#print-studio-media-select")).toHaveValue("Epson Premium Glossy");
  await expect(
    modal.locator('#print-studio-media-select option[value="Epson Premium Glossy"]')
  ).toHaveCount(1);
  await expect(modal.getByRole("button", { name: /Print via Browser/i })).toBeVisible();

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

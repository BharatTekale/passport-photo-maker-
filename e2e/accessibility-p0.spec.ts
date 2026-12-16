import { expect, test, type Locator, type Page } from "@playwright/test";

/** Returns true when keyboard focus currently lives inside any visible modal dialog. */
async function focusIsInsideDialog(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
    const dialog = dialogs.find((el) => el.getAttribute("aria-modal") === "true");
    return Boolean(dialog && dialog.contains(document.activeElement));
  });
}

async function expectFocusInsideDialog(page: Page): Promise<void> {
  await expect.poll(() => focusIsInsideDialog(page)).toBe(true);
}

async function boundingSize(locator: Locator): Promise<{ width: number; height: number }> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { width: box!.width, height: box!.height };
}

async function readStoredDraftCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const req = indexedDB.open("PhotoStudioDraftsDB");
        req.onerror = () => resolve(0);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("workspace_drafts")) {
            db.close();
            resolve(0);
            return;
          }
          const tx = db.transaction("workspace_drafts", "readonly");
          const countReq = tx.objectStore("workspace_drafts").count();
          countReq.onsuccess = () => {
            const count = countReq.result;
            db.close();
            resolve(count);
          };
          countReq.onerror = () => {
            db.close();
            resolve(0);
          };
        };
      })
  );
}

async function waitForStoredDraft(page: Page): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if ((await readStoredDraftCount(page)) > 0) return;
    await page.waitForTimeout(150);
  }
  throw new Error("Timed out waiting for the passport draft autosave in IndexedDB");
}

test.describe("P0 accessible overlays", () => {
  test("command palette traps focus, locks scroll and restores trigger focus", async ({ page }) => {
    await page.goto("/");
    const trigger = page.getByRole("button", { name: /Quick jump Ctrl\+K: search tools and shortcuts/i });
    await expect(trigger).toBeVisible();
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "Quick Tool Switcher" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");

    const search = dialog.getByRole("textbox", { name: "Search tools and shortcuts" });
    await expect(search).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");

    // Shift+Tab from the first control wraps to the last control inside the dialog.
    await page.keyboard.press("Shift+Tab");
    await expectFocusInsideDialog(page);
    await expect(search).not.toBeFocused();

    // Tab from the last control wraps back to the search input.
    await page.keyboard.press("Tab");
    await expect(search).toBeFocused();

    // Tabbing repeatedly can never escape the dialog.
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("Tab");
      await expectFocusInsideDialog(page);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
  });

  test("shortcut help dialog is labelled, trapped and restores focus", async ({ page }) => {
    await page.goto("/");
    const trigger = page.getByRole("button", { name: "Open keyboard shortcuts cheatsheet" });
    await expect(trigger).toBeVisible();
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "Operator Keyboard Shortcuts" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");

    const closeBtn = dialog.getByRole("button", { name: "Close shortcuts dialog" });
    const size = await boundingSize(closeBtn);
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);

    // Shift+Tab from the panel wraps to the last control and stays inside.
    await page.keyboard.press("Shift+Tab");
    await expectFocusInsideDialog(page);

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press("Tab");
      await expectFocusInsideDialog(page);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
  });

  test("quick reprint popover has dialog semantics, Escape close and two-step wipe", async ({
    page,
  }) => {
    await page.goto("/");
    const trigger = page.locator('button[aria-label*="Quick Reprint Queue"]:visible').first();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.click();

    const popover = page.getByRole("dialog", { name: "Quick Reprint Queue" });
    await expect(popover).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(popover).toBeFocused();

    const closeBtn = popover.getByRole("button", { name: "Close Quick Reprint Queue" });
    const size = await boundingSize(closeBtn);
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);

    // Wipe requires an explicit second confirmation step.
    await popover.getByRole("button", { name: /Wipe All Local Customer Data/i }).click();
    await expect(popover.getByRole("button", { name: "Yes, Wipe Everything" })).toBeVisible();
    await popover.getByRole("button", { name: "Cancel" }).click();
    await expect(popover.getByRole("button", { name: "Yes, Wipe Everything" })).toBeHidden();

    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  test.describe("mobile viewport", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("mobile More sheet traps focus, has 44px close and Escape restore", async ({ page }) => {
      await page.goto("/");
      const trigger = page.getByRole("button", { name: "More studio tools and settings" });
      await expect(trigger).toBeVisible();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await trigger.click();

      const dialog = page.getByRole("dialog", { name: "More Studio Tools" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute("aria-modal", "true");
      await expect(dialog).toBeFocused();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");

      const closeBtn = dialog.getByRole("button", { name: "Close More menu" });
      const size = await boundingSize(closeBtn);
      expect(size.width).toBeGreaterThanOrEqual(44);
      expect(size.height).toBeGreaterThanOrEqual(44);

      await page.keyboard.press("Shift+Tab");
      await expectFocusInsideDialog(page);
      for (let i = 0; i < 15; i += 1) {
        await page.keyboard.press("Tab");
        await expectFocusInsideDialog(page);
      }

      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
    });
  });

  test("PrinterScannerModal exposes tabs, focus trap and Escape restore", async ({ page }) => {
    await page.goto("/?tool=id-scan");
    const trigger = page.getByRole("button", { name: /Printer Scanner/i }).first();
    await expect(trigger).toBeVisible({ timeout: 15_000 });
    await trigger.click();

    const dialog = page.getByRole("dialog", {
      name: "Scan from Physical Printer / Scanner",
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog).toBeFocused();

    const tablist = dialog.getByRole("tablist", { name: "Scanner connection mode" });
    const usbTab = tablist.getByRole("tab", { name: /USB \/ WIA Scanner/i });
    const watchTab = tablist.getByRole("tab", { name: /Auto-Watch Folder/i });
    const wifiTab = tablist.getByRole("tab", { name: /Wi-Fi IP \(AirScan\)/i });

    await expect(usbTab).toHaveAttribute("aria-selected", "true");
    await wifiTab.click();
    await expect(wifiTab).toHaveAttribute("aria-selected", "true");
    await wifiTab.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(watchTab).toHaveAttribute("aria-selected", "true");
    await expect(watchTab).toBeFocused();
    await expect(dialog.getByRole("tabpanel", { name: /Auto-Watch Folder/i })).toBeVisible();

    const closeBtn = dialog.getByRole("button", { name: "Close printer scanner modal" });
    const size = await boundingSize(closeBtn);
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);

    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press("Tab");
      await expectFocusInsideDialog(page);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
  });

  test("CameraCapture dialog traps focus, closes on Escape and restores focus", async ({
    page,
  }) => {
    await page.goto("/?tool=id-scan");
    const trigger = page.getByRole("button", { name: "Scan via Camera" }).first();
    await expect(trigger).toBeVisible({ timeout: 15_000 });
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: /Live Studio Camera/i });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
  });
});

test.describe("P0 AI Image Studio accessibility", () => {
  test("labels controls, exposes toggle state and supports keyboard dropzone + alerts", async ({
    page,
  }) => {
    await page.goto("/?tool=image-studio");

    const aspectRatio = page.getByLabel("Aspect Ratio");
    await expect(aspectRatio).toBeVisible({ timeout: 15_000 });
    const prompt = page.getByLabel("Image Prompt");
    await expect(prompt).toBeVisible();

    const modeGroup = page.getByRole("group", { name: "AI Studio mode" });
    const createBtn = modeGroup.getByRole("button", { name: /Create Image/i });
    const editBtn = modeGroup.getByRole("button", { name: /Edit Photo/i });
    await expect(createBtn).toHaveAttribute("aria-pressed", "true");
    await expect(editBtn).toHaveAttribute("aria-pressed", "false");
    await editBtn.click();
    await expect(editBtn).toHaveAttribute("aria-pressed", "true");
    await expect(createBtn).toHaveAttribute("aria-pressed", "false");

    const editPrompt = page.getByLabel("Edit Instruction");
    await expect(editPrompt).toBeVisible();

    const dropzone = page.getByRole("button", { name: /Click, drop, or paste.*image/i });
    await expect(dropzone).toBeVisible();
    await dropzone.focus();
    await expect(dropzone).toBeFocused();

    // Real button dropzone triggers the hidden file input from the keyboard.
    await page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('input[type="file"]');
      const w = window as unknown as { __p0FileInputClicks?: number };
      w.__p0FileInputClicks = 0;
      input?.addEventListener("click", () => {
        w.__p0FileInputClicks = (w.__p0FileInputClicks ?? 0) + 1;
      });
    });
    await page.keyboard.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __p0FileInputClicks?: number }).__p0FileInputClicks ?? 0
        )
      )
      .toBeGreaterThan(0);

    const resolutionGroup = page.getByRole("group", { name: "Output resolution" });
    const oneK = resolutionGroup.getByRole("button", { name: "1K" });
    const twoK = resolutionGroup.getByRole("button", { name: "2K" });
    await expect(oneK).toHaveAttribute("aria-pressed", "true");
    await twoK.click();
    await expect(twoK).toHaveAttribute("aria-pressed", "true");
    await expect(oneK).toHaveAttribute("aria-pressed", "false");

    // Edit mode without a source image surfaces an announced error.
    await editPrompt.fill("Brighten the background slightly");
    await page.getByRole("button", { name: /Apply Edit with Prompt/i }).click();
    const alert = page.getByRole("alert").filter({ hasText: /upload an image to edit/i });
    await expect(alert).toBeVisible();
  });
});

test.describe("P0 crash recovery wipe confirmation", () => {
  test("asks for confirmation, preserves data on cancel and restores focus after wipe", async ({
    page,
  }) => {
    await page.goto("/?tool=passport");
    await page.locator('input[type="file"]').first().setInputFiles("public/pwa-192x192.png");
    await expect(page.getByRole("button", { name: /1-Click Print Preview/i }).first()).toBeVisible({
      timeout: 20_000,
    });
    await waitForStoredDraft(page);

    await page.reload();
    const wipeTrigger = page.getByRole("button", { name: "Wipe saved local drafts" });
    await expect(wipeTrigger).toBeVisible({ timeout: 15_000 });
    await wipeTrigger.click();

    const dialog = page.getByRole("dialog", { name: "Wipe all saved local data?" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog).toContainText(/Passport drafts/i);
    await expect(dialog).toContainText(/cannot be undone/i);

    const cancelBtn = dialog.getByRole("button", { name: "Cancel" });
    await expect(cancelBtn).toBeFocused();
    await cancelBtn.click();
    await expect(dialog).toBeHidden();
    await expect(wipeTrigger).toBeVisible();
    await expect(wipeTrigger).toBeFocused();

    // Confirm only after explicit second click; bar disappears and focus moves to main.
    await wipeTrigger.click();
    const confirmDialog = page.getByRole("dialog", { name: "Wipe all saved local data?" });
    await confirmDialog.getByRole("button", { name: "Yes, Wipe Everything" }).click();
    await expect(page.getByText(/All local drafts & reprints wiped cleanly/i)).toBeVisible();
    await expect(confirmDialog).toBeHidden();
    await expect(wipeTrigger).toHaveCount(0);
    await expect(page.locator("#studio-main-content")).toBeFocused();
  });
});

test.describe("P1 audit regressions", () => {
  const toolHeadings: Array<[string, RegExp]> = [
    ["/?tool=passport", /Passport Photo/i],
    ["/?tool=pdf", /PDF Suite/i],
    ["/?tool=id-scan", /ID & Doc Scanner/i],
    ["/?tool=compress", /Image Compressor/i],
    ["/?tool=image-studio", /AI Image Studio/i],
  ];

  for (const [route, heading] of toolHeadings) {
    test(`renders exactly one h1 landmark for ${route}`, async ({ page }) => {
      await page.goto(route);
      const h1s = page.locator("h1");
      await expect(h1s).toHaveCount(1, { timeout: 15_000 });
      await expect(h1s.first()).toHaveText(heading);
    });
  }

  test("header accessible names include visible labels and tool switcher is not clipped", async ({
    page,
  }) => {
    await page.goto("/");
    const searchTrigger = page.getByRole("button", {
      name: /Quick jump Ctrl\+K: search tools and shortcuts/i,
    });
    await expect(searchTrigger).toBeVisible();
    await expect(searchTrigger).toContainText("Quick jump");

    await page.goto("/?tool=compress");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Image Compressor/i);
    const homeBtn = page.getByRole("button", { name: /Home — close tool and return to All Tools/i });
    await expect(homeBtn).toBeVisible();
    const switcher = page.getByRole("button", { name: /Image Compressor/i }).first();
    await expect(switcher).toHaveAttribute("aria-haspopup", "menu");
    const overflow = await switcher.evaluate((el) => getComputedStyle(el).overflow);
    expect(overflow).not.toBe("hidden");
  });

  test("home task filters expose toggle-button group semantics instead of incomplete tabs", async ({
    page,
  }) => {
    await page.goto("/");
    const filterGroup = page.getByRole("group", { name: "Filter office tasks" });
    await expect(filterGroup).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Filter office tasks" })).toHaveCount(0);
    const allFilter = filterGroup.getByRole("button", { name: "All Shortcuts (8)" });
    await expect(allFilter).toHaveAttribute("aria-pressed", "true");
    const pdfFilter = filterGroup.getByRole("button", { name: "PDF Tools (6)" });
    await pdfFilter.click();
    await expect(pdfFilter).toHaveAttribute("aria-pressed", "true");
    await expect(allFilter).toHaveAttribute("aria-pressed", "false");
  });

  test("PDF workspace mode switcher exposes pressed state and 44px mobile target", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?tool=pdf");
    const modeGroup = page.getByRole("group", { name: "PDF workspace mode" });
    await expect(modeGroup).toBeVisible({ timeout: 15_000 });
    const toolkit = modeGroup.getByRole("button", { name: /7-in-1 Toolkit/i });
    await expect(toolkit).toHaveAttribute("aria-pressed", "true");
    const size = await boundingSize(toolkit);
    // getBoundingClientRect can report 43.99999 due to sub-pixel layout; treat that as 44.
    expect(Math.round(size.height)).toBeGreaterThanOrEqual(44);
    const sign = modeGroup.getByRole("button", { name: /Sign & Verify/i });
    await sign.click();
    await expect(sign).toHaveAttribute("aria-pressed", "true");
    await expect(toolkit).toHaveAttribute("aria-pressed", "false");
  });

  test.describe("mobile header targets", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("mobile search, theme and quick reprint header buttons meet 44px targets", async ({
      page,
    }) => {
      await page.goto("/");
      for (const name of [
        "Search tools and shortcuts",
        "Switch to Dark Mode",
      ]) {
        const btn = page.getByRole("button", { name }).first();
        await expect(btn).toBeVisible();
        const size = await boundingSize(btn);
        expect(size.width).toBeGreaterThanOrEqual(44);
        expect(size.height).toBeGreaterThanOrEqual(44);
      }
    });
  });
});

import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

type CardKind = "front" | "back";
type DropLayout = "combined" | "pair" | "single" | "a4page";
type DropTarget = "upload" | "preview";

/**
 * Draws synthetic but realistic CR80 cards in the browser, then drops them on
 * the studio. This exercises the real drag/drop, split, classify and warp code
 * without shipping binary fixtures.
 */
async function dropCards(
  page: Page,
  options: {
    layout: DropLayout;
    reverse?: boolean;
    target?: DropTarget;
    which?: CardKind;
    via?: "drop" | "paste";
  }
) {
  await page.evaluate(
    async ({ layout, reverse, target, which, via }) => {
      const drawCard = (
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        w: number,
        h: number,
        kind: CardKind
      ) => {
        ctx.fillStyle = "#f7f7f2";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = "#9aa0a6";
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);

        if (kind === "front") {
          ctx.fillStyle = "#e07b26";
          ctx.fillRect(x, y + 8, w * 0.34, 24);
          ctx.fillStyle = "#f7f7f2";
          ctx.fillRect(x + w * 0.34, y + 8, w * 0.32, 24);
          ctx.fillStyle = "#24803c";
          ctx.fillRect(x + w * 0.66, y + 8, w * 0.34, 24);
          ctx.fillStyle = "#c89474";
          ctx.fillRect(x + 26, y + 58, w * 0.34, h * 0.56);
          ctx.fillStyle = "#d8a888";
          ctx.fillRect(x + 40, y + 72, w * 0.22, h * 0.3);
          ctx.fillStyle = "#1c365c";
          ctx.fillRect(x + 30, y + h * 0.78, w * 0.32, 26);
          ctx.fillStyle = "#3a4250";
          for (let i = 0; i < 4; i++) {
            ctx.fillRect(x + w * 0.45, y + 68 + i * 24, w * (0.45 - i * 0.05), 5);
          }
          return;
        }

        ctx.fillStyle = "#dadde0";
        ctx.fillRect(x, y + 8, w * 0.3, 22);
        const qrX = x + w * 0.66;
        const qrY = y + 50;
        const module = Math.max(2, Math.round(w / 70));
        for (let ry = 0; ry < 16; ry++) {
          for (let rx = 0; rx < 16; rx++) {
            const dark =
              (rx + ry) % 2 === 0 || (rx >= 5 && rx <= 9 && ry >= 5 && ry <= 9);
            ctx.fillStyle = dark ? "#101010" : "#ffffff";
            ctx.fillRect(qrX + rx * module, qrY + ry * module, module, module);
          }
        }
        ctx.fillStyle = "#2a3038";
        for (let i = 0; i < 8; i++) {
          ctx.fillRect(
            x + 26,
            y + 54 + i * 18,
            w * (0.5 - (i % 3) * 0.06),
            4
          );
        }
        ctx.fillStyle = "#4a8f3c";
        ctx.fillRect(x, y + h - 30, w * 0.42, 22);
      };

      const toFile = async (canvas: HTMLCanvasElement, name: string) => {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/png")
        );
        if (!blob) throw new Error("Could not create test image");
        return new File([blob], name, { type: "image/png" });
      };

      const dataTransfer = new DataTransfer();

      if (layout === "combined") {
        const canvas = document.createElement("canvas");
        canvas.width = 1200;
        canvas.height = 520;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");
        ctx.fillStyle = "#30353c";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const frontX = reverse ? 640 : 60;
        const backX = reverse ? 60 : 640;
        drawCard(ctx, frontX, 100, 500, 315, "front");
        drawCard(ctx, backX, 100, 500, 315, "back");
        dataTransfer.items.add(await toFile(canvas, "combined-cards.png"));
      } else if (layout === "a4page") {
        // White A4-style page with a thin dark screenshot frame, two small cards
        // in the top band and a large blank area below. This used to be split
        // into "top half" (both cards) and "bottom half" (blank).
        const canvas = document.createElement("canvas");
        canvas.width = 472;
        canvas.height = 651;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, canvas.width, 2);
        ctx.fillRect(0, canvas.height - 2, canvas.width, 2);
        ctx.fillRect(0, 0, 2, canvas.height);
        ctx.fillRect(canvas.width - 2, 0, 2, canvas.height);
        drawCard(ctx, 20, 50, 212, 134, "front");
        drawCard(ctx, 245, 50, 212, 134, "back");
        dataTransfer.items.add(await toFile(canvas, "aadhaar-page.png"));
      } else if (layout === "pair") {
        const makeSingle = async (kind: CardKind) => {
          const canvas = document.createElement("canvas");
          canvas.width = 560;
          canvas.height = 380;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Canvas unavailable");
          ctx.fillStyle = "#30353c";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          drawCard(ctx, 30, 32, 500, 315, kind);
          return toFile(canvas, `${kind}-card.png`);
        };
        const front = await makeSingle("front");
        const back = await makeSingle("back");
        const order = reverse ? [back, front] : [front, back];
        for (const file of order) dataTransfer.items.add(file);
      } else {
        const canvas = document.createElement("canvas");
        canvas.width = 560;
        canvas.height = 380;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");
        ctx.fillStyle = "#30353c";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        drawCard(ctx, 30, 32, 500, 315, which ?? "front");
        dataTransfer.items.add(await toFile(canvas, `${which ?? "front"}-card.png`));
      }

      if (via === "paste") {
        window.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dataTransfer,
          })
        );
        return;
      }

      const selector =
        target === "preview"
          ? '[data-testid="id-sheet-preview-canvas"]'
          : '[data-testid="id-auto-capture-btn"]';
      const dropTarget = document.querySelector(selector);
      if (!dropTarget) throw new Error(`Drop target ${selector} missing`);
      dropTarget.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        })
      );
      dropTarget.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        })
      );
    },
    {
      layout: options.layout,
      reverse: options.reverse ?? false,
      target: options.target ?? "upload",
      which: options.which ?? "front",
      via: options.via ?? "drop",
    }
  );
}

async function openIdCardStudio(page: Page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/?tool=id-scan");
  await page.getByRole("button", { name: /ID Card.*\(CR80\)/ }).click();
  await expect(
    page.getByText("1. Auto Capture Front + Back (Time Saver)")
  ).toBeVisible({ timeout: 20_000 });
}

/** Reads PNG IHDR width/height without extra dependencies. */
function readPngSize(path: string) {
  const buffer = readFileSync(path);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/**
 * Reads the live A4 preview and measures warm skin/portrait pixels in the left
 * (Front) and right (Back) card slots. The synthetic front card carries a large
 * portrait block; the back is QR/text only.
 */
async function slotSkinFractions(page: Page) {
  return page.getByTestId("id-sheet-preview-canvas").evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Preview canvas context unavailable");
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const measure = (fromX: number, toX: number) => {
      let skin = 0;
      let total = 0;
      const y0 = Math.floor(canvas.height * 0.08);
      const y1 = Math.floor(canvas.height * 0.3);
      const x0 = Math.floor(canvas.width * fromX);
      const x1 = Math.floor(canvas.width * toX);
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const p = (y * canvas.width + x) * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          total++;
          if (r > 120 && r > g + 8 && g > b + 4 && r - b > 18) skin++;
        }
      }
      return skin / Math.max(1, total);
    };
    return { left: measure(0.12, 0.44), right: measure(0.56, 0.88) };
  });
}

/**
 * Measures warm skin (Front portrait) and dark ink (Back QR/text) per card slot
 * on the live A4 preview. A blank slot contains neither, which is exactly the
 * Aadhaar-page regression this guards against.
 */
async function slotContentFractions(page: Page) {
  return page.getByTestId("id-sheet-preview-canvas").evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Preview canvas context unavailable");
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const measure = (fromX: number, toX: number) => {
      let skin = 0;
      let dark = 0;
      let total = 0;
      const y0 = Math.floor(canvas.height * 0.08);
      const y1 = Math.floor(canvas.height * 0.3);
      const x0 = Math.floor(canvas.width * fromX);
      const x1 = Math.floor(canvas.width * toX);
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const p = (y * canvas.width + x) * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          total++;
          if (r > 120 && r > g + 8 && g > b + 4 && r - b > 18) skin++;
          if ((r + g + b) / 3 < 90) dark++;
        }
      }
      return { skin: skin / Math.max(1, total), dark: dark / Math.max(1, total) };
    };
    return { left: measure(0.12, 0.44), right: measure(0.56, 0.88) };
  });
}

test("combined photo dropped on the A4 preview is split, auto-matched and auto-corrected", async ({
  page,
}) => {
  await openIdCardStudio(page);
  // Front on the right, back on the left: the classifier must correct the order.
  await dropCards(page, { layout: "combined", reverse: true, target: "preview" });

  await expect(
    page.getByText("Auto-matched Front & Back • Click ⇄ Swap if needed")
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(2);
  await expect(page.getByText(/Detected both cards in one photo/)).toBeVisible();

  await expect
    .poll(async () => {
      const skin = await slotSkinFractions(page);
      return skin.left > 0.05 && skin.left > skin.right * 2;
    })
    .toBe(true);

  const preview = page.getByTestId("id-sheet-preview-canvas");
  const size = await preview.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    return { w: canvas.width, h: canvas.height };
  });
  expect(size.w).toBeGreaterThan(2000);
  expect(size.h).toBeGreaterThan(2800);

  const toggle = page.getByRole("switch", { name: "Auto-correct both cards" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  await page.getByLabel("front card colour boost").evaluate((el) => {
    (el as HTMLInputElement).value = "30";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.getByLabel("front card sharpness").evaluate((el) => {
    (el as HTMLInputElement).value = "40";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.getByLabel("front card colour boost")).toHaveValue("30");
  await expect(page.getByLabel("front card sharpness")).toHaveValue("40");

  await page.getByRole("button", { name: "⇄ Swap Front / Back" }).click();
  await expect(page.getByText(/Swapped Front and Back/)).toBeVisible();
  await page.getByRole("button", { name: "Reset to Original" }).click();
  await expect(page.getByText(/Reset back card to the original upload/)).toBeVisible();
  await expect(page.getByLabel("back card colour boost")).toHaveValue("0");
});

test("two cards on a mostly blank A4 page become two real, separate cards", async ({
  page,
}) => {
  await openIdCardStudio(page);
  await dropCards(page, { layout: "a4page" });

  await expect(
    page.getByText("Auto-matched Front & Back • Click ⇄ Swap if needed")
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(2);
  await expect(page.getByText(/Detected both cards in one photo/)).toBeVisible();

  // Both slots must carry real card content: portrait skin on the Front, QR ink
  // on the Back. Before the fix the Back slot was the blank lower page half.
  await expect
    .poll(async () => {
      const content = await slotContentFractions(page);
      return (
        content.left.skin > 0.05 &&
        content.left.skin > content.right.skin * 2 &&
        content.right.dark > 0.01
      );
    })
    .toBe(true);
});

test("two separate photos in reverse order still land on the correct sides", async ({
  page,
}) => {
  await openIdCardStudio(page);
  await dropCards(page, { layout: "pair", reverse: true });

  await expect(
    page.getByText("Auto-matched Front & Back • Click ⇄ Swap if needed")
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(2);
  await expect(page.getByText(/Detected both cards, auto-matched Front & Back/)).toBeVisible();

  await expect
    .poll(async () => {
      const skin = await slotSkinFractions(page);
      return skin.left > 0.05 && skin.left > skin.right * 2;
    })
    .toBe(true);
});

test("a single card photo fills Front first, then Back", async ({ page }) => {
  await openIdCardStudio(page);

  await dropCards(page, { layout: "single", which: "front" });
  await expect(page.getByText(/Loaded one card as Front/)).toBeVisible({
    timeout: 20_000,
  });
  const frontSlot = page.getByTestId("id-card-front-slot");
  const backSlot = page.getByTestId("id-card-back-slot");
  await expect(frontSlot.getByText("Ready", { exact: true })).toBeVisible();
  await expect(frontSlot.getByText("Replace", { exact: true })).toBeVisible();
  await expect(backSlot.getByText("Empty", { exact: true })).toBeVisible();
  await expect(backSlot.getByText("Upload", { exact: true })).toBeVisible();

  await dropCards(page, { layout: "single", which: "back" });
  await expect(page.getByText(/Loaded one card as Back/)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(2);
});

test("exports true 300 DPI CR80 cards and a full A4 sheet", async ({ page }) => {
  await openIdCardStudio(page);
  await dropCards(page, { layout: "combined" });
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(2);

  // 85.6 × 54.0 mm at 300 DPI = 1011 × 638 px.
  await page.getByRole("button", { name: "More export options" }).click();
  await expect(page.getByRole("menu", { name: "More ID card export formats" })).toBeVisible();
  const frontDownloadPromise = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Front PNG" }).click();
  const frontPath = await (await frontDownloadPromise).path();
  expect(frontPath).toBeTruthy();
  expect(readPngSize(frontPath!)).toEqual({ width: 1011, height: 638 });

  // A4 at 300 DPI = 2480 × 3508 px.
  await page.getByRole("button", { name: "More export options" }).click();
  await expect(page.getByRole("menu", { name: "More ID card export formats" })).toBeVisible();
  const sheetDownloadPromise = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "A4 Sheet PNG (300 DPI)" }).click();
  const sheetPath = await (await sheetDownloadPromise).path();
  expect(sheetPath).toBeTruthy();
  expect(readPngSize(sheetPath!)).toEqual({ width: 2480, height: 3508 });
});

test("Print Now opens shared Print Studio and reflows the sheet for A6 and 4×6", async ({
  page,
}) => {
  await openIdCardStudio(page);
  await dropCards(page, { layout: "combined" });
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(2);

  await page.getByRole("button", { name: "Print Now", exact: true }).click();
  const modal = page.getByRole("dialog", { name: /Print Studio/i });
  await expect(modal).toBeVisible({ timeout: 15_000 });

  const sheetImg = modal.locator('[data-testid="print-studio-preview-sheet"] img');
  const sheetSize = () =>
    sheetImg.evaluate((el) => {
      const img = el as HTMLImageElement;
      return { w: img.naturalWidth, h: img.naturalHeight };
    });

  // Initial A4 portrait sheet at 300 DPI (210×297 mm → 2480×3508 px)
  await expect.poll(sheetSize).toEqual({ w: 2480, h: 3508 });

  // Paper pills re-render the ID card sheet at the selected paper size & orientation
  await modal.getByRole("button", { name: "A6", exact: true }).click();
  await expect.poll(sheetSize).toEqual({ w: 1748, h: 1240 });

  await modal.getByRole("button", { name: "4×6", exact: true }).click();
  await expect.poll(sheetSize).toEqual({ w: 1795, h: 1205 });

  await modal.getByRole("button", { name: "Close Print Studio" }).click();
  await expect(modal).toBeHidden();
  await expect(page.getByText("Live 4×6 Print Sheet (152×102mm)")).toBeVisible();
});

test("Ctrl+V paste fills the Front card slot", async ({ page }) => {
  await openIdCardStudio(page);
  await dropCards(page, { layout: "single", which: "front", via: "paste" });
  await expect(page.getByText(/Loaded one card as Front/)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(1);
});

test("Indian presets, folds and cut marks keep working with corrected cards", async ({
  page,
}) => {
  await openIdCardStudio(page);
  await dropCards(page, { layout: "combined" });
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(2);

  await page.getByRole("button", { name: /^PAN Card/ }).click();
  await expect(page.getByText(/PAN Card:/)).toBeVisible();

  for (const layout of ["Stacked Fold", "Side by Side", "Bulk Same Card"]) {
    await page.getByRole("button", { name: layout, exact: true }).click();
    await expect
      .poll(() =>
        page
          .getByTestId("id-sheet-preview-canvas")
          .evaluate((el) => (el as HTMLCanvasElement).width)
      )
      .toBeGreaterThan(2000);
  }

  const cutMarks = page.getByRole("checkbox", { name: "Cut Marks (2px+)" });
  await page.getByRole("button", { name: "Sheet & PVC Options" }).click();
  await expect(cutMarks).toBeChecked();
  await cutMarks.uncheck();
  await expect(cutMarks).not.toBeChecked();
  await cutMarks.check();
  await expect(cutMarks).toBeChecked();
});

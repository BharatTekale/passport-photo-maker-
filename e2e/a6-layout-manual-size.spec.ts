import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { PDFDocument } from "@cantoo/pdf-lib";

const A6 = { w: 148, h: 105 };
const PROOF_DPI = 260;
const EXPORT_DPI = 300;

type Rgb = [number, number, number];

interface GridGeometry {
  cols: number;
  rows: number;
  safe: number;
  imageW: number;
  imageH: number;
  imageX0: number;
  imageY0: number;
  pitchX: number;
  pitchY: number;
  cutW: number;
  cutH: number;
  cutX0: number;
  cutY0: number;
  cutGap: number;
}

// Independently derived from the shared geometry equations:
// cutGap = max(0, gap(2) - 2 * safeCutMargin), image cells centered in cut cells.
const STANDARD_8: GridGeometry = {
  cols: 4,
  rows: 2,
  safe: 0.5,
  imageW: 35,
  imageH: 45,
  imageX0: 1,
  imageY0: 6.5,
  pitchX: 37,
  pitchY: 47,
  cutW: 36,
  cutH: 46,
  cutX0: 0.5,
  cutY0: 6,
  cutGap: 1,
};

const COMPACT_10_DEFAULT: GridGeometry = {
  cols: 5,
  rows: 2,
  safe: 0.5,
  imageW: 27.6,
  imageH: 27.6 * (45 / 35),
  imageX0: 1,
  imageY0: 16.014285714285712,
  pitchX: 29.6,
  pitchY: 37.48571428571429,
  cutW: 28.6,
  cutH: 28.6 * (45 / 35) + 1,
  cutX0: 0.5,
  cutY0: 15.514285714285712,
  cutGap: 1,
};

const COMPACT_10_MARGIN_1_5: GridGeometry = {
  cols: 5,
  rows: 2,
  safe: 1.5,
  imageW: 26.4,
  imageH: 26.4 * (45 / 35),
  imageX0: 2,
  imageY0: 17.057142857142857,
  pitchX: 29.4,
  pitchY: 36.94285714285714,
  cutW: 29.4,
  cutH: 36.94285714285714,
  cutX0: 0.5,
  cutY0: 15.557142857142857,
  cutGap: 0,
};

const STUB_UNSUPPORTED_PRINTERS = JSON.stringify({
  supported: false,
  platform: "linux",
  defaultPrinter: null,
  printers: [],
});

async function openPassportPreview(page: Page) {
  await page.goto("/?tool=passport");
  await page.locator('input[type="file"]').first().setInputFiles("public/pwa-192x192.png");
  const cta = page.getByRole("button", { name: /1-Click Print Preview/i }).first();
  await expect(cta).toBeVisible({ timeout: 20_000 });
  await cta.click();
  await expect(page.getByText(/A6 Landscape/i)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("sheet-proof-canvas")).toBeVisible();
}

function cellPoint(geom: GridGeometry, col: number, row: number, fx = 0.16, fy = 0.14) {
  return {
    x: geom.imageX0 + col * geom.pitchX + geom.imageW * fx,
    y: geom.imageY0 + row * geom.pitchY + geom.imageH * fy,
  };
}

async function sampleCanvasPoints(
  page: Page,
  points: Array<{ x: number; y: number }>,
  dpi = PROOF_DPI
): Promise<{ width: number; height: number; pixels: Rgb[] }> {
  return page.evaluate(
    ({ selector, pts, scaleDpi }) => {
      const canvas = document.querySelector(selector) as HTMLCanvasElement | null;
      if (!canvas) throw new Error("Canvas not found");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2D context unavailable");
      const perMm = scaleDpi / 25.4;
      const pixels = pts.map(({ x, y }) => {
        const px = Math.max(0, Math.min(canvas.width - 1, Math.round(x * perMm)));
        const py = Math.max(0, Math.min(canvas.height - 1, Math.round(y * perMm)));
        const d = ctx.getImageData(px, py, 1, 1).data;
        return [d[0], d[1], d[2]] as [number, number, number];
      });
      return { width: canvas.width, height: canvas.height, pixels };
    },
    { selector: '[data-testid="sheet-proof-canvas"]', pts: points, scaleDpi: dpi }
  );
}

async function sampleDataUrlImagePoints(
  page: Page,
  dataUrl: string,
  points: Array<{ x: number; y: number }>,
  dpi: number
): Promise<{ width: number; height: number; pixels: Rgb[] }> {
  return page.evaluate(
    async ({ src, pts, scaleDpi }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2D context unavailable");
      ctx.drawImage(img, 0, 0);
      const perMm = scaleDpi / 25.4;
      const pixels = pts.map(({ x, y }) => {
        const px = Math.max(0, Math.min(canvas.width - 1, Math.round(x * perMm)));
        const py = Math.max(0, Math.min(canvas.height - 1, Math.round(y * perMm)));
        const d = ctx.getImageData(px, py, 1, 1).data;
        return [d[0], d[1], d[2]] as [number, number, number];
      });
      return { width: canvas.width, height: canvas.height, pixels };
    },
    { src: dataUrl, pts: points, scaleDpi: dpi }
  );
}

function isRed(p: Rgb): boolean {
  return p[0] > 165 && p[1] < 135 && p[2] < 135;
}
function isWhite(p: Rgb): boolean {
  return p[0] > 215 && p[1] > 215 && p[2] > 215;
}
function isInk(p: Rgb): boolean {
  return Math.min(p[0], p[1], p[2]) < 190;
}

/** Build geometry probe points for a rendered sheet at the given physical DPI. */
function buildGeometryProbes(geom: GridGeometry) {
  const points: Array<{ kind: string; x: number; y: number }> = [];
  for (let r = 0; r < geom.rows; r++) {
    for (let c = 0; c < geom.cols; c++) {
      const center = cellPoint(geom, c, r);
      points.push({ kind: `image-${c}-${r}`, ...center });
      // Horizontal gap between cut cells (when the cut gap is positive).
      // Regular gaps (< 2.5 mm) draw ONE single centered dotted cut line in the middle;
      // wide gaps (>= 2.5 mm) draw two separate cut lines leaving white paper in the center.
      if (c > 0) {
        const prevCutRight = geom.cutX0 + (c - 1) * geom.pitchX + geom.cutW;
        const curCutLeft = geom.cutX0 + c * geom.pitchX;
        const cutGap = curCutLeft - prevCutRight;
        if (cutGap >= 2.5 - 1e-6) {
          points.push({
            kind: `hgap-${c}-${r}`,
            x: (prevCutRight + curCutLeft) / 2,
            y: geom.cutY0 + r * geom.pitchY + geom.cutH * 0.5,
          });
        } else if (cutGap > 0.2) {
          const midX = (prevCutRight + curCutLeft) / 2;
          const curImageLeft = geom.imageX0 + c * geom.pitchX;
          if (curImageLeft - midX >= 0.7) {
            points.push({
              kind: `hstrip-${c}-${r}`,
              x: (midX + curImageLeft) / 2,
              y: geom.imageY0 + r * geom.pitchY + geom.imageH * 0.5,
            });
          }
        }
      }
      // White safe-cut gutter between the cut line and the image border when
      // the gutter is visibly wider than the two stroke half-widths.
      if (geom.safe >= 1) {
        points.push({
          kind: `gutter-${c}-${r}`,
          x: geom.imageX0 + c * geom.pitchX - 0.75,
          y: geom.imageY0 + r * geom.pitchY + geom.imageH * 0.5,
        });
      }
    }
  }
  points.push({ kind: "margin-tl", x: 0.2, y: 0.2 });
  points.push({ kind: "margin-br", x: A6.w - 0.2, y: A6.h - 0.2 });
  points.push({ kind: "margin-top-center", x: A6.w / 2, y: 2 });

  // Scan each cell's top dotted cut line across a short stretch (inner rows share one centered line).
  const scans: Array<{ kind: string; points: Array<{ x: number; y: number }> }> = [];
  for (let r = 0; r < geom.rows; r++) {
    for (let c = 0; c < geom.cols; c++) {
      const xStart = geom.cutX0 + c * geom.pitchX + 0.5;
      const xEnd = xStart + Math.min(2.5, geom.cutW * 0.4);
      const cy =
        r > 0
          ? geom.cutY0 + (r - 1) * geom.pitchY + geom.cutH + (geom.pitchY - geom.cutH) / 2
          : geom.cutY0;
      const scan: Array<{ x: number; y: number }> = [];
      for (let x = xStart; x <= xEnd + 0.001; x += 0.2) {
        for (let d = -0.18; d <= 0.181; d += 0.06) {
          scan.push({ x, y: cy + d });
        }
      }
      scans.push({ kind: `cut-${c}-${r}`, points: scan });
      if (c > 0) {
        const prevCutRight = geom.cutX0 + (c - 1) * geom.pitchX + geom.cutW;
        const curCutLeft = geom.cutX0 + c * geom.pitchX;
        const cutGap = curCutLeft - prevCutRight;
        if (cutGap > 0.2 && cutGap < 2.5 - 1e-6) {
          const cx = (prevCutRight + curCutLeft) / 2;
          const yStart = geom.cutY0 + r * geom.pitchY + 0.5;
          const yEnd = yStart + Math.min(2.5, geom.cutH * 0.4);
          const vscan: Array<{ x: number; y: number }> = [];
          for (let y = yStart; y <= yEnd + 0.001; y += 0.2) {
            for (let d = -0.18; d <= 0.181; d += 0.06) {
              vscan.push({ x: cx + d, y });
            }
          }
          scans.push({ kind: `cut-v-${c}-${r}`, points: vscan });
        }
      }
    }
  }
  return { points, scans };
}

function flattenProbes(raw: { points: Array<{ kind: string; x: number; y: number }>; scans: Array<{ kind: string; points: Array<{ x: number; y: number }> }> }) {
  const flat: Array<{ x: number; y: number }> = [];
  const pointRanges: Array<{ kind: string; start: number; end: number }> = [];
  for (const p of raw.points) {
    const start = flat.length;
    flat.push({ x: p.x, y: p.y });
    pointRanges.push({ kind: p.kind, start, end: flat.length });
  }
  const scanRanges: Array<{ kind: string; start: number; end: number }> = [];
  for (const scan of raw.scans) {
    const start = flat.length;
    flat.push(...scan.points);
    scanRanges.push({ kind: scan.kind, start, end: flat.length });
  }
  return { flat, pointRanges, scanRanges };
}

function assertSheetPixels(
  result: { pixels: Rgb[] },
  raw: ReturnType<typeof buildGeometryProbes>,
  flatInfo: ReturnType<typeof flattenProbes>,
  opts: { cutColor?: Rgb } = {}
) {
  for (const pr of flatInfo.pointRanges) {
    const pixel = result.pixels[pr.start];
    if (pr.kind.startsWith("image-")) {
      expect(isRed(pixel), `${pr.kind} should show red image pixels, got ${pixel}`).toBe(true);
    } else {
      expect(isWhite(pixel), `${pr.kind} should stay white paper/gutter, got ${pixel}`).toBe(true);
    }
  }
  for (const sr of flatInfo.scanRanges) {
    const pixels = result.pixels.slice(sr.start, sr.end);
    if (opts.cutColor) {
      const hasColor = pixels.some(
        (p) => p[0] > 150 && p[1] < 150 && p[2] < 150
      );
      expect(hasColor, `${sr.kind} should render colored cut line, got ${JSON.stringify(pixels)}`).toBe(true);
    } else {
      const hasInk = pixels.some(isInk);
      expect(hasInk, `${sr.kind} should contain a cut line stroke, got ${JSON.stringify(pixels)}`).toBe(true);
    }
  }
  expect(raw.points.length).toBeGreaterThan(0);
}

async function expectProofGeometry(
  page: Page,
  geom: GridGeometry,
  opts: { cutColor?: Rgb } = {}
) {
  const probes = buildGeometryProbes(geom);
  const flat = flattenProbes(probes);
  // Wait until the proof canvas has been redrawn to the expected geometry.
  await expect
    .poll(
      async () => {
        const res = await sampleCanvasPoints(page, flat.flat);
        const firstImage = flat.pointRanges.find((r) => r.kind === "image-0-0")!;
        return isRed(res.pixels[firstImage.start]);
      },
      { timeout: 10_000 }
    )
    .toBe(true);
  const res = await sampleCanvasPoints(page, flat.flat);
  assertSheetPixels(res, probes, flat, opts);
  return res;
}

function extractFirstJpeg(bytes: Uint8Array) {
  for (let start = 0; start + 3 < bytes.length; start++) {
    if (bytes[start] !== 0xff || bytes[start + 1] !== 0xd8 || bytes[start + 2] !== 0xff) {
      continue;
    }
    let p = start + 2;
    let width = 0;
    let height = 0;
    while (p + 3 < bytes.length) {
      if (bytes[p] !== 0xff) {
        p++;
        continue;
      }
      const marker = bytes[p + 1];
      if (marker === 0xff) {
        p++;
        continue;
      }
      if (marker === 0xd8) {
        p += 2;
        continue;
      }
      if (marker === 0xd9) break;
      if (marker >= 0xd0 && marker <= 0xd7) {
        p += 2;
        continue;
      }
      const len = (bytes[p + 2] << 8) | bytes[p + 3];
      if (len < 2 || p + 2 + len > bytes.length) break;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        height = (bytes[p + 5] << 8) | bytes[p + 6];
        width = (bytes[p + 7] << 8) | bytes[p + 8];
      }
      if (marker === 0xda) {
        let q = p + 2 + len;
        while (q + 1 < bytes.length) {
          if (bytes[q] === 0xff && bytes[q + 1] === 0xd9) {
            return {
              width: width,
              height: height,
              data: bytes.slice(start, q + 2),
            };
          }
          q++;
        }
        break;
      }
      p += 2 + len;
    }
  }
  return null;
}

async function waitForStoredPassportDraft(
  page: Page,
  predicate: (payload: Record<string, unknown>) => boolean
): Promise<void> {
  const deadline = Date.now() + 15_000;
  let lastPayload: Record<string, unknown> | null = null;
  while (Date.now() < deadline) {
    lastPayload = await page.evaluate(
      () =>
        new Promise<Record<string, unknown> | null>((resolve) => {
          const req = indexedDB.open("PhotoStudioDraftsDB");
          req.onerror = () => resolve(null);
          req.onsuccess = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains("workspace_drafts")) {
              db.close();
              resolve(null);
              return;
            }
            const tx = db.transaction("workspace_drafts", "readonly");
            const getReq = tx.objectStore("workspace_drafts").get("passport");
            getReq.onsuccess = () => {
              const rec = getReq.result as
                | { payload?: Record<string, unknown> }
                | undefined;
              db.close();
              resolve(rec?.payload ?? null);
            };
            getReq.onerror = () => {
              db.close();
              resolve(null);
            };
          };
        })
    );
    if (lastPayload && predicate(lastPayload)) return;
    await page.waitForTimeout(150);
  }
  throw new Error(
    `Timed out waiting for updated passport draft; last keys: ${
      lastPayload ? Object.keys(lastPayload).join(",") : "none"
    }`
  );
}

test("A6 8-up / compact 10-up geometry, safe-cut controls, undo/redo, draft persistence & reset", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await openPassportPreview(page);
  const preview = page.locator("#print-layout-component");

  // --- A6 Standard 8-up (unchanged 35×45 mm image, 4×2 grid) ---
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 35×45 mm");
  await expect(page.getByTestId("sheet-cut-size")).toHaveText("Final Scissors Cut Size 36×46 mm");
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 4×2 (8 photos)");
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 0.5 mm");
  await expect(page.getByTestId("cut-line-guide")).toContainText("single centered dotted line");
  await expect(page.getByTestId("cut-line-guide")).toContainText("1 mm outside each adjacent image");
  await expect(page.getByTestId("cut-line-guide")).toContainText("0.5 mm outside edge photos");
  await expect(page.getByText(/8 Photos · 300 DPI/i)).toBeVisible();
  const toggle = page.getByTestId("a6-layout-toggle");

  // --- Dynamic Safe Cut Margin range + explicit excessive-value validation ---
  await preview.getByRole("button", { name: /^Settings\b/i }).first().click();
  const standardSettings = page.getByRole("dialog", {
    name: "Sheet formatting and printer settings",
  });
  await expect(standardSettings.getByTestId("safe-cut-margin-range")).toContainText("0.25–0.5 mm");
  const standardMarginInput = standardSettings.getByRole("spinbutton", {
    name: "Safe Cut Margin mm",
  });
  await standardMarginInput.fill("5");
  await expect(standardSettings.getByTestId("safe-cut-margin-error")).toContainText(
    "maximum Safe Cut Margin of 0.5 mm"
  );
  await expect(standardSettings.getByTestId("safe-cut-margin-error")).toContainText(
    "clamped to 0.5 mm"
  );
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 0.5 mm");
  await standardMarginInput.fill("0.4");
  await expect(standardSettings.getByTestId("safe-cut-margin-error")).toHaveCount(0);
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 0.4 mm");
  await standardMarginInput.fill("0.5");
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 0.5 mm");

  await expect(toggle.getByRole("button", { name: "8 Photos", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expectProofGeometry(page, STANDARD_8);

  // --- Toggle to compact 10-up (5×2, recalculated 27.6×35.49 mm image) ---
  await toggle.getByRole("button", { name: "10 Photos", exact: true }).click();
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 5×2 (10 photos)");
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 27.6×35.49 mm");
  await expect(page.getByTestId("sheet-cut-size")).toHaveText("Final Scissors Cut Size 28.6×36.49 mm");
  await expect(page.getByText(/10 Photos · 300 DPI/i)).toBeVisible();
  await expect(toggle.getByRole("button", { name: "10 Photos", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expectProofGeometry(page, COMPACT_10_DEFAULT);

  // --- Undo / Redo restores the A6 layout mode ---
  await page.waitForTimeout(420);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 4×2 (8 photos)");
  await expect(page.getByText(/8 Photos · 300 DPI/i)).toBeVisible();
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 5×2 (10 photos)");
  await expect(page.getByText(/10 Photos · 300 DPI/i)).toBeVisible();

  // --- Safe Cut Margin 1.5 mm recalculates compact image & cut geometry ---
  await preview.getByRole("button", { name: /^Settings\b/i }).first().click();
  const settingsDialog = page.getByRole("dialog", {
    name: "Sheet formatting and printer settings",
  });
  await expect(settingsDialog).toBeVisible();
  await expect(settingsDialog.getByTestId("safe-cut-margin-range")).toContainText("0.25–5 mm");
  const safeMarginInput = settingsDialog.getByRole("spinbutton", {
    name: "Safe Cut Margin mm",
  });
  await safeMarginInput.fill("1.5");
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 1.5 mm");
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 26.4×33.94 mm");
  await expect(page.getByTestId("sheet-cut-size")).toHaveText("Final Scissors Cut Size 29.4×36.94 mm");
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 5×2 (10 photos)");
  await expect(page.getByTestId("cut-line-guide")).toContainText("1.5 mm outside the visible image");
  await expect(page.getByTestId("cut-line-guide")).toContainText("shared");
  await expectProofGeometry(page, COMPACT_10_MARGIN_1_5);
  // Undo / Redo restores the safe-cut margin too.
  await page.waitForTimeout(420);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 0.5 mm");
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 27.6×35.49 mm");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 1.5 mm");
  await expectProofGeometry(page, COMPACT_10_MARGIN_1_5);

  // --- Cut line color, thickness & Cut ON/OFF ---
  // Undo/redo clicked outside the popover, so reopen the sheet settings.
  await preview.getByRole("button", { name: /^Settings\b/i }).first().click();
  const cutColor = page
    .getByRole("dialog", { name: "Sheet formatting and printer settings" })
    .getByLabel("Cut line color");
  await cutColor.fill("#ff0000");
  await settingsDialog.getByLabel("Cut line thickness px").selectOption("3");
  await expect(settingsDialog.getByLabel("Cut line thickness px")).toHaveValue("3");
  await expectProofGeometry(page, COMPACT_10_MARGIN_1_5, { cutColor: [255, 0, 0] });
  const cutToggle = settingsDialog.getByRole("button", { name: /^Cut ON$/ });
  await cutToggle.click();
  await expect(settingsDialog.getByRole("button", { name: /^Cut OFF$/ })).toBeVisible();
  // With cut lines OFF the cut edge must be plain white paper.
  const probes = buildGeometryProbes(COMPACT_10_MARGIN_1_5);
  const flat = flattenProbes(probes);
  await expect
    .poll(
      async () => {
        const res = await sampleCanvasPoints(page, flat.flat);
        return flat.scanRanges.every((sr) =>
          res.pixels.slice(sr.start, sr.end).every((p) => Math.min(...p) > 210)
        );
      },
      { timeout: 10_000 }
    )
    .toBe(true);
  await settingsDialog.getByRole("button", { name: /^Cut OFF$/ }).click();
  await expect(settingsDialog.getByRole("button", { name: /^Cut ON$/ })).toBeVisible();
  await expectProofGeometry(page, COMPACT_10_MARGIN_1_5, { cutColor: [255, 0, 0] });

  // --- Save a custom sheet preset (controller + history + draft) ---
  await preview.getByRole("button", { name: "Paper Size" }).click();
  const sheetPanel = preview.getByTestId("sheet-manual-size");
  await expect(sheetPanel).toBeVisible();
  await sheetPanel.getByLabel("Custom preset name").fill("A6 Compact Saved");
  await sheetPanel.getByRole("button", { name: "Save Custom Preset" }).click();
  await expect(page.getByTestId("sheet-saved-notice")).toContainText("A6 Compact Saved");
  await expect(
    sheetPanel.getByLabel("Manual size preset").locator('option', { hasText: "A6 Compact Saved" })
  ).toHaveCount(1);

  // Draft autosave persists the mode, safe margin, cut-line style & saved preset.
  await waitForStoredPassportDraft(
    page,
    (p) =>
      p.a6LayoutMode === "compact10" &&
      p.safeCutMarginMm === 1.5 &&
      p.cutLineColor === "#ff0000" &&
      p.cutLineThicknessPx === 3 &&
      Array.isArray(p.customSheetPresets) &&
      (p.customSheetPresets as Array<{ name?: string }>).some(
        (preset) => preset.name === "A6 Compact Saved"
      )
  );
  await page.reload();
  const resume = page.getByRole("button", { name: /Resume Passport/i });
  await expect(resume).toBeVisible({ timeout: 15_000 });
  await resume.click();
  const previewCta = page.getByRole("button", { name: /2\. Print Preview/i }).first();
  await expect(previewCta).toBeVisible({ timeout: 20_000 });
  await previewCta.click();
  await expect(page.getByText(/A6 Landscape/i)).toBeVisible({ timeout: 45_000 });

  await expect(toggle.getByRole("button", { name: "10 Photos", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 5×2 (10 photos)");
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 1.5 mm");
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 26.4×33.94 mm");
  await expectProofGeometry(page, COMPACT_10_MARGIN_1_5, { cutColor: [255, 0, 0] });
  await preview.getByRole("button", { name: /^Settings\b/i }).first().click();
  const restoredDialog = page.getByRole("dialog", {
    name: "Sheet formatting and printer settings",
  });
  await expect(restoredDialog.getByRole("spinbutton", { name: "Safe Cut Margin mm" })).toHaveValue(
    "1.5"
  );
  await expect(restoredDialog.getByLabel("Cut line color")).toHaveValue("#ff0000");
  await expect(restoredDialog.getByLabel("Cut line thickness px")).toHaveValue("3");
  await preview.getByRole("button", { name: "Paper Size" }).click();
  await expect(
    preview
      .getByTestId("sheet-manual-size")
      .getByLabel("Manual size preset")
      .locator('option', { hasText: "A6 Compact Saved" })
  ).toHaveCount(1);

  // --- Global reset clears the mode, safe margin, cut style & saved presets ---
  await page.getByRole("button", { name: "Load a new photo" }).click();
  await expect(page.getByRole("button", { name: /1-Click Print Preview/i })).toHaveCount(0);
  await page.locator('input[type="file"]').first().setInputFiles("public/pwa-192x192.png");
  const ctaAgain = page.getByRole("button", { name: /1-Click Print Preview/i }).first();
  await expect(ctaAgain).toBeVisible({ timeout: 20_000 });
  await ctaAgain.click();
  await expect(page.getByText(/A6 Landscape/i)).toBeVisible({ timeout: 45_000 });
  await expect(toggle.getByRole("button", { name: "8 Photos", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 4×2 (8 photos)");
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 0.5 mm");
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 35×45 mm");
  await preview.getByRole("button", { name: /^Settings\b/i }).first().click();
  const resetDialog = page.getByRole("dialog", {
    name: "Sheet formatting and printer settings",
  });
  await expect(resetDialog.getByLabel("Cut line color")).toHaveValue("#475569");
  await expect(resetDialog.getByLabel("Cut line thickness px")).toHaveValue("2");
  await preview.getByRole("button", { name: "Paper Size" }).click();
  await expect(
    preview
      .getByTestId("sheet-manual-size")
      .getByLabel("Manual size preset")
      .locator('option', { hasText: "A6 Compact Saved" })
  ).toHaveCount(0);

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

test("Manual Size sheet paper: validation, aspect lock, presets, live preview, reset & undo", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await openPassportPreview(page);
  const preview = page.locator("#print-layout-component");
  await preview.getByRole("button", { name: "Paper Size" }).click();
  const panel = preview.getByTestId("sheet-manual-size");
  await expect(panel).toBeVisible();
  const widthInput = panel.getByRole("spinbutton", { name: "Custom paper width mm" });
  const heightInput = panel.getByRole("spinbutton", { name: "Custom paper height mm" });
  const presetSelect = panel.getByLabel("Manual size preset");
  await expect(widthInput).toHaveValue("148");
  await expect(heightInput).toHaveValue("105");
  await expect(page.getByTestId("manual-sheet-live-preview-text")).toContainText(
    "Paper 148 × 105 mm"
  );

  // Invalid dimensions: clear min/max errors and prevent saving while invalid.
  await widthInput.fill("49");
  await expect(page.getByTestId("sheet-width-error")).toContainText("at least 50 mm");
  await expect(panel.getByRole("button", { name: "Save Custom Preset" })).toBeDisabled();
  await widthInput.fill("421");
  await expect(page.getByTestId("sheet-width-error")).toContainText("cannot exceed 420 mm");
  await heightInput.fill("595");
  await expect(page.getByTestId("sheet-height-error")).toContainText("cannot exceed 594 mm");
  await widthInput.fill("120");
  await heightInput.fill("80");
  await expect(page.getByTestId("sheet-width-error")).toHaveCount(0);
  await expect(page.getByTestId("sheet-height-error")).toHaveCount(0);
  await expect(preview.getByText("Custom Landscape", { exact: true })).toBeVisible();
  await expect(preview.getByTestId("sheet-grid")).toHaveText("Grid Capacity 2×1 (2 photos)");
  await expect(page.getByTestId("manual-sheet-live-preview-text")).toContainText(
    "Paper 120 × 80 mm"
  );
  await expect(page.getByTestId("manual-sheet-live-preview-text")).toContainText("2 photo capacity");

  // Aspect-ratio lock keeps 120:80 ratio while editing either field.
  const aspectSwitch = panel.getByRole("switch", { name: "Lock aspect ratio" });
  await expect(aspectSwitch).toHaveAttribute("aria-checked", "false");
  await aspectSwitch.click();
  await expect(aspectSwitch).toHaveAttribute("aria-checked", "true");
  await widthInput.fill("150");
  await expect(heightInput).toHaveValue("100");
  await expect(page.getByTestId("manual-sheet-live-preview-text")).toContainText(
    "Paper 150 × 100 mm"
  );
  await heightInput.fill("50");
  await expect(widthInput).toHaveValue("75");
  await expect(page.getByTestId("manual-sheet-live-preview-text")).toContainText(
    "Paper 75 × 50 mm"
  );

  // Save custom preset, then apply it after changing dimensions.
  await heightInput.fill("50"); // already 50, keeps grid consistent
  await panel.getByLabel("Custom preset name").fill("Shop Card Sheet");
  await panel.getByRole("button", { name: "Save Custom Preset" }).click();
  await expect(page.getByTestId("sheet-saved-notice")).toContainText("Shop Card Sheet");
  await expect(presetSelect.locator('option', { hasText: "Shop Card Sheet" })).toHaveCount(1);
  await expect(presetSelect.locator('optgroup[label="Saved custom presets"]')).toContainText(
    "Shop Card Sheet"
  );

  // Undo/Redo snapshot covers saved custom sheet presets.
  await page.waitForTimeout(420);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(presetSelect.locator('option', { hasText: "Shop Card Sheet" })).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(presetSelect.locator('option', { hasText: "Shop Card Sheet" })).toHaveCount(1);

  await aspectSwitch.click(); // unlock
  await widthInput.fill("100");
  await heightInput.fill("80");
  await expect(page.getByTestId("manual-sheet-live-preview-text")).toContainText(
    "Paper 100 × 80 mm"
  );
  await presetSelect.selectOption({ label: "Shop Card Sheet" });
  await expect(widthInput).toHaveValue("75");
  await expect(heightInput).toHaveValue("50");
  await expect(page.getByTestId("manual-sheet-live-preview-text")).toContainText(
    "Paper 75 × 50 mm"
  );

  // Common preset switches to the mapped paper size.
  await presetSelect.selectOption("sheet-a4");
  await expect(panel).toBeHidden();
  await expect(preview.getByText("A4 Portrait", { exact: true })).toBeVisible();
  await expect(preview.getByTestId("sheet-grid")).toHaveText("Grid Capacity 5×6 (30 photos)");
  await expect(page.getByText(/30 Photos · 300 DPI/i)).toBeVisible();

  // Reset returns to A6 standard paper.
  await preview.getByRole("button", { name: "Paper Size" }).click();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(preview.getByText("A6 Landscape", { exact: true })).toBeVisible();
  await expect(preview.getByTestId("sheet-grid")).toHaveText("Grid Capacity 4×2 (8 photos)");

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

test("Manual Size photo: validation, aspect lock, saved preset apply & reset", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/?tool=passport");
  await page.locator('input[type="file"]').first().setInputFiles("public/pwa-192x192.png");
  await expect(page.getByRole("button", { name: /1-Click Print Preview/i }).first()).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole("button", { name: "Photo Size" }).click();
  const panel = page.getByTestId("photo-manual-size");
  await expect(panel).toBeVisible();
  const widthInput = panel.getByRole("spinbutton", { name: "Custom width mm" });
  const heightInput = panel.getByRole("spinbutton", { name: "Custom height mm" });
  const presetSelect = panel.getByLabel("Manual size preset");
  await expect(widthInput).toHaveValue("35");
  await expect(heightInput).toHaveValue("45");
  await expect(page.getByTestId("manual-photo-live-preview-text")).toContainText(
    "Target 35 × 45 mm"
  );

  // Min/max validation.
  await widthInput.fill("9");
  await expect(page.getByTestId("photo-width-error")).toContainText("at least 10 mm");
  await expect(panel.getByRole("button", { name: "Save Custom Preset" })).toBeDisabled();
  await heightInput.fill("301");
  await expect(page.getByTestId("photo-height-error")).toContainText("cannot exceed 300 mm");
  await widthInput.fill("50");
  await heightInput.fill("60");
  await expect(page.getByTestId("photo-width-error")).toHaveCount(0);
  await expect(page.getByTestId("photo-height-error")).toHaveCount(0);
  await expect(page.getByTestId("manual-photo-live-preview-text")).toContainText(
    "Target 50 × 60 mm"
  );
  await expect(page.getByLabel("Target Passport Size")).toHaveValue("custom");

  // Aspect lock updates the other dimension in both directions.
  const aspectSwitch = panel.getByRole("switch", { name: "Lock aspect ratio" });
  await aspectSwitch.click();
  await expect(aspectSwitch).toHaveAttribute("aria-checked", "true");
  await widthInput.fill("60");
  await expect(heightInput).toHaveValue("72");
  await expect(page.getByTestId("manual-photo-live-preview-text")).toContainText(
    "Target 60 × 72 mm"
  );
  await heightInput.fill("54");
  await expect(widthInput).toHaveValue("45");
  await expect(page.getByTestId("manual-photo-live-preview-text")).toContainText(
    "Target 45 × 54 mm"
  );
  await aspectSwitch.click(); // unlock

  // Save/apply custom preset.
  await widthInput.fill("40");
  await heightInput.fill("50");
  await panel.getByLabel("Custom preset name").fill("Visa 40x50");
  await panel.getByRole("button", { name: "Save Custom Preset" }).click();
  await expect(page.getByTestId("photo-saved-notice")).toContainText("Visa 40x50");
  await expect(presetSelect.locator('option', { hasText: "Visa 40x50" })).toHaveCount(1);
  await widthInput.fill("30");
  await heightInput.fill("40");
  await expect(page.getByTestId("manual-photo-live-preview-text")).toContainText(
    "Target 30 × 40 mm"
  );
  await presetSelect.selectOption({ label: "Visa 40x50" });
  await expect(widthInput).toHaveValue("40");
  await expect(heightInput).toHaveValue("50");
  await expect(page.getByTestId("manual-photo-live-preview-text")).toContainText(
    "Target 40 × 50 mm"
  );

  // Common preset applies mapped target size.
  await presetSelect.selectOption("photo-us-passport");
  await expect(page.getByLabel("Target Passport Size")).toHaveValue("us-passport");
  await expect(widthInput).not.toHaveValue("40");

  // Reset restores legacy 35×45 mm default.
  await panel.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(widthInput).toHaveValue("35");
  await expect(heightInput).toHaveValue("45");
  await expect(page.getByLabel("Target Passport Size")).toHaveValue("india-passport");
  await expect(page.getByTestId("manual-photo-live-preview-text")).toContainText(
    "Target 35 × 45 mm"
  );

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

test("compact 10-up copies, even split, quick crop, multi-sheet pagination and PDF/PNG/print geometry", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.route("**/api/print/printers", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: STUB_UNSUPPORTED_PRINTERS,
    })
  );

  await openPassportPreview(page);
  const preview = page.locator("#print-layout-component");
  const toggle = page.getByTestId("a6-layout-toggle");
  await toggle.getByRole("button", { name: "10 Photos", exact: true }).click();
  await expect(page.getByText(/10 Photos · 300 DPI/i)).toBeVisible();
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 5×2 (10 photos)");

  // Quick-crop modal follows compact capacity: 5+5 split, 5 Pcs & Max (10) options.
  await preview.locator('input[type="file"]').setInputFiles("public/pwa-192x192.png");
  const quickDialog = page.getByRole("dialog", { name: /Crop and add photo to print sheet/i });
  await expect(quickDialog).toBeVisible({ timeout: 10_000 });
  await expect(quickDialog.getByRole("button", { name: /Auto Split 5\+5/ })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(quickDialog.getByRole("button", { name: "5 Pcs", exact: true })).toBeVisible();
  await expect(quickDialog.getByRole("button", { name: "Max (10)", exact: true })).toBeVisible();
  await quickDialog.getByRole("button", { name: /Add to Sheet/i }).click();
  await expect(page.getByText(/10 Photos \(2 sets\)/i)).toBeVisible({ timeout: 15_000 });

  // 10 slots fit on one sheet in compact 10-up.
  await expect(preview.getByRole("button", { name: "Download PDF", exact: true })).toBeVisible();
  await expect(preview.getByRole("button", { name: /Download 2-Page PDF/i })).toHaveCount(0);
  await expect(preview.getByText(/Sheet 1\/2/)).toHaveCount(0);

  // 11 copies paginate to 2 sheets in compact 10-up.
  await page.getByRole("button", { name: "Increase Photo B copies" }).click();
  await expect(page.getByText(/11 Photos \(2 sets\)/i)).toBeVisible();
  await expect(preview.getByText("Sheet 1/2")).toBeVisible();
  await expect(preview.getByRole("button", { name: "Download 2-Page PDF" })).toBeVisible();
  await expect(preview.getByRole("button", { name: "Print 2 Sheets" })).toBeVisible();
  await preview.getByRole("button", { name: "Next sheet" }).click();
  await expect(preview.getByText("Sheet 2/2")).toBeVisible();
  await preview.getByRole("button", { name: "Previous sheet" }).click();
  await expect(preview.getByText("Sheet 1/2")).toBeVisible();

  // Back to 10 copies = one sheet, then Even Split restores 5+5 after manual edit.
  await page.getByRole("button", { name: "Decrease Photo B copies" }).click();
  await expect(page.getByText(/10 Photos \(2 sets\)/i)).toBeVisible();
  await expect(preview.getByRole("button", { name: "Download PDF", exact: true })).toBeVisible();
  await expect(preview.getByText(/Sheet 1\/2/)).toHaveCount(0);
  await page.getByRole("button", { name: "Decrease Photo B copies" }).click();
  await expect(page.getByText(/9 Photos \(2 sets\)/i)).toBeVisible();
  await preview.getByRole("button", { name: /Even Split \(10\)/ }).click();
  await expect(page.getByText(/10 Photos \(2 sets\)/i)).toBeVisible();

  // Proof canvas, exported PDF & print-modal PNG all share compact 10-up geometry.
  await expectProofGeometry(page, COMPACT_10_DEFAULT);

  const downloadPromise = page.waitForEvent("download");
  await preview.getByRole("button", { name: "Download PDF", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain("PassportSheet_A6_10photos");
  const pdfPath = await download.path();
  expect(pdfPath).toBeTruthy();
  const pdfBytes = fs.readFileSync(pdfPath!);
  const pdfDoc = await PDFDocument.load(pdfBytes);
  expect(pdfDoc.getPageCount()).toBe(1);
  const pdfPage = pdfDoc.getPage(0);
  expect(pdfPage.getWidth()).toBeCloseTo((A6.w * 72) / 25.4, 1);
  expect(pdfPage.getHeight()).toBeCloseTo((A6.h * 72) / 25.4, 1);
  const pdfJpeg = extractFirstJpeg(pdfBytes);
  expect(pdfJpeg, "PDF should embed the rendered print sheet JPEG").toBeTruthy();
  expect(pdfJpeg!.width).toBe(1748);
  expect(pdfJpeg!.height).toBe(1240);
  const pdfProbes = buildGeometryProbes(COMPACT_10_DEFAULT);
  const pdfFlat = flattenProbes(pdfProbes);
  const pdfJpegUrl = `data:image/jpeg;base64,${Buffer.from(pdfJpeg!.data).toString("base64")}`;
  const pdfPixels = await sampleDataUrlImagePoints(page, pdfJpegUrl, pdfFlat.flat, EXPORT_DPI);
  assertSheetPixels(pdfPixels, pdfProbes, pdfFlat);

  // Print Now prepares 300-DPI PNG pages for both native & browser print.
  await preview.getByRole("button", { name: /^Print Now$/ }).click();
  const printModal = page.getByRole("dialog", { name: /Print Studio/i });
  await expect(printModal).toBeVisible({ timeout: 15_000 });
  const modalImg = printModal.locator('[data-testid="print-studio-preview-sheet"] img');
  await expect
    .poll(async () =>
      modalImg.evaluate((el) => {
        const img = el as HTMLImageElement;
        return { w: img.naturalWidth, h: img.naturalHeight };
      })
    )
    .toEqual({ w: 1748, h: 1240 });
  const modalSrc = await modalImg.getAttribute("src");
  expect(modalSrc).toMatch(/^data:image\/png;base64,/);
  const modalPixels = await sampleDataUrlImagePoints(page, modalSrc!, pdfFlat.flat, EXPORT_DPI);
  assertSheetPixels(modalPixels, pdfProbes, pdfFlat);
  await expect(printModal.getByRole("button", { name: /Print via Browser/i })).toBeVisible();
  await printModal.getByRole("button", { name: "Close Print Studio" }).click();
  await expect(printModal).toBeHidden();

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

test("Manual Photo Size across A6 Standard/Compact transitions: capacity, copies, disabled reason & export", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await openPassportPreview(page);
  const preview = page.locator("#print-layout-component");
  const toggle = page.getByTestId("a6-layout-toggle");
  const headerManualBtn = page
    .locator("header:visible")
    .first()
    .getByRole("button", { name: "Photo Size", exact: true });
  await headerManualBtn.click();
  const panel = page.getByTestId("photo-manual-size");
  await expect(panel).toBeVisible();
  const widthInput = panel.getByRole("spinbutton", { name: "Custom width mm" });
  const heightInput = panel.getByRole("spinbutton", { name: "Custom height mm" });
  const presetSelect = panel.getByLabel("Manual size preset");

  // Standard 8-up keeps explicit 50×70 mm and shrinks capacity to 2×1 = 2.
  await widthInput.fill("50");
  await heightInput.fill("70");
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 50×70 mm");
  await expect(page.getByTestId("sheet-cut-size")).toHaveText("Final Scissors Cut Size 51×71 mm");
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 2×1 (2 photos)");
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 0.5 mm");
  await expect(page.getByText(/2 Photos · 300 DPI/i)).toBeVisible();

  // Compact 10-up supports 50×70 via aspect-preserving recalculation and refills 2 → 10.
  await headerManualBtn.click();
  await toggle.getByRole("button", { name: "10 Photos", exact: true }).click();
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 5×2 (10 photos)");
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 27.6×38.64 mm");
  await expect(page.getByTestId("sheet-cut-size")).toHaveText(
    "Final Scissors Cut Size 28.6×39.64 mm"
  );
  await expect(page.getByText(/10 Photos · 300 DPI/i)).toBeVisible();

  // Extreme manual 15×80 mm while Compact is active: compact becomes unsupported,
  // auto-falls back to Standard 8-up, keeps explicit image size, recalculates to
  // 8×1 capacity and rebalances copies 10 → 8 with a visible disabled reason.
  await headerManualBtn.click();
  await widthInput.fill("15");
  await heightInput.fill("80");
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 15×80 mm");
  await expect(page.getByTestId("sheet-cut-size")).toHaveText(
    "Final Scissors Cut Size 16×81 mm"
  );
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 8×1 (8 photos)");
  await expect(page.getByTestId("sheet-safe-cut-margin")).toHaveText("Safe Cut Margin 0.5 mm");
  await expect(page.getByText(/8 Photos · 300 DPI/i)).toBeVisible();
  await expect(toggle.getByRole("button", { name: "8 Photos", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  const compactBtn = toggle.getByRole("button", { name: "10 Photos", exact: true });
  await expect(compactBtn).toBeDisabled();
  await expect(page.getByTestId("a6-compact-unsupported-reason")).toContainText(
    "10 Photos unavailable for 15 × 80 mm"
  );

  // Export stays consistent with the fallback Standard geometry/capacity.
  await headerManualBtn.click();
  const downloadPromise = page.waitForEvent("download");
  await preview.getByRole("button", { name: "Download PDF", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain("PassportSheet_A6_8photos");
  const pdfBytes = fs.readFileSync((await download.path())!);
  const pdfDoc = await PDFDocument.load(pdfBytes);
  expect(pdfDoc.getPageCount()).toBe(1);

  // Restore 35×45 mm: compact is re-enabled and switching to 10-up refills 8 → 10.
  await headerManualBtn.click();
  await presetSelect.selectOption("photo-india-passport");
  await expect(page.getByTestId("sheet-image-size")).toHaveText("Visible Image Size 35×45 mm");
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 4×2 (8 photos)");
  await expect(compactBtn).toBeEnabled();
  await headerManualBtn.click();
  await compactBtn.click();
  await expect(page.getByTestId("sheet-grid")).toHaveText("Grid Capacity 5×2 (10 photos)");
  await expect(page.getByText(/10 Photos · 300 DPI/i)).toBeVisible();

  const real = errors.filter(
    (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
  );
  expect(real).toEqual([]);
});

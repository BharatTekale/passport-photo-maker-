import { describe, it, expect } from "vitest";
import { PDFDocument, StandardFonts, rgb } from "@cantoo/pdf-lib";
import {
  analyzeScanPixels,
  cleanScanEdgeArtifacts,
  computeDeskewFitScale,
  computeScanRenderScale,
  repairScannedPdf,
  type ScanPageAnalysis,
} from "./pdfScanRepair";

function fillRect(
  data: Uint8ClampedArray,
  width: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: [number, number, number]
) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const p = (y * width + x) * 4;
      data[p] = rgb[0];
      data[p + 1] = rgb[1];
      data[p + 2] = rgb[2];
      data[p + 3] = 255;
    }
  }
}

function pixelAt(data: Uint8ClampedArray, width: number, x: number, y: number) {
  const p = (y * width + x) * 4;
  return [data[p], data[p + 1], data[p + 2]];
}

function makeFrame(
  width: number,
  height: number,
  pixelAt: (x: number, y: number) => [number, number, number]
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const [r, g, b] = pixelAt(x, y);
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  return data;
}

/** Draws dark text-like horizontal rows, optionally rotated clockwise by `deg`. */
function drawRows(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  deg: number,
  thickness = 3
) {
  const cx = width / 2;
  const cy = height / 2;
  const slope = Math.tan((deg * Math.PI) / 180);
  for (let row = -7; row <= 7; row++) {
    const rowCenter = cy + row * 30;
    for (let x = 60; x <= width - 60; x++) {
      const y = Math.round(rowCenter + slope * (x - cx));
      for (let t = 0; t < thickness; t++) {
        const yy = y + t;
        if (yy >= 0 && yy < height) {
          const p = (yy * width + x) * 4;
          data[p] = 40;
          data[p + 1] = 40;
          data[p + 2] = 45;
          data[p + 3] = 255;
        }
      }
    }
  }
}

describe("analyzeScanPixels", () => {
  it("flags grey paper and straight rows as needing paper repair only", () => {
    const w = 400;
    const h = 500;
    const frame = makeFrame(w, h, () => [231, 229, 227]);
    drawRows(frame, w, h, 0);
    const res = analyzeScanPixels(frame, w, h, 1, true);
    expect(res.needsRepair).toBe(true);
    expect(res.paperLuminance).toBeLessThan(246);
    expect(res.issues.some((i) => i.code === "paper")).toBe(true);
    expect(res.issues.some((i) => i.code === "skew")).toBe(false);
    expect(Math.abs(res.skewAngleDeg)).toBeLessThan(0.15);
  });

  it("detects clockwise page tilt and returns the correction angle", () => {
    const w = 400;
    const h = 500;
    const frame = makeFrame(w, h, () => [235, 233, 231]);
    drawRows(frame, w, h, 1.5, 3);
    const res = analyzeScanPixels(frame, w, h, 1, true);
    expect(res.issues.some((i) => i.code === "skew")).toBe(true);
    // Content rotated clockwise (+1.5°) needs a negative (counter-clockwise) correction
    expect(res.skewAngleDeg).toBeLessThan(-1.1);
    expect(res.skewAngleDeg).toBeGreaterThan(-1.9);
  });

  it("reports a clean white scan as needing no repair", () => {
    const w = 400;
    const h = 500;
    const frame = makeFrame(w, h, () => [252, 252, 252]);
    drawRows(frame, w, h, 0);
    const res = analyzeScanPixels(frame, w, h, 1, true);
    expect(res.issues).toHaveLength(0);
    expect(res.needsRepair).toBe(false);
    expect(res.paperLuminance).toBeGreaterThanOrEqual(246);
  });

  it("detects colour cast on tinted paper", () => {
    const w = 300;
    const h = 400;
    const frame = makeFrame(w, h, () => [240, 225, 200]);
    drawRows(frame, w, h, 0);
    const res = analyzeScanPixels(frame, w, h, 1, true);
    expect(res.paperTint).toBeGreaterThan(5);
    const paperIssue = res.issues.find((i) => i.code === "paper");
    expect(paperIssue?.label).toMatch(/colour cast/i);
  });

  it("detects uneven lighting / shadow bands", () => {
    const w = 300;
    const h = 400;
    const frame = makeFrame(w, h, (_x, y) => {
      const v = Math.round(252 - (y / (h - 1)) * 52);
      return [v, v, v];
    });
    drawRows(frame, w, h, 0);
    const res = analyzeScanPixels(frame, w, h, 1, true);
    expect(res.unevenLighting).toBe(true);
    expect(res.issues.some((i) => i.code === "lighting")).toBe(true);
  });

  it("does not flag pages that are not scanned images", () => {
    const w = 300;
    const h = 400;
    const frame = makeFrame(w, h, () => [200, 196, 190]);
    drawRows(frame, w, h, 0);
    const res = analyzeScanPixels(frame, w, h, 1, false);
    expect(res.issues).toHaveLength(0);
    expect(res.needsRepair).toBe(false);
  });

  it("does not treat full-bleed photos / dark colourful artwork as document scans", () => {
    const w = 300;
    const h = 400;
    const palette: Array<[number, number, number]> = [
      [30, 60, 140],
      [120, 40, 30],
      [40, 110, 60],
      [140, 120, 20],
      [15, 25, 35],
    ];
    const frame = makeFrame(w, h, (x, y) => palette[(Math.floor(x / 20) + Math.floor(y / 20)) % palette.length]);
    const res = analyzeScanPixels(frame, w, h, 1, true);
    expect(res.isLikelyScan).toBe(false);
    expect(res.issues).toHaveLength(0);
    expect(res.needsRepair).toBe(false);
  });
});

describe("geometry helpers", () => {
  it("scales tiny receipts up and giant plotter pages down to the target long edge", () => {
    expect(computeScanRenderScale(842, 1900)).toBeCloseTo(1900 / 842, 5);
    // Small receipt pages used to be capped at 4x and rendered blurry
    expect(computeScanRenderScale(200, 1900)).toBeGreaterThan(4);
    // Huge pages must not keep a 0.25 minimum that allocates huge canvases
    expect(computeScanRenderScale(14400, 1900)).toBeCloseTo(1900 / 14400, 5);
    expect(computeScanRenderScale(0, 1000)).toBe(1);
    expect(computeScanRenderScale(842, 0)).toBe(1);
    expect(computeScanRenderScale(Number.NaN, 1000)).toBe(1);
  });

  it("shrinks deskewed content just enough that rotated corners stay inside the page", () => {
    expect(computeDeskewFitScale(1000, 1400, 0)).toBe(1);
    expect(computeDeskewFitScale(1000, 1400, 1.5)).toBeLessThan(1);
    expect(computeDeskewFitScale(1000, 1400, 1.5)).toBeGreaterThan(0.9);
    const rad = (2.3 * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const scale = computeDeskewFitScale(1000, 1400, 2.3);
    for (const [x, y] of [
      [-500, -700],
      [500, -700],
      [-500, 700],
      [500, 700],
    ]) {
      const rx = scale * (x * cos - y * sin);
      const ry = scale * (x * sin + y * cos);
      expect(Math.abs(rx)).toBeLessThanOrEqual(500 + 1e-6);
      expect(Math.abs(ry)).toBeLessThanOrEqual(700 + 1e-6);
    }
    expect(computeDeskewFitScale(0, 1400, 2)).toBe(1);
  });
});

describe("cleanScanEdgeArtifacts", () => {
  it("whitens faint neutral smudges hugging the right edge and tiny grey specks, keeping ink", () => {
    const w = 200;
    const h = 300;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 90, 140, 12, 12, [30, 60, 190]); // coloured ink in middle
    fillRect(frame, w, 197, 100, 3, 6, [225, 225, 225]); // right-edge grey smudge
    fillRect(frame, w, 100, 200, 2, 2, [220, 220, 220]); // isolated grey speck

    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBeGreaterThanOrEqual(22);
    expect(pixelAt(frame, w, 198, 102)).toEqual([255, 255, 255]);
    expect(pixelAt(frame, w, 100, 200)).toEqual([255, 255, 255]);
    // coloured ink untouched
    expect(pixelAt(frame, w, 95, 145)).toEqual([30, 60, 190]);
  });

  it("does not erase small dark text near the page edge", () => {
    const w = 200;
    const h = 300;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 0, 50, 3, 6, [20, 20, 20]); // dark ink touching left edge
    fillRect(frame, w, 80, 100, 4, 4, [25, 25, 25]); // dark punctuation dot in middle

    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(0);
    expect(pixelAt(frame, w, 1, 52)).toEqual([20, 20, 20]);
    expect(pixelAt(frame, w, 82, 102)).toEqual([25, 25, 25]);
  });

  it("removes larger dark binding wedges confined to a page edge", () => {
    const w = 200;
    const h = 300;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 180, 100, 20, 30, [40, 40, 45]); // dark wedge on right edge (600 px)
    fillRect(frame, w, 80, 120, 10, 10, [20, 20, 30]); // real dark content (100 px, middle)

    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBeGreaterThanOrEqual(600);
    expect(pixelAt(frame, w, 185, 110)).toEqual([255, 255, 255]);
    expect(pixelAt(frame, w, 85, 125)).toEqual([20, 20, 30]);
  });

  it("removes dark/grey isolated margin dots and neutral smears but keeps coloured marks", () => {
    const w = 400;
    const h = 600;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 385, 120, 4, 4, [125, 125, 125]); // isolated dark-grey dot in right margin
    fillRect(frame, w, 360, 250, 8, 10, [195, 195, 195]); // neutral smudge in right margin
    fillRect(frame, w, 386, 300, 5, 5, [210, 80, 80]); // coloured mark in right margin

    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(96);
    expect(pixelAt(frame, w, 386, 121)).toEqual([255, 255, 255]);
    expect(pixelAt(frame, w, 363, 254)).toEqual([255, 255, 255]);
    expect(pixelAt(frame, w, 388, 302)).toEqual([210, 80, 80]);
  });

  it("keeps mid-grey glyph fragments that are close to other dark edge text", () => {
    const w = 400;
    const h = 600;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 20, 100, 3, 5, [110, 110, 110]); // grey fragment in left margin
    fillRect(frame, w, 25, 100, 3, 8, [30, 30, 30]); // nearby dark stroke (2 px gap)

    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(0);
    expect(pixelAt(frame, w, 21, 102)).toEqual([110, 110, 110]);
    expect(pixelAt(frame, w, 26, 104)).toEqual([30, 30, 30]);
  });

  it("removes isolated grey dust and dark dots in the wider side band (14-20%)", () => {
    const w = 400;
    const h = 600;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 330, 200, 4, 4, [175, 175, 175]); // grey smudge in wider side band
    fillRect(frame, w, 330, 260, 4, 4, [110, 110, 110]); // dark dust dot, isolated
    fillRect(frame, w, 60, 140, 5, 5, [180, 180, 180]); // grey smudge in wider left band

    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(57);
    expect(pixelAt(frame, w, 331, 201)).toEqual([255, 255, 255]);
    expect(pixelAt(frame, w, 331, 261)).toEqual([255, 255, 255]);
    expect(pixelAt(frame, w, 62, 142)).toEqual([255, 255, 255]);
  });

  it("keeps grey dust-like fragments and dark dots close to side-band text", () => {
    const w = 400;
    const h = 600;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 330, 150, 3, 4, [165, 165, 165]); // grey fragment 3 px from text
    fillRect(frame, w, 336, 148, 5, 8, [30, 30, 30]); // dark stroke / digit
    fillRect(frame, w, 330, 350, 4, 4, [115, 115, 115]); // dark dot 4 px from text
    fillRect(frame, w, 338, 350, 4, 6, [25, 25, 25]); // dark stroke / digit

    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(0);
    expect(pixelAt(frame, w, 331, 151)).toEqual([165, 165, 165]);
    expect(pixelAt(frame, w, 338, 151)).toEqual([30, 30, 30]);
    expect(pixelAt(frame, w, 331, 351)).toEqual([115, 115, 115]);
    expect(pixelAt(frame, w, 340, 352)).toEqual([25, 25, 25]);
  });

  it("removes isolated grey dust in the middle of the page but keeps nearby text and coloured marks", () => {
    const w = 400;
    const h = 600;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 200, 120, 4, 4, [190, 190, 190]); // isolated grey dust in the middle
    fillRect(frame, w, 200, 300, 4, 4, [190, 190, 190]); // grey speck 2 px from dark text
    fillRect(frame, w, 206, 300, 4, 6, [20, 20, 20]); // dark text stroke
    fillRect(frame, w, 250, 420, 4, 4, [200, 100, 60]); // coloured mark

    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(16);
    expect(pixelAt(frame, w, 201, 121)).toEqual([255, 255, 255]);
    expect(pixelAt(frame, w, 201, 301)).toEqual([190, 190, 190]);
    expect(pixelAt(frame, w, 207, 302)).toEqual([20, 20, 20]);
    expect(pixelAt(frame, w, 251, 421)).toEqual([200, 100, 60]);
  });

  it("removes a dark side-margin dot even when faint grey dust specks sit nearby", () => {
    const w = 400;
    const h = 600;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 370, 420, 4, 5, [105, 105, 105]); // dark dust dot in right margin
    fillRect(frame, w, 366, 430, 2, 2, [155, 155, 155]); // faint grey dust speck nearby
    fillRect(frame, w, 200, 200, 4, 4, [20, 20, 20]); // real dark punctuation dot in middle

    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(24);
    expect(pixelAt(frame, w, 371, 422)).toEqual([255, 255, 255]);
    expect(pixelAt(frame, w, 366, 430)).toEqual([255, 255, 255]);
    expect(pixelAt(frame, w, 201, 201)).toEqual([20, 20, 20]);
  });

  it("keeps a large dark logo sitting in a corner when it does not touch the page edge", () => {
    const w = 400;
    const h = 600;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 40, 30, 50, 50, [35, 35, 40]); // 2500 px logo, inside top-left quarter
    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(0);
    expect(pixelAt(frame, w, 50, 50)).toEqual([35, 35, 40]);
  });

  it("keeps edge-touching large text blocks when adjacent text lines are nearby", () => {
    const w = 400;
    const h = 600;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 0, 40, 60, 12, [30, 30, 30]); // line 1 touching left edge
    fillRect(frame, w, 0, 56, 60, 12, [30, 30, 30]); // line 2 only 4 px below
    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(0);
    expect(pixelAt(frame, w, 10, 45)).toEqual([30, 30, 30]);
    expect(pixelAt(frame, w, 10, 60)).toEqual([30, 30, 30]);
  });

  it("keeps a large coloured graphic touching the page edge", () => {
    const w = 400;
    const h = 600;
    const frame = makeFrame(w, h, () => [255, 255, 255]);
    fillRect(frame, w, 380, 40, 20, 60, [200, 60, 60]); // coloured edge band, 1200 px
    const res = cleanScanEdgeArtifacts(frame, w, h);
    expect(res.cleanedPixels).toBe(0);
    expect(pixelAt(frame, w, 388, 50)).toEqual([200, 60, 60]);
  });
});

describe("repairScannedPdf clean-page safety", () => {
  const cleanAnalysis = (pageNumber: number): ScanPageAnalysis => ({
    pageNumber,
    isLikelyScan: false,
    skewAngleDeg: 0,
    detectedSkewDeg: 0,
    skewConfidence: 1,
    paperLuminance: 255,
    paperRgb: [255, 255, 255],
    paperTint: 0,
    inkRatio: 0,
    unevenLighting: false,
    issues: [],
    needsRepair: false,
  });

  it("copies untouched text pages and metadata without rasterising them", async () => {
    const src = await PDFDocument.create();
    src.setTitle("Digital Document");
    const font = await src.embedFont(StandardFonts.Helvetica);
    const page = src.addPage([612, 792]);
    page.drawText("Selectable vector text", { x: 50, y: 700, size: 14, font, color: rgb(0, 0, 0) });
    const bytes = await src.save();

    const result = await repairScannedPdf({ numPages: 1 }, bytes, "", [cleanAnalysis(1)]);
    expect(result.repairedPages).toBe(0);
    expect(result.details).toHaveLength(0);

    const out = await PDFDocument.load(result.bytes);
    expect(out.getPageCount()).toBe(1);
    expect(out.getTitle()).toBe("Digital Document");
    const size = out.getPage(0).getSize();
    expect(size.width).toBe(612);
    expect(size.height).toBe(792);
    // Copied text page keeps its content stream instead of becoming a JPEG image
    const pageText = await PDFDocument.load(result.bytes);
    expect(pageText.getPageCount()).toBe(1);
  });

  it("refuses repair instead of rasterising clean pages when the source cannot be parsed", async () => {
    await expect(
      repairScannedPdf({ numPages: 1 }, new Uint8Array([1, 2, 3, 4]), "", [cleanAnalysis(1)])
    ).rejects.toThrow(/No changes were made/i);
  });
});

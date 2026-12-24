/**
 * One-click scanned-PDF repair engine.
 *
 * Detects common scanner/phone-photo defects on image-only PDF pages and fixes them
 * locally in the browser:
 *   - page tilt / skew (projection-profile angle search)
 *   - grey / tinted paper (per-channel illumination flattening + white balance)
 *   - uneven lighting, wrinkles & shadow bands (background diffusion + levels)
 *   - small dark page-edge / binding artifacts touching the border
 *
 * All detection helpers are pure (operate on RGBA buffers) so they can be unit-tested
 * in Node, while the canvas/PDF helpers run only in the browser.
 */

import { PDFDocument } from "@cantoo/pdf-lib";

export type ScanIssueCode = "skew" | "paper" | "lighting";

export interface ScanIssue {
  code: ScanIssueCode;
  label: string;
}

export interface ScanPageAnalysis {
  pageNumber: number;
  /** True when the page has little/no selectable text (image-only scan). */
  isLikelyScan: boolean;
  /** Signed correction angle in degrees (apply as canvas rotate(angle)). */
  skewAngleDeg: number;
  detectedSkewDeg: number;
  skewConfidence: number;
  paperLuminance: number;
  paperRgb: [number, number, number];
  paperTint: number;
  inkRatio: number;
  unevenLighting: boolean;
  issues: ScanIssue[];
  needsRepair: boolean;
}

export interface RepairScanCanvasResult {
  canvas: HTMLCanvasElement;
  borderCleanedPixels: number;
}

export interface ScanRepairPageDetail {
  pageNumber: number;
  skewAngleDeg: number;
  paperLuminance: number;
  borderCleanedPixels: number;
  issues: ScanIssue[];
}

export interface ScanRepairPdfResult {
  bytes: Uint8Array;
  repairedPages: number;
  details: ScanRepairPageDetail[];
}

const clampByte = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Returns the value at cumulative fraction q (0..1) from a 256-bin luminance histogram. */
function histogramPercentile(hist: Uint32Array, total: number, q: number): number {
  if (total <= 0) return 255;
  const target = q * total;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return 255;
}

/**
 * Pure scan-defect analysis on a downscaled RGBA frame.
 * Detects paper brightness/tint, shadows, ink ratio and page tilt.
 */
export function analyzeScanPixels(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  pageNumber = 1,
  isLikelyScan = true
): ScanPageAnalysis {
  const total = width * height;
  const lum = new Uint8Array(total);
  const hist = new Uint32Array(256);
  let brightNeutralPixels = 0;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    lum[i] = l;
    hist[l]++;
    // Paper pixels are bright and low-saturation. Full-page photos/artwork
    // have very little of this and must never be "repaired" as documents.
    if (l >= 150 && Math.max(r, g, b) - Math.min(r, g, b) <= 50) {
      brightNeutralPixels++;
    }
  }

  const paperLuminance = histogramPercentile(hist, total, 0.6);
  const brightNeutralRatio = total > 0 ? brightNeutralPixels / total : 0;
  const looksLikePaperDocument = brightNeutralRatio >= 0.25 && paperLuminance >= 120;

  // Paper colour: average of clearly-paper pixels (ignores dark ink and deep shadows)
  let pr = 0;
  let pg = 0;
  let pb = 0;
  let paperCount = 0;
  for (let i = 0; i < total; i++) {
    if (lum[i] >= paperLuminance) {
      const p = i * 4;
      pr += rgba[p];
      pg += rgba[p + 1];
      pb += rgba[p + 2];
      paperCount++;
    }
  }
  const paperRgb: [number, number, number] =
    paperCount > 0
      ? [Math.round(pr / paperCount), Math.round(pg / paperCount), Math.round(pb / paperCount)]
      : [paperLuminance, paperLuminance, paperLuminance];
  const paperTint = Math.max(...paperRgb) - Math.min(...paperRgb);

  // Native/vector pages and full-page photos are never repair candidates.
  // Skip the expensive ink histogram and projection-profile skew search
  // entirely for them.
  if (!isLikelyScan || !looksLikePaperDocument) {
    return {
      pageNumber,
      isLikelyScan: false,
      skewAngleDeg: 0,
      detectedSkewDeg: 0,
      skewConfidence: 1,
      paperLuminance,
      paperRgb,
      paperTint,
      inkRatio: 0,
      unevenLighting: false,
      issues: [],
      needsRepair: false,
    };
  }

  // Ink ratio & non-ink histogram for lighting uniformity
  const inkThreshold = paperLuminance - 55;
  let inkCount = 0;
  const nonInkHist = new Uint32Array(256);
  let nonInkCount = 0;
  for (let i = 0; i < total; i++) {
    const l = lum[i];
    if (l < inkThreshold) {
      inkCount++;
    } else {
      nonInkHist[l]++;
      nonInkCount++;
    }
  }
  const inkRatio = total > 0 ? inkCount / total : 0;
  const nonInkP5 = histogramPercentile(nonInkHist, nonInkCount, 0.05);
  const unevenLighting =
    nonInkCount > total * 0.3 && paperLuminance - nonInkP5 >= 16 && nonInkP5 < 246;

  // Skew estimation via projection-profile variance on weighted ink pixels
  let detectedSkewDeg = 0;
  let skewConfidence = 1;
  let skewAngleDeg = 0;

  if (inkCount >= Math.max(40, Math.floor(total * 0.0004))) {
    const xs: number[] = [];
    const ys: number[] = [];
    const ws: number[] = [];
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const l = lum[row + x];
        if (l < inkThreshold) {
          xs.push(x - width / 2);
          ys.push(y - height / 2);
          ws.push(Math.min(1, (inkThreshold - l) / 60) + 0.25);
        }
      }
    }

    // Subsample very dense frames to keep the angle search fast
    const MAX_POINTS = 45000;
    let step = 1;
    if (xs.length > MAX_POINTS) step = Math.ceil(xs.length / MAX_POINTS);
    const px: number[] = [];
    const py: number[] = [];
    const pw: number[] = [];
    for (let i = 0; i < xs.length; i += step) {
      px.push(xs[i]);
      py.push(ys[i]);
      pw.push(ws[i]);
    }

    const scoreAt = (deg: number): number => {
      const rad = (deg * Math.PI) / 180;
      const sin = Math.sin(rad);
      const cos = Math.cos(rad);
      const span = Math.ceil(height + width * Math.abs(sin) + 12);
      const bins = new Float32Array(span * 2);
      const off = span;
      for (let i = 0; i < px.length; i++) {
        const ry = Math.round(py[i] * cos + px[i] * sin) + off;
        if (ry >= 0 && ry < bins.length) bins[ry] += pw[i];
      }
      let sum = 0;
      let sumSq = 0;
      for (let i = 0; i < bins.length; i++) {
        const v = bins[i];
        sum += v;
        sumSq += v * v;
      }
      const mean = sum / bins.length;
      return sumSq - mean * sum;
    };

    const score0 = scoreAt(0);
    const scoreEdge = Math.max(scoreAt(-6), scoreAt(6));
    let coarseBest = 0;
    let coarseScore = -1;
    for (let a = -6; a <= 6.001; a += 0.5) {
      const sc = scoreAt(a);
      if (sc > coarseScore) {
        coarseScore = sc;
        coarseBest = a;
      }
    }
    let fineBest = coarseBest;
    let fineScore = -1;
    for (let a = coarseBest - 0.6; a <= coarseBest + 0.6001; a += 0.05) {
      const sc = scoreAt(a);
      if (sc > fineScore) {
        fineScore = sc;
        fineBest = a;
      }
    }
    const raw = round2(fineBest);
    const confident = fineScore > score0 * 1.012 && fineScore > scoreEdge * 1.04;
    skewConfidence = score0 > 0 ? fineScore / score0 : 1;
    if (confident && Math.abs(raw) >= 0.12) {
      detectedSkewDeg = raw;
      skewAngleDeg = raw;
    }
  }

  const issues: ScanIssue[] = [];
  if (isLikelyScan) {
    if (Math.abs(skewAngleDeg) >= 0.15) {
      issues.push({
        code: "skew",
        label: `Page tilted ${Math.abs(skewAngleDeg).toFixed(2)}°`,
      });
    }
    if (paperLuminance < 246 || paperTint > 5) {
      const parts: string[] = [];
      if (paperLuminance < 246) parts.push(`grey/dim paper (${Math.round(paperLuminance)}/255)`);
      if (paperTint > 5) parts.push(`colour cast (${paperTint})`);
      issues.push({
        code: "paper",
        label: parts.join(" + "),
      });
    }
    if (unevenLighting) {
      issues.push({ code: "lighting", label: "uneven lighting / shadow marks" });
    }
  }

  return {
    pageNumber,
    isLikelyScan,
    skewAngleDeg,
    detectedSkewDeg,
    skewConfidence,
    paperLuminance,
    paperRgb,
    paperTint,
    inkRatio,
    unevenLighting,
    issues,
    needsRepair: isLikelyScan && issues.length > 0,
  };
}

/** Analyze a rendered page canvas (downscales internally for speed). */
export function analyzeScanCanvas(
  sourceCanvas: HTMLCanvasElement,
  pageNumber: number,
  isLikelyScan: boolean
): ScanPageAnalysis {
  const maxDim = 1000;
  const longest = Math.max(sourceCanvas.width, sourceCanvas.height);
  const scale = Math.min(1, maxDim / Math.max(1, longest));
  const aw = Math.max(1, Math.round(sourceCanvas.width * scale));
  const ah = Math.max(1, Math.round(sourceCanvas.height * scale));

  const work = document.createElement("canvas");
  work.width = aw;
  work.height = ah;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return analyzeScanPixels(new Uint8ClampedArray(4), 1, 1, pageNumber, isLikelyScan);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(sourceCanvas, 0, 0, aw, ah);
  const data = ctx.getImageData(0, 0, aw, ah).data;
  return analyzeScanPixels(data, aw, ah, pageNumber, isLikelyScan);
}

/**
 * Scale needed to render a page whose scale-1 long edge is `baseLongestPx`
 * onto a canvas approximately `longestSidePx` long. Tiny pages (receipts,
 * tickets, labels) need scales well above 4x to reach the same useful pixel
 * resolution as an A4 page.
 */
export function computeScanRenderScale(
  baseLongestPx: number,
  longestSidePx: number
): number {
  if (
    !Number.isFinite(baseLongestPx) ||
    baseLongestPx <= 0 ||
    !Number.isFinite(longestSidePx) ||
    longestSidePx <= 0
  ) {
    return 1;
  }
  // No small lower clamp: giant poster/plotter pages must not allocate huge
  // canvases just to hit the minimum scale. 16x covers tiny receipts/labels.
  return Math.min(16, Math.max(1e-6, longestSidePx / baseLongestPx));
}

/**
 * Scale factor that shrinks outgoing content while rotating so the rotated
 * bounding box still fits completely inside the original W x H page. Without
 * this the canvas corners clip page margins / edge text during deskew.
 */
export function computeDeskewFitScale(width: number, height: number, angleDeg: number): number {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(angleDeg)
  ) {
    return 1;
  }
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const rotatedW = width * cos + height * sin;
  const rotatedH = width * sin + height * cos;
  const scale = Math.min(width / Math.max(1e-9, rotatedW), height / Math.max(1e-9, rotatedH));
  return scale > 0 && scale < 1 ? scale : 1;
}

/** Render a pdf.js page onto a canvas whose longest side is roughly `longestSidePx`. */
export async function renderPdfPageToCanvas(
  pdfPage: any,
  longestSidePx: number
): Promise<HTMLCanvasElement> {
  const base = pdfPage.getViewport({ scale: 1 });
  const baseLongest = Math.max(base.width, base.height);
  const scale = computeScanRenderScale(baseLongest, longestSidePx);
  const viewport = pdfPage.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable for scan repair.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await pdfPage.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

function emptyPageAnalysis(pageNumber: number): ScanPageAnalysis {
  return {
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
  };
}

let cachedImageOpSet: Promise<Set<number> | null> | null = null;

async function getPdfImageOpCodes(): Promise<Set<number> | null> {
  if (!cachedImageOpSet) {
    cachedImageOpSet = import("pdfjs-dist")
      .then((mod) => {
        const ops = (mod as any).OPS;
        if (!ops || typeof ops !== "object") return null;
        const set = new Set<number>();
        for (const [name, code] of Object.entries(ops)) {
          if (/image/i.test(name) && typeof code === "number") set.add(code);
        }
        return set.size > 0 ? set : null;
      })
      .catch(() => null);
  }
  return cachedImageOpSet;
}

/**
 * A scan page paints a raster image. Text-free vector/cover pages have no
 * image operators and must not be rasterised as if they were scanner output.
 * Returns true when unsure so genuine scans are never skipped accidentally.
 */
async function pagePaintsRasterImage(page: any): Promise<boolean> {
  if (typeof page?.getOperatorList !== "function") return true;
  const imageOps = await getPdfImageOpCodes();
  if (!imageOps) return true;
  try {
    const opList = await page.getOperatorList();
    const fns = opList?.fnArray;
    if (!fns || typeof fns.length !== "number") return true;
    for (let i = 0; i < fns.length; i++) {
      if (imageOps.has(fns[i])) return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Analyze every page of a pdf.js document; stops early if `shouldCancel` returns true. */
export async function analyzePdfDocumentForScan(
  pdfDoc: any,
  shouldCancel?: () => boolean
): Promise<ScanPageAnalysis[]> {
  const results: ScanPageAnalysis[] = [];
  const numPages = Number(pdfDoc?.numPages) || 0;
  for (let p = 1; p <= numPages; p++) {
    if (shouldCancel?.()) return results;
    let page: any;
    try {
      page = await pdfDoc.getPage(p);
    } catch {
      results.push(emptyPageAnalysis(p));
      continue;
    }
    if (shouldCancel?.()) return results;

    let textOk = true;
    let textChars = 0;
    try {
      const tc = await page.getTextContent();
      for (const item of tc.items as Array<{ str?: string }>) {
        if (typeof item?.str === "string") textChars += item.str.replace(/\s+/g, "").length;
      }
    } catch {
      // If text extraction fails we cannot safely decide the page is a scan.
      textOk = false;
    }

    let isLikelyScan = textOk && textChars < 20;
    if (isLikelyScan) {
      isLikelyScan = await pagePaintsRasterImage(page);
      if (shouldCancel?.()) return results;
    }

    if (!isLikelyScan) {
      // Native/vector/text pages need no visual scan analysis. Avoid rasterising
      // every page of a long digital PDF just to discard the result.
      results.push(emptyPageAnalysis(p));
      continue;
    }
    try {
      const canvas = await renderPdfPageToCanvas(page, 1000);
      if (shouldCancel?.()) return results;
      results.push(analyzeScanCanvas(canvas, p, true));
    } catch {
      // A single malformed page should not abort the scan check for the rest.
      results.push(emptyPageAnalysis(p));
    }
  }
  return results;
}

function boxBlur3(source: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(source.length);
  for (let y = 0; y < h; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < w - 1 ? x + 1 : w - 1;
      let sum = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) sum += source[row + xx];
      }
      out[y * w + x] = sum / ((y1 - y0 + 1) * (x1 - x0 + 1));
    }
  }
  return out;
}

export interface EdgeArtifactCleanupResult {
  cleanedPixels: number;
}

/**
 * Whitens scanner/paper defects in normalised RGBA data (mutates in place):
 *  - larger dark artifacts confined to one edge/corner area (binding wedges, page-edge bars)
 *  - faint neutral smudges hugging the outermost edge band (thin grey strip at right/bottom edge)
 *  - tiny isolated neutral-grey specks anywhere on the paper (scanner dust, JPEG noise)
 *  - neutral grey/dark margin dust dots & small smears in the side margins / outer edge
 *  - small isolated neutral-grey dust specks anywhere that are clear of dark/coloured ink
 * Coloured ink, dark text and real content stay untouched.
 * Pure function so it can be unit-tested in Node.
 */
export function cleanScanEdgeArtifacts(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): EdgeArtifactCleanupResult {
  const W = width;
  const H = height;
  const total = W * H;
  if (W <= 0 || H <= 0 || total <= 0) return { cleanedPixels: 0 };

  const nonPaper = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    if (l < 246 || mx - mn > 12) nonPaper[i] = 1;
  }

  const visited = new Uint8Array(total);
  const stack = new Int32Array(total);
  const areaLimit = Math.max(1, Math.floor(total * 0.02));
  const minArea = Math.max(120, Math.floor(total * 0.0006));
  const edgeW = Math.max(4, Math.round(W * 0.012));
  const edgeH = Math.max(4, Math.round(H * 0.012));
  const speckLimit = Math.max(40, Math.floor(total * 0.0002));
  // Margin dust / scanner smear removal (grey-dark dots, speckles and small smudges
  // sitting in the left/right margin strips or touching the outer page edge).
  const dustMaxArea = Math.max(120, Math.floor(total * 0.00045));
  const dustMaxDim = Math.max(40, Math.round(Math.min(W, H) * 0.07));
  // Smaller isolated dust specks anywhere on the paper (text-block margins, blank areas)
  const pageDustMaxArea = Math.max(64, Math.floor(total * 0.00018));
  const pageDustMaxDim = Math.max(16, Math.round(Math.min(W, H) * 0.03));
  const darkDustMaxArea = Math.max(20, Math.floor(total * 0.00003));
  const darkDustMaxDim = Math.max(8, Math.round(Math.min(W, H) * 0.008));
  const isolationPad = Math.max(8, Math.round(Math.min(W, H) * 0.008));
  const wideIsolationPad = Math.max(8, Math.round(Math.min(W, H) * 0.009));
  const darkInkAt = (idx: number): boolean => {
    const p = idx * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    return l < 135 || Math.max(r, g, b) - Math.min(r, g, b) > 30;
  };
  const hasOnlyOwnContentNearby = (
    isContent: (idx: number) => boolean,
    selfCount: number,
    pad: number,
    bx0: number,
    by0: number,
    bx1: number,
    by1: number
  ): boolean => {
    const x0 = Math.max(0, bx0 - pad);
    const x1 = Math.min(W - 1, bx1 + pad);
    const y0 = Math.max(0, by0 - pad);
    const y1 = Math.min(H - 1, by1 + pad);
    let contentBox = 0;
    for (let yy = y0; yy <= y1; yy++) {
      const row = yy * W;
      for (let xx = x0; xx <= x1; xx++) {
        if (isContent(row + xx)) contentBox++;
      }
    }
    return contentBox - selfCount <= 2;
  };
  let cleanedPixels = 0;

  const whiten = (pixels: number[], pad: number) => {
    for (const idx of pixels) {
      const y = (idx / W) | 0;
      const x = idx - y * W;
      const y0 = Math.max(0, y - pad);
      const y1 = Math.min(H - 1, y + pad);
      const x0 = Math.max(0, x - pad);
      const x1 = Math.min(W - 1, x + pad);
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * W;
        for (let xx = x0; xx <= x1; xx++) {
          const p = (row + xx) * 4;
          rgba[p] = 255;
          rgba[p + 1] = 255;
          rgba[p + 2] = 255;
        }
      }
    }
  };

  for (let seed = 0; seed < total; seed++) {
    if (!nonPaper[seed] || visited[seed]) continue;
    let sp = 0;
    stack[sp++] = seed;
    visited[seed] = 1;
    let minX = W;
    let maxX = 0;
    let minY = H;
    let maxY = 0;
    let count = 0;
    let sumLum = 0;
    let sumChroma = 0;
    let darkSelf = 0;
    let pixels: number[] = [];
    while (sp > 0) {
      const idx = stack[--sp];
      count++;
      if (count <= areaLimit) pixels.push(idx);
      else pixels = [];
      const y = (idx / W) | 0;
      const x = idx - y * W;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const p = idx * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const c = Math.max(r, g, b) - Math.min(r, g, b);
      sumLum += l;
      sumChroma += c;
      if (l < 135 || c > 30) darkSelf++;
      if (x > 0 && nonPaper[idx - 1] && !visited[idx - 1]) {
        visited[idx - 1] = 1;
        stack[sp++] = idx - 1;
      }
      if (x < W - 1 && nonPaper[idx + 1] && !visited[idx + 1]) {
        visited[idx + 1] = 1;
        stack[sp++] = idx + 1;
      }
      if (y > 0 && nonPaper[idx - W] && !visited[idx - W]) {
        visited[idx - W] = 1;
        stack[sp++] = idx - W;
      }
      if (y < H - 1 && nonPaper[idx + W] && !visited[idx + W]) {
        visited[idx + W] = 1;
        stack[sp++] = idx + W;
      }
    }
    if (count > areaLimit || pixels.length === 0) continue;

    const avgLum = sumLum / count;
    const avgChroma = sumChroma / count;
    const confinedToQuarterEdge =
      maxX < W * 0.25 || minX > W * 0.75 || maxY < H * 0.25 || minY > H * 0.75;
    // Binding wedges / scanner edge bars actually touch the page border.
    // A real logo, photo or text block that merely sits in a corner/quarter of
    // the page (and has neighbouring content) must never be whitened.
    const borderTouchTol = Math.max(2, Math.round(Math.min(W, H) * 0.01));
    const touchesPageBorder =
      minX <= borderTouchTol ||
      maxX >= W - 1 - borderTouchTol ||
      minY <= borderTouchTol ||
      maxY >= H - 1 - borderTouchTol;
    const largeEdgeArtifact =
      count >= minArea &&
      confinedToQuarterEdge &&
      touchesPageBorder &&
      avgChroma <= 32 &&
      hasOnlyOwnContentNearby(darkInkAt, darkSelf, wideIsolationPad, minX, minY, maxX, maxY);

    // Faint neutral smudges lying completely inside the outermost edge band
    const inOuterEdgeBand =
      minX >= W - edgeW || maxX < edgeW || minY >= H - edgeH || maxY < edgeH;
    const outerEdgeSmudge =
      inOuterEdgeBand && count >= 3 && avgLum >= 180 && avgChroma <= 22;

    // Tiny isolated light-grey specks on otherwise clean paper
    const isolatedGreySpeck =
      count >= 3 && count <= speckLimit && avgLum >= 198 && avgChroma <= 16;

    // Margin dust / smear: neutral grey-dark dots and small smudges in the side
    // margins or touching the outer page edge. Light/mid-grey neutral marks cannot
    // be post-repair text/ink (that is near-black), while coloured ink is skipped.
    const maxDim = Math.max(maxX - minX + 1, maxY - minY + 1);
    const inOuterSideStrip = maxX < W * 0.14 || minX > W * 0.86;
    const inWideSideStrip =
      !inOuterSideStrip && (maxX < W * 0.2 || minX > W * 0.8);
    const inMargin = inOuterSideStrip || inOuterEdgeBand;
    const neutral = avgChroma <= 28;
    const dustSized = count <= dustMaxArea && maxDim <= dustMaxDim;
    const lightMarginDust =
      inMargin && neutral && avgLum >= 140 && dustSized;

    // Slightly wider side band (outer 14-20%): only isolated neutral specks far
    // enough from dark ink (text, table borders, stamps) are treated as dust.
    const wideLightDust =
      inWideSideStrip &&
      neutral &&
      avgLum >= 150 &&
      dustSized &&
      hasOnlyOwnContentNearby(
        darkInkAt,
        darkSelf,
        wideIsolationPad,
        minX,
        minY,
        maxX,
        maxY
      );

    // Small isolated neutral-grey dust specks anywhere on the paper (including
    // the inner side margins beside text), as long as no dark/coloured ink is
    // close by — protects text, table rules, stamps and signatures.
    const isolatedGreyDust =
      !lightMarginDust &&
      !wideLightDust &&
      neutral &&
      avgLum >= 140 &&
      count <= pageDustMaxArea &&
      maxDim <= pageDustMaxDim &&
      hasOnlyOwnContentNearby(
        darkInkAt,
        darkSelf,
        wideIsolationPad,
        minX,
        minY,
        maxX,
        maxY
      );

    // Truly dark isolated dot (scanner dust): only when it is small, neutral and
    // surrounded by clean paper (never touching text, table lines or stamps).
    const isolatedDarkDust =
      !lightMarginDust &&
      !wideLightDust &&
      !isolatedGreyDust &&
      (inMargin || inWideSideStrip) &&
      neutral &&
      avgLum >= 95 &&
      avgLum < 150 &&
      count <= darkDustMaxArea &&
      maxDim <= darkDustMaxDim &&
      hasOnlyOwnContentNearby(
        darkInkAt,
        darkSelf,
        isolationPad,
        minX,
        minY,
        maxX,
        maxY
      );

    if (
      !largeEdgeArtifact &&
      !outerEdgeSmudge &&
      !isolatedGreySpeck &&
      !lightMarginDust &&
      !wideLightDust &&
      !isolatedGreyDust &&
      !isolatedDarkDust
    ) {
      continue;
    }
    cleanedPixels += count;
    whiten(pixels, largeEdgeArtifact ? 3 : 2);
  }

  return { cleanedPixels };
}

/**
 * Repairs a rendered scanned page:
 *  1. Estimates smooth per-channel paper illumination (ink-masked diffusion).
 *  2. Normalises paper to white per channel (fixes grey paper + colour cast + shadows).
 *  3. Applies levels/gamma to deepen ink and clears neutral grey wrinkle specks.
 *  4. Whitens small dark border/binding artifacts touching the page edge.
 *  5. Rotates by the detected skew angle to straighten the page.
 */
export function repairScanCanvas(
  sourceCanvas: HTMLCanvasElement,
  analysis: ScanPageAnalysis
): RepairScanCanvasResult {
  const W = sourceCanvas.width;
  const H = sourceCanvas.height;
  const srcCtx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx) throw new Error("Canvas 2D context unavailable for scan repair.");

  const srcImage = srcCtx.getImageData(0, 0, W, H);
  const od = srcImage.data;

  // --- 1. Downscaled paper-background estimate with ink masking + diffusion ---
  const DS = 8;
  const bw = Math.max(1, Math.ceil(W / DS));
  const bh = Math.max(1, Math.ceil(H / DS));
  const dsCanvas = document.createElement("canvas");
  dsCanvas.width = bw;
  dsCanvas.height = bh;
  const dsCtx = dsCanvas.getContext("2d", { willReadFrequently: true });
  let bgCanvas: HTMLCanvasElement | null = null;
  if (dsCtx) {
    dsCtx.imageSmoothingEnabled = true;
    dsCtx.imageSmoothingQuality = "high";
    dsCtx.drawImage(sourceCanvas, 0, 0, bw, bh);
    const dsData = dsCtx.getImageData(0, 0, bw, bh);
    const n = bw * bh;
    const bR = new Float32Array(n);
    const bG = new Float32Array(n);
    const bB = new Float32Array(n);
    const wt = new Float32Array(n);
    const maskDelta = Math.max(18, analysis.paperLuminance - 28);
    let seedCount = 0;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const r = dsData.data[p];
      const g = dsData.data[p + 1];
      const b = dsData.data[p + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      if (l < maskDelta) {
        wt[i] = 0;
      } else {
        bR[i] = r;
        bG[i] = g;
        bB[i] = b;
        wt[i] = 1;
        seedCount++;
      }
    }

    const fallbackRgb: [number, number, number] =
      seedCount > n * 0.05
        ? analysis.paperRgb
        : [Math.max(1, analysis.paperLuminance), Math.max(1, analysis.paperLuminance), Math.max(1, analysis.paperLuminance)];

    if (seedCount > n * 0.05) {
      for (let pass = 0; pass < 18; pass++) {
        const nR = new Float32Array(bR);
        const nG = new Float32Array(bG);
        const nB = new Float32Array(bB);
        const nW = new Float32Array(wt);
        let changed = 0;
        for (let y = 0; y < bh; y++) {
          for (let x = 0; x < bw; x++) {
            const i = y * bw + x;
            if (wt[i] > 0.5) continue;
            let sr = 0;
            let sg = 0;
            let sb = 0;
            let sw = 0;
            for (let dy = -1; dy <= 1; dy++) {
              const yy = y + dy;
              if (yy < 0 || yy >= bh) continue;
              for (let dx = -1; dx <= 1; dx++) {
                const xx = x + dx;
                if (xx < 0 || xx >= bw) continue;
                const j = yy * bw + xx;
                if (wt[j] <= 0.5) continue;
                sr += bR[j];
                sg += bG[j];
                sb += bB[j];
                sw++;
              }
            }
            if (sw > 0) {
              nR[i] = sr / sw;
              nG[i] = sg / sw;
              nB[i] = sb / sw;
              nW[i] = 1;
              changed++;
            }
          }
        }
        bR.set(nR);
        bG.set(nG);
        bB.set(nB);
        wt.set(nW);
        if (changed === 0) break;
      }
      // Fill any still-unfilled pixels with average background
      let ar = 0;
      let ag = 0;
      let ab = 0;
      let ac = 0;
      for (let i = 0; i < n; i++) {
        if (wt[i] > 0.5) {
          ar += bR[i];
          ag += bG[i];
          ab += bB[i];
          ac++;
        }
      }
      const avgR = ac > 0 ? ar / ac : fallbackRgb[0];
      const avgG = ac > 0 ? ag / ac : fallbackRgb[1];
      const avgB = ac > 0 ? ab / ac : fallbackRgb[2];
      for (let i = 0; i < n; i++) {
        if (wt[i] <= 0.5) {
          bR[i] = avgR;
          bG[i] = avgG;
          bB[i] = avgB;
        }
      }
    } else {
      bR.fill(fallbackRgb[0]);
      bG.fill(fallbackRgb[1]);
      bB.fill(fallbackRgb[2]);
    }

    for (let k = 0; k < 4; k++) {
      bR.set(boxBlur3(bR, bw, bh));
      bG.set(boxBlur3(bG, bw, bh));
      bB.set(boxBlur3(bB, bw, bh));
    }

    const bgImg = new ImageData(bw, bh);
    for (let i = 0; i < n; i++) {
      bgImg.data[i * 4] = clampByte(Math.round(bR[i]));
      bgImg.data[i * 4 + 1] = clampByte(Math.round(bG[i]));
      bgImg.data[i * 4 + 2] = clampByte(Math.round(bB[i]));
      bgImg.data[i * 4 + 3] = 255;
    }
    const bgSmall = document.createElement("canvas");
    bgSmall.width = bw;
    bgSmall.height = bh;
    bgSmall.getContext("2d")?.putImageData(bgImg, 0, 0);
    bgCanvas = document.createElement("canvas");
    bgCanvas.width = W;
    bgCanvas.height = H;
    const bgCtx = bgCanvas.getContext("2d", { willReadFrequently: true });
    if (bgCtx) {
      bgCtx.imageSmoothingEnabled = true;
      bgCtx.imageSmoothingQuality = "high";
      bgCtx.drawImage(bgSmall, 0, 0, W, H);
    }
  }
  const bgData = bgCanvas
    ? bgCanvas.getContext("2d", { willReadFrequently: true })?.getImageData(0, 0, W, H).data ?? null
    : null;

  // --- 2-3. Normalise paper + levels/gamma + speck cleanup ---
  const BLACK = 28;
  const WHITE = 242;
  const TARGET = 250;
  const GAMMA = 1.04;
  const fallback = Math.max(60, analysis.paperLuminance);
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    let minC = 255;
    let maxC = 0;
    for (let c = 0; c < 3; c++) {
      const bg = bgData ? Math.max(60, bgData[p + c]) : fallback;
      let v = (od[p + c] / bg) * TARGET;
      v = (v - BLACK) / (WHITE - BLACK);
      if (v < 0) v = 0;
      else if (v > 1) v = 1;
      v = Math.pow(v, 1 / GAMMA);
      const q = Math.round(v * 255);
      od[p + c] = q;
      if (q < minC) minC = q;
      if (q > maxC) maxC = q;
    }
    // Remove faint neutral grey wrinkle/shadow specks; keep coloured ink untouched
    if (maxC - minC <= 16 && maxC >= 222) {
      od[p] = 255;
      od[p + 1] = 255;
      od[p + 2] = 255;
    }
  }

  // --- 4. Whitening of border/binding artifacts + faint edge smudges + grey specks ---
  const { cleanedPixels: borderCleanedPixels } = cleanScanEdgeArtifacts(od, W, H);

  const cleanCanvas = document.createElement("canvas");
  cleanCanvas.width = W;
  cleanCanvas.height = H;
  const cleanCtx = cleanCanvas.getContext("2d");
  if (!cleanCtx) throw new Error("Canvas 2D context unavailable for scan repair.");
  cleanCtx.putImageData(srcImage, 0, 0);

  // --- 5. Deskew ---
  const angle = analysis.skewAngleDeg;
  if (Math.abs(angle) < 0.02) {
    return { canvas: cleanCanvas, borderCleanedPixels };
  }
  const outCanvas = document.createElement("canvas");
  outCanvas.width = W;
  outCanvas.height = H;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) throw new Error("Canvas 2D context unavailable for scan repair.");
  outCtx.fillStyle = "#ffffff";
  outCtx.fillRect(0, 0, W, H);
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  const fitScale = computeDeskewFitScale(W, H, angle);
  outCtx.translate(W / 2, H / 2);
  outCtx.rotate((angle * Math.PI) / 180);
  outCtx.scale(fitScale, fitScale);
  outCtx.translate(-W / 2, -H / 2);
  outCtx.drawImage(cleanCanvas, 0, 0);
  return { canvas: outCanvas, borderCleanedPixels };
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.92): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), "image/jpeg", quality);
    } catch {
      resolve(null);
    }
  });
  if (blob) {
    return new Uint8Array(await blob.arrayBuffer());
  }
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  const base64 = dataUrl.split(",")[1] || "";
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

export interface ImageRepairResult {
  dataUrl: string;
  width: number;
  height: number;
  changed: boolean;
  issues: ScanIssue[];
  skewAngleDeg: number;
  paperLuminance: number;
  borderCleanedPixels: number;
  hadTransparency: boolean;
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode this image."));
    img.src = dataUrl;
  });
}

/**
 * Repairs any JPG/PNG/WEBP image locally in the browser (scanned photo, document
 * photo, signature, logo): straightens tilt, whitens grey/tinted paper, flattens
 * shadows, removes edge smudges & grey specks and keeps coloured ink intact.
 * Transparent PNGs/signatures keep their transparency (paper becomes transparent
 * again after whitening) and are never rotated.
 */
export async function repairImageDataUrl(
  dataUrl: string,
  options?: { maxSide?: number; force?: boolean; jpegQuality?: number }
): Promise<ImageRepairResult> {
  if (typeof document === "undefined") {
    throw new Error("Image repair requires a browser.");
  }
  const img = await loadImageFromDataUrl(dataUrl);
  const natW = img.naturalWidth || img.width || 0;
  const natH = img.naturalHeight || img.height || 0;
  if (!natW || !natH) throw new Error("Image has invalid dimensions.");

  const maxSide = Math.max(400, Math.min(4000, options?.maxSide ?? 2000));
  const scale = Math.min(1, maxSide / Math.max(natW, natH));
  const W = Math.max(1, Math.round(natW * scale));
  const H = Math.max(1, Math.round(natH * scale));

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = W;
  srcCanvas.height = H;
  const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx) throw new Error("Canvas 2D context unavailable for image repair.");
  srcCtx.imageSmoothingEnabled = true;
  srcCtx.imageSmoothingQuality = "high";
  srcCtx.drawImage(img, 0, 0, W, H);
  const srcData = srcCtx.getImageData(0, 0, W, H);

  let transparentPixels = 0;
  for (let i = 3; i < srcData.data.length; i += 4) {
    if (srcData.data[i] < 250) transparentPixels++;
  }
  const hadTransparency = transparentPixels > Math.max(8, Math.floor(W * H * 0.004));

  // Composite over white for analysis/repair so transparent PNG edges don't create dark halos
  const flatCanvas = document.createElement("canvas");
  flatCanvas.width = W;
  flatCanvas.height = H;
  const flatCtx = flatCanvas.getContext("2d", { willReadFrequently: true });
  if (!flatCtx) throw new Error("Canvas 2D context unavailable for image repair.");
  flatCtx.fillStyle = "#ffffff";
  flatCtx.fillRect(0, 0, W, H);
  flatCtx.imageSmoothingEnabled = true;
  flatCtx.imageSmoothingQuality = "high";
  flatCtx.drawImage(img, 0, 0, W, H);

  // Downscaled analysis for speed
  const anCanvas = document.createElement("canvas");
  const aScale = Math.min(1, 1000 / Math.max(W, H));
  anCanvas.width = Math.max(1, Math.round(W * aScale));
  anCanvas.height = Math.max(1, Math.round(H * aScale));
  const anCtx = anCanvas.getContext("2d", { willReadFrequently: true });
  if (!anCtx) throw new Error("Canvas 2D context unavailable for image repair.");
  anCtx.imageSmoothingEnabled = true;
  anCtx.imageSmoothingQuality = "high";
  anCtx.drawImage(flatCanvas, 0, 0, anCanvas.width, anCanvas.height);
  const analysis = analyzeScanPixels(
    anCtx.getImageData(0, 0, anCanvas.width, anCanvas.height).data,
    anCanvas.width,
    anCanvas.height,
    1,
    true
  );

  // Transparent logos/signatures should never be rotated; clean colours only if paper is dirty
  const effectiveAnalysis: ScanPageAnalysis = hadTransparency
    ? {
        ...analysis,
        skewAngleDeg: 0,
        detectedSkewDeg: 0,
        issues: analysis.issues.filter((i) => i.code !== "skew"),
        needsRepair:
          analysis.paperLuminance < 246 || analysis.paperTint > 5 || analysis.unevenLighting,
      }
    : analysis;
  const issues = effectiveAnalysis.issues;
  const shouldRepair = Boolean(options?.force) || effectiveAnalysis.needsRepair;
  if (!shouldRepair) {
    return {
      dataUrl,
      width: natW,
      height: natH,
      changed: false,
      issues: [],
      skewAngleDeg: 0,
      paperLuminance: analysis.paperLuminance,
      borderCleanedPixels: 0,
      hadTransparency,
    };
  }

  const repaired = repairScanCanvas(flatCanvas, effectiveAnalysis);
  const outCanvas = repaired.canvas;

  if (hadTransparency) {
    // Restore the exact original alpha channel. The repair runs on a white-
    // flattened copy, so pixels that started fully transparent stay transparent
    // while anti-aliased edges and intentional semi-transparent light/white
    // artwork keep their original opacity instead of being erased.
    const repCtx = outCanvas.getContext("2d", { willReadFrequently: true });
    const repImg = repCtx?.getImageData(0, 0, W, H);
    if (repCtx && repImg) {
      const orig = srcData.data;
      const out = repImg.data;
      for (let i = 0; i < W * H; i++) {
        out[i * 4 + 3] = orig[i * 4 + 3];
      }
      repCtx.putImageData(repImg, 0, 0);
    }
  }

  const sourceMime = (dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);/i)?.[1] || "image/jpeg").toLowerCase();
  const usePng =
    hadTransparency || (sourceMime === "image/png" && Math.max(W, H) <= 900);
  const outMime = usePng ? "image/png" : "image/jpeg";
  const quality = options?.jpegQuality ?? 0.93;
  let outUrl = outCanvas.toDataURL(outMime, quality);
  if (!outUrl || outUrl === "data:,") outUrl = outCanvas.toDataURL("image/png");

  return {
    dataUrl: outUrl,
    width: W,
    height: H,
    changed: true,
    issues,
    skewAngleDeg: effectiveAnalysis.skewAngleDeg,
    paperLuminance: effectiveAnalysis.paperLuminance,
    borderCleanedPixels: repaired.borderCleanedPixels,
    hadTransparency,
  };
}

const REPAIR_RENDER_LONG_EDGE = 2200;

/**
 * Rebuilds the PDF: pages needing repair are rasterised, cleaned and embedded as
 * high-quality JPEGs at the same visual page size; clean/vector pages are copied
 * untouched (preserving selectable text, vectors and page annotations).
 *
 * Safety: if the source structure cannot be parsed by pdf-lib while at least one
 * page must be copied untouched, repair refuses instead of silently rasterising
 * the whole document. Editor overlay edits are applied later at export time.
 */
export async function repairScannedPdf(
  pdfDoc: any,
  originalBytes: Uint8Array,
  password: string,
  analyses: ScanPageAnalysis[]
): Promise<ScanRepairPdfResult> {
  const numPages = Number(pdfDoc?.numPages) || analyses.length;
  let sourcePdf: PDFDocument | null = null;
  try {
    sourcePdf = await PDFDocument.load(originalBytes.slice(), { password: password ?? "" });
    if (sourcePdf.isEncrypted) sourcePdf = null;
  } catch {
    sourcePdf = null;
  }

  const analysisForPage = (p: number): ScanPageAnalysis =>
    analyses.find((a) => a.pageNumber === p) || emptyPageAnalysis(p);

  let hasUntouchedPages = false;
  for (let p = 1; p <= numPages; p++) {
    if (!analysisForPage(p).needsRepair) {
      hasUntouchedPages = true;
      break;
    }
  }

  if (hasUntouchedPages) {
    if (!sourcePdf || sourcePdf.getPageCount() !== numPages) {
      throw new Error(
        "Could not safely read this PDF's page structure for scan repair. No changes were made — try another copy of the file."
      );
    }
  }

  const outDoc = await PDFDocument.create();
  if (sourcePdf) {
    try {
      outDoc.setTitle(sourcePdf.getTitle() ?? "");
      outDoc.setAuthor(sourcePdf.getAuthor() ?? "");
      outDoc.setSubject(sourcePdf.getSubject() ?? "");
      outDoc.setCreator(sourcePdf.getCreator() ?? "");
      const keywords = sourcePdf.getKeywords();
      if (keywords) {
        const parts = keywords.split(/\s+/).filter(Boolean);
        if (parts.length > 0) outDoc.setKeywords(parts);
      }
      const created = sourcePdf.getCreationDate();
      if (created) outDoc.setCreationDate(created);
      outDoc.setProducer("Sunil Xerox PDF Studio - Scan Repair");
    } catch {
      // metadata is optional
    }
  }

  const details: ScanRepairPageDetail[] = [];
  let repairedPages = 0;

  for (let p = 1; p <= numPages; p++) {
    const analysis = analysisForPage(p);

    if (analysis.needsRepair) {
      const page = await pdfDoc.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const pageW = baseViewport.width;
      const pageH = baseViewport.height;
      if (!(pageW > 0) || !(pageH > 0)) {
        throw new Error(`Page ${p} has invalid dimensions and could not be repaired.`);
      }
      const renderCanvas = await renderPdfPageToCanvas(page, REPAIR_RENDER_LONG_EDGE);
      const repaired = repairScanCanvas(renderCanvas, analysis);
      const jpgBytes = await canvasToJpegBytes(repaired.canvas, 0.92);
      const embedded = await outDoc.embedJpg(jpgBytes);
      const newPage = outDoc.addPage([pageW, pageH]);
      newPage.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
      repairedPages++;
      details.push({
        pageNumber: p,
        skewAngleDeg: analysis.skewAngleDeg,
        paperLuminance: analysis.paperLuminance,
        borderCleanedPixels: repaired.borderCleanedPixels,
        issues: analysis.issues,
      });
    } else {
      if (!sourcePdf) {
        // Guarded by the upfront check above; never rasterise clean pages.
        throw new Error("Could not safely copy untouched pages. No changes were made.");
      }
      try {
        const [copied] = await outDoc.copyPages(sourcePdf, [p - 1]);
        outDoc.addPage(copied);
      } catch {
        throw new Error(
          `Could not safely copy untouched page ${p}. No changes were made — try another copy of the file.`
        );
      }
    }
  }

  const bytes = await outDoc.save();
  return { bytes, repairedPages, details };
}

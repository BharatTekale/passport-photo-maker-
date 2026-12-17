/**
 * Fast, fully offline "1-click" studio background helpers.
 *
 * The interactive studio keeps its advanced neural/AI cutout pipeline. These
 * helpers are used by the fast paths (1-Click Print Preview and 1-Click
 * Multi-Photo) so a photo can be turned into a flat studio-backdrop print in a
 * single click, even when the AI service is unavailable.
 */

import {
  refineCutoutAndDecontaminate,
  snapFrameEdgesAndProtectLowerBounds,
} from "./edgeMatting";
import {
  segmentPortraitNeural,
  writeNeuralMatteToMaskPixels,
} from "./neuralSegmentation";
import { detectDressContrastFromPixels } from "./dressColor";
import {
  applyAdaptiveHdToCanvas,
  classifyAutoHdTier,
  computeTargetPrintDimensions,
  resampleCanvasProgressive,
  softenUpscaledCutoutAlpha,
  type AutoHdTier,
} from "./autoHdEnhance";
import { SMART_AUTO_RED_COLOR } from "../constants/passportStudio";

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function hexToRgb(hex: string): Rgb {
  const clean = hex.trim().replace("#", "");
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return { r: 255, g: 255, b: 255 };
}

function colorDistance(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function readFileAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/**
 * Sample the outer border of the photo and return the dominant background
 * colours. Portrait subjects almost never touch all four outer edges, so the
 * border is a very reliable studio-backdrop probe.
 */
export function detectBorderColors(data: Uint8ClampedArray, width: number, height: number): Rgb[] {
  const buckets = new Map<string, { r: number; g: number; b: number; count: number }>();
  const sample = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    if (idx < 0 || idx + 3 >= data.length) return;
    if (data[idx + 3] < 16) return;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const key = `${r >> 4}:${g >> 4}:${b >> 4}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.count += 1;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
  };

  const stepX = Math.max(1, Math.floor(width / 180));
  const stepY = Math.max(1, Math.floor(height / 180));

  // Sample the top band (background above the head) and upper side strips.
  // Deliberately avoid the bottom edge: shoulders/clothing usually touch it and
  // must never be mistaken for the studio backdrop.
  for (let y = 0; y < Math.max(2, Math.floor(height * 0.14)); y += stepY) {
    for (let x = 0; x < width; x += stepX) sample(x, y);
  }
  for (let y = 0; y < Math.floor(height * 0.68); y += stepY) {
    for (let x = 0; x < Math.max(2, Math.floor(width * 0.08)); x += stepX) sample(x, y);
    for (let x = width - 1; x >= Math.floor(width * 0.92); x -= stepX) sample(x, y);
  }

  const total = Array.from(buckets.values()).reduce((sum, b) => sum + b.count, 0);
  if (total === 0) return [];

  return Array.from(buckets.values())
    .filter((b) => b.count / total >= 0.018)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map((b) => ({ r: b.r / b.count, g: b.g / b.count, b: b.b / b.count }));
}

function nearestSeedDistance(
  r: number,
  g: number,
  b: number,
  seeds: Rgb[]
): { distance: number } {
  let best = Infinity;
  for (const seed of seeds) {
    const d = colorDistance(r, g, b, seed.r, seed.g, seed.b);
    if (d < best) best = d;
  }
  return { distance: best };
}

/**
 * Keep only seed clusters close to the dominant backdrop colour. This stops a
 * dark hair/outfit cluster that touches the frame edge from being mistaken for
 * the studio background.
 */
function narrowToDominantSeeds(seeds: Rgb[], maxDistance = 92): Rgb[] {
  if (seeds.length <= 1) return seeds;
  const dominant = seeds[0];
  const kept = seeds.filter(
    (seed) =>
      colorDistance(seed.r, seed.g, seed.b, dominant.r, dominant.g, dominant.b) <=
      maxDistance
  );
  return kept.length > 0 ? kept : [dominant];
}

export interface StudioBackgroundResult {
  dataUrl: string;
  cutoutUrl?: string;
  appliedColor?: string;
  hdTier?: AutoHdTier;
}

/** Sample the torso pixels of a cutout canvas and pick the best contrasting studio BG. */
export function detectDressContrastOnCanvas(subjectCanvas: HTMLCanvasElement): string {
  const ctx = subjectCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || subjectCanvas.width < 4 || subjectCanvas.height < 4) {
    return SMART_AUTO_RED_COLOR;
  }
  try {
    const imgData = ctx.getImageData(0, 0, subjectCanvas.width, subjectCanvas.height);
    return detectDressContrastFromPixels(imgData.data, subjectCanvas.width, subjectCanvas.height).color;
  } catch {
    return SMART_AUTO_RED_COLOR;
  }
}

/**
 * Compute transparent cutout pixels from an edge-seeded flood fill on a flat
 * studio/graphic backdrop. Returns null if no meaningful border was detected.
 */
function buildFlatCutoutCanvas(
  sourceCanvas: HTMLCanvasElement,
  tolerance = 46
): HTMLCanvasElement | null {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  if (width < 4 || height < 4) return null;

  const subjectCanvas = document.createElement("canvas");
  subjectCanvas.width = width;
  subjectCanvas.height = height;
  const ctx = subjectCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(sourceCanvas, 0, 0);

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, width, height);
  } catch {
    return null;
  }
  const data = imageData.data;
  const seeds = narrowToDominantSeeds(detectBorderColors(data, width, height));
  if (seeds.length === 0) return null;

  const total = width * height;
  const visited = new Uint8Array(total);
  const isBg = new Uint8Array(total);
  const queueX = new Int32Array(total);
  const queueY = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueueIfBackground = (x: number, y: number) => {
    const index = y * width + x;
    if (visited[index]) return;
    const idx = index * 4;
    if (data[idx + 3] < 16) {
      visited[index] = 1;
      isBg[index] = 1;
      queueX[tail] = x;
      queueY[tail] = y;
      tail++;
      return;
    }
    const { distance } = nearestSeedDistance(data[idx], data[idx + 1], data[idx + 2], seeds);
    if (distance <= tolerance) {
      visited[index] = 1;
      isBg[index] = 1;
      queueX[tail] = x;
      queueY[tail] = y;
      tail++;
    }
  };

  for (let x = 0; x < width; x++) {
    enqueueIfBackground(x, 0);
  }
  // Seed flood fill only from top and upper-left/upper-right edges (Y: 0%–65%);
  // lower edges (Y > 65%) and bottom border are where shirt sleeves meet the frame.
  const sideSeedLimit = Math.floor(height * 0.65);
  for (let y = 0; y < sideSeedLimit; y++) {
    enqueueIfBackground(0, y);
    enqueueIfBackground(width - 1, y);
  }

  // Torso/Shoulder Protection Zone (X: 15%–85%, Y: 70%–100%): stops bright/white
  // clothing from being erased when the original background is also white/light.
  const protMinX = Math.floor(width * 0.15);
  const protMaxX = Math.ceil(width * 0.85);
  const protMinY = Math.floor(height * 0.70);

  const edgeThreshold = Math.max(34, tolerance * 1.15);
  while (head < tail) {
    const cx = queueX[head];
    const cy = queueY[head];
    head++;

    const index = cy * width + cx;
    const idx = index * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];

    const neighbours = [
      [cx + 1, cy],
      [cx - 1, cy],
      [cx, cy + 1],
      [cx, cy - 1],
    ] as const;

    for (const [nx, ny] of neighbours) {
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nIndex = ny * width + nx;
      if (visited[nIndex]) continue;
      const nIdx = nIndex * 4;
      const nr = data[nIdx];
      const ng = data[nIdx + 1];
      const nb = data[nIdx + 2];
      const nLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      if (ny >= protMinY && nx >= protMinX && nx <= protMaxX && nLum >= 165) {
        visited[nIndex] = 1;
        continue;
      }
      const localGradient = colorDistance(r, g, b, nr, ng, nb);
      if (localGradient > edgeThreshold) {
        visited[nIndex] = 1;
        continue;
      }
      const { distance } = nearestSeedDistance(nr, ng, nb, seeds);
      if (distance > tolerance) {
        visited[nIndex] = 1;
        continue;
      }
      visited[nIndex] = 1;
      isBg[nIndex] = 1;
      queueX[tail] = nx;
      queueY[tail] = ny;
      tail++;
    }
  }

  // Reject tiny accidental cutouts (e.g. a dark corner) so the preview never
  // loses most of the photo.
  if (tail < total * 0.025) return null;

  const alphaBuf = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (!isBg[i]) {
      alphaBuf[i] = data[i * 4 + 3];
      continue;
    }
    const idx = i * 4;
    const { distance } = nearestSeedDistance(data[idx], data[idx + 1], data[idx + 2], seeds);
    // Feather the last ~30% of the tolerance band cleanly into alpha transparency.
    const ratio = clamp((distance - tolerance * 0.7) / (tolerance * 0.3 || 1), 0, 1);
    alphaBuf[i] = Math.round(data[idx + 3] * ratio);
  }
  snapFrameEdgesAndProtectLowerBounds(alphaBuf, width, height);
  for (let i = 0; i < total; i++) {
    data[i * 4 + 3] = alphaBuf[i];
  }

  ctx.putImageData(imageData, 0, 0);
  return subjectCanvas;
}

/**
 * Detect simple flat-color graphics/icons (very few quantized colours) so
 * logos keep their crisp geometry instead of being treated as portrait subjects.
 */
function isLowColorGraphic(data: Uint8ClampedArray, width: number, height: number): boolean {
  const buckets = new Set<number>();
  const stepX = Math.max(1, Math.floor(width / 48));
  const stepY = Math.max(1, Math.floor(height / 48));
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 16) continue;
      const key = ((data[idx] >> 4) << 8) | ((data[idx + 1] >> 4) << 4) | (data[idx + 2] >> 4);
      buckets.add(key);
      if (buckets.size > 36) return false;
    }
  }
  return buckets.size <= 36;
}

/**
 * When cropping a small passport photo out of an ID card or document, the bottom
 * of the 35×45 frame often catches a thin strip of the card margin below the
 * person's blouse/shirt. If a wide torso edge ends cleanly above the bottom
 * with an empty band beneath it, zoom-crop proportionally so the shoulders sit
 * flush on the bottom border with no floating gap.
 */
function snapCutoutToBottomTorsoEdge(subjectCanvas: HTMLCanvasElement): void {
  const width = subjectCanvas.width;
  const height = subjectCanvas.height;
  const ctx = subjectCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || width < 32 || height < 32) return;

  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, width, height).data;
  } catch {
    return;
  }

  const rowMinFg = Math.floor(width * 0.35);
  const minRow = Math.floor(height * 0.65);
  let lastTorsoRow = -1;
  let sumX = 0;
  let countX = 0;

  for (let y = height - 1; y >= minRow; y--) {
    let fg = 0;
    let rowSumX = 0;
    const rowBase = y * width;
    for (let x = 0; x < width; x++) {
      if (data[(rowBase + x) * 4 + 3] > 160) {
        fg++;
        rowSumX += x;
      }
    }
    if (fg >= rowMinFg) {
      lastTorsoRow = y;
      sumX = rowSumX;
      countX = fg;
      break;
    }
  }

  if (lastTorsoRow < minRow || lastTorsoRow >= height - 3) return;

  // Confirm rows below lastTorsoRow + 1 are genuinely empty card margin.
  const maxEmptyFg = Math.floor(width * 0.18);
  for (let y = lastTorsoRow + 2; y < height; y++) {
    let fg = 0;
    const rowBase = y * width;
    for (let x = 0; x < width; x++) {
      if (data[(rowBase + x) * 4 + 3] > 128) fg++;
    }
    if (fg > maxEmptyFg) return;
  }

  const sh = Math.max(32, lastTorsoRow);
  const sw = Math.min(width, Math.max(32, Math.round((sh * width) / height)));
  const centerX = countX > 0 ? sumX / countX : width / 2;
  const sx = clamp(Math.round(centerX - sw / 2), 0, Math.max(0, width - sw));

  const copy = document.createElement("canvas");
  copy.width = width;
  copy.height = height;
  const copyCtx = copy.getContext("2d");
  if (!copyCtx) return;
  copyCtx.drawImage(subjectCanvas, 0, 0);

  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(copy, sx, 0, sw, sh, 0, 0, width, height);
}

/**
 * Protect lower-center torso & white/light shirts (`X: 15%–85%`, `Y: 70%–100%`)
 * from segmentation erosion when the subject's white shirt blends against a
 * light/white studio wall.
 */
export function protectTorsoInSegmentationMask(
  maskPixels: Uint8ClampedArray,
  imgPixels: Uint8ClampedArray,
  width: number,
  height: number
): void {
  if (width < 16 || height < 16) return;

  // Verify neck/head foreground exists above Y=70% before activating torso shield
  const probeYStart = Math.floor(height * 0.45);
  const probeYEnd = Math.floor(height * 0.70);
  const probeXStart = Math.floor(width * 0.25);
  const probeXEnd = Math.ceil(width * 0.75);
  let upperFg = 0;
  for (let y = probeYStart; y < probeYEnd; y++) {
    const row = y * width;
    for (let x = probeXStart; x < probeXEnd; x++) {
      if (maskPixels[(row + x) * 4 + 3] >= 128) upperFg++;
    }
  }
  if (upperFg < 16) return;

  const minX = Math.floor(width * 0.15);
  const maxX = Math.min(width - 1, Math.ceil(width * 0.85));
  const seedBandY = Math.max(0, Math.floor(height * 0.66));
  const torsoStartY = Math.floor(height * 0.70);

  // Track vertical torso column occupancy from Y=66%..70% downward
  const activeCol = new Uint8Array(width);
  for (let y = seedBandY; y < torsoStartY; y++) {
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      if (maskPixels[(row + x) * 4 + 3] >= 128) {
        activeCol[x] = 1;
      }
    }
  }

  for (let y = torsoStartY; y < height; y++) {
    const row = y * width;
    let rowLeft = -1;
    let rowRight = -1;
    for (let x = minX; x <= maxX; x++) {
      if (maskPixels[(row + x) * 4 + 3] >= 128) {
        if (rowLeft === -1) rowLeft = x;
        rowRight = x;
      }
    }

    // 1. Bridge any dipped holes inside horizontal torso envelope [rowLeft..rowRight]
    if (rowLeft !== -1 && rowRight > rowLeft) {
      for (let x = rowLeft; x <= rowRight; x++) {
        const idx4 = (row + x) * 4;
        if (maskPixels[idx4 + 3] < 255) {
          maskPixels[idx4 + 3] = 255;
        }
        activeCol[x] = 1;
      }
    }

    // 2. Protect light/white shirt pixels continuing straight down from collar/shoulders
    for (let x = minX; x <= maxX; x++) {
      const idx4 = (row + x) * 4;
      if (maskPixels[idx4 + 3] >= 255) {
        activeCol[x] = 1;
        continue;
      }
      if (!activeCol[x]) continue;
      const r = imgPixels[idx4];
      const g = imgPixels[idx4 + 1];
      const b = imgPixels[idx4 + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      // Light/white low-chroma fabric directly under upper shoulder/collar stays solid
      if (lum >= 165 && chroma <= 48) {
        maskPixels[idx4 + 3] = 255;
      }
    }
  }
}

/**
 * Isolate the portrait subject with local MediaPipe neural segmentation (guided
 * edge refinement + colour decontamination), falling back to edge flood-fill
 * for flat graphics or offline runs without a cached model.
 */
async function extractStudioCutoutCanvas(
  sourceCanvas: HTMLCanvasElement,
  tolerance = 46
): Promise<HTMLCanvasElement | null> {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  if (width < 4 || height < 4) return null;

  const srcCtx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx) return null;

  let imgData: ImageData;
  try {
    imgData = srcCtx.getImageData(0, 0, width, height);
  } catch {
    return null;
  }

  if (!isLowColorGraphic(imgData.data, width, height)) {
    try {
      const matte = await segmentPortraitNeural(sourceCanvas, imgData.data);
      const maskCanvas = document.createElement("canvas");
      maskCanvas.width = width;
      maskCanvas.height = height;
      const mCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
      if (mCtx) {
        const maskData = mCtx.createImageData(width, height);
        writeNeuralMatteToMaskPixels(
          matte.fgProb,
          maskData.data,
          null,
          width,
          height,
          35
        );
        protectTorsoInSegmentationMask(maskData.data, imgData.data, width, height);
        let fgCount = 0;
        const total = width * height;
        for (let i = 3; i < maskData.data.length; i += 4) {
          if (maskData.data[i] > 128) fgCount++;
        }
        const fgRatio = fgCount / Math.max(1, total);
        if (fgRatio >= 0.06 && fgRatio <= 0.96) {
          mCtx.putImageData(maskData, 0, 0);
          const subjectCanvas = document.createElement("canvas");
          subjectCanvas.width = width;
          subjectCanvas.height = height;
          const sCtx = subjectCanvas.getContext("2d", { willReadFrequently: true });
          if (sCtx) {
            sCtx.drawImage(sourceCanvas, 0, 0);
            refineCutoutAndDecontaminate(sCtx, maskCanvas, width, height, 1.3, 0.85);
            snapCutoutToBottomTorsoEdge(subjectCanvas);
            softenUpscaledCutoutAlpha(subjectCanvas, 0.75);
            return subjectCanvas;
          }
        }
      }
    } catch {
      // Neural model unavailable offline before first cache — fall back cleanly.
    }
  }

  return buildFlatCutoutCanvas(sourceCanvas, tolerance);
}

function compositeSubjectOnSolidColor(
  subjectCanvas: HTMLCanvasElement,
  targetColor: string
): HTMLCanvasElement | null {
  const out = document.createElement("canvas");
  out.width = subjectCanvas.width;
  out.height = subjectCanvas.height;
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = targetColor;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(subjectCanvas, 0, 0);
  return out;
}

/**
 * Replace a flat/studio background connected to the outer border with a solid
 * colour. Uses an edge-seeded flood fill so the subject and its clothing are
 * preserved, then softly blends the cutout boundary into the new backdrop.
 *
 * Returns false when no meaningful background area was detected (the canvas is
 * then left untouched so callers can safely fall back to the original photo).
 */
export function replaceFlatBackgroundOnCanvas(
  canvas: HTMLCanvasElement,
  targetColor: string,
  tolerance = 46
): boolean {
  const cutout = buildFlatCutoutCanvas(canvas, tolerance);
  if (!cutout) return false;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.fillStyle = targetColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(cutout, 0, 0);
  return true;
}

/** Composite an already-extracted transparent subject cutout onto a new solid colour. */
export async function compositeCutoutOnBackground(
  cutoutUrl: string,
  targetColor: string
): Promise<string | null> {
  const img = await loadImageElement(cutoutUrl);
  if (!img) return null;
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = targetColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL("image/png");
}

/**
 * Run Smart Dress-Aware detection on an already-extracted transparent cutout
 * PNG and composite it onto the recommended contrasting studio background.
 */
export async function resolveAutoBackgroundFromCutout(
  cutoutUrl: string
): Promise<StudioBackgroundResult | null> {
  const img = await loadImageElement(cutoutUrl);
  if (!img) return null;
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const chosenColor = detectDressContrastOnCanvas(canvas);
  const flattened = compositeSubjectOnSolidColor(canvas, chosenColor);
  if (!flattened) return null;
  return {
    dataUrl: flattened.toDataURL("image/png"),
    cutoutUrl,
    appliedColor: chosenColor,
  };
}

/**
 * Replace any portrait or flat studio backdrop with a solid colour (or Smart
 * Dress-Aware auto colour when `options.smartAuto` is true) and return both
 * the flattened data URL and a reusable transparent cutout URL.
 */
export async function replaceStudioBackgroundWithCutout(
  dataUrl: string,
  targetColor: string,
  tolerance = 46,
  options?: {
    smartAuto?: boolean;
    autoHdEnhance?: boolean;
    sourceCropWidth?: number;
    widthMm?: number;
    heightMm?: number;
  }
): Promise<StudioBackgroundResult | null> {
  const img = await loadImageElement(dataUrl);
  if (!img) return null;

  const enableHd = Boolean(options?.autoHdEnhance);
  const cropW = options?.sourceCropWidth ?? img.naturalWidth;
  const hdTier: AutoHdTier = enableHd ? classifyAutoHdTier(cropW) : "none";

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = img.naturalWidth;
  srcCanvas.height = img.naturalHeight;
  const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx) return null;
  srcCtx.drawImage(img, 0, 0);

  let workCanvas: HTMLCanvasElement;
  if (enableHd) {
    const minTarget = computeTargetPrintDimensions(
      options?.widthMm ?? 35,
      options?.heightMm ?? 45
    );
    const outW =
      img.naturalWidth < minTarget.width
        ? minTarget.width
        : Math.min(1200, img.naturalWidth);
    const outH = Math.max(
      160,
      Math.round((outW * img.naturalHeight) / Math.max(1, img.naturalWidth))
    );
    workCanvas = resampleCanvasProgressive(srcCanvas, outW, outH);
    if (hdTier !== "none") {
      applyAdaptiveHdToCanvas(workCanvas, hdTier);
    }
  } else {
    const maxWidth = 1000;
    const scale = Math.min(1, maxWidth / img.naturalWidth);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    workCanvas = resampleCanvasProgressive(srcCanvas, w, h);
  }

  const cutout = await extractStudioCutoutCanvas(workCanvas, tolerance);
  if (!cutout) {
    return {
      dataUrl: enableHd ? workCanvas.toDataURL("image/png") : dataUrl,
      appliedColor: options?.smartAuto ? SMART_AUTO_RED_COLOR : targetColor,
      hdTier,
    };
  }
  const chosenColor = options?.smartAuto
    ? detectDressContrastOnCanvas(cutout)
    : targetColor;
  const flattened = compositeSubjectOnSolidColor(cutout, chosenColor);
  if (!flattened) return { dataUrl: enableHd ? workCanvas.toDataURL("image/png") : dataUrl, hdTier };
  return {
    dataUrl: flattened.toDataURL("image/png"),
    cutoutUrl: cutout.toDataURL("image/png"),
    appliedColor: chosenColor,
    hdTier,
  };
}

/** Replace the backdrop of any image data URL with the chosen solid colour. */
export async function replaceFlatBackgroundOnDataUrl(
  dataUrl: string,
  targetColor: string,
  tolerance = 46
): Promise<string | null> {
  const result = await replaceStudioBackgroundWithCutout(dataUrl, targetColor, tolerance);
  return result?.dataUrl ?? null;
}

/**
 * Cover-crop a source photo from full original resolution (`naturalWidth` x `naturalHeight`)
 * into at least 600x771 px, optionally applying Quality-Aware Auto-HD enhancement
 * before studio background segmentation, then flatten onto the studio colour.
 */
export async function renderPhotoWithStudioBackground(options: {
  sourceUrl: string;
  widthMm: number;
  heightMm: number;
  color: string;
  smartAuto?: boolean;
  autoHdEnhance?: boolean;
  zoom?: number;
  offsetX?: number;
  offsetY?: number;
  verticalAnchor?: number;
  tolerance?: number;
}): Promise<StudioBackgroundResult | null> {
  const {
    sourceUrl,
    widthMm,
    heightMm,
    color,
    smartAuto = false,
    autoHdEnhance = true,
    zoom = 1,
    offsetX = 0,
    offsetY = 0,
    verticalAnchor = 0.42,
    tolerance = 46,
  } = options;

  const img = await loadImageElement(sourceUrl);
  if (!img) return null;

  const { width: targetW, height: targetH } = computeTargetPrintDimensions(widthMm, heightMm);
  const prefill = smartAuto ? SMART_AUTO_RED_COLOR : color;

  const safeZoom = clamp(Number(zoom) || 1, 1, 4);
  const coverScale = Math.max(targetW / img.naturalWidth, targetH / img.naturalHeight);
  const drawScale = coverScale * safeZoom;
  const drawW = img.naturalWidth * drawScale;
  const drawH = img.naturalHeight * drawScale;
  const panX = clamp(offsetX, -140, 140) * 0.005 * targetW;
  const panY = clamp(offsetY, -140, 140) * 0.005 * targetH;
  // Clamp cover framing strictly so 100% of targetW x targetH is filled with zero edge gaps
  const minBaseX = Math.min(0, targetW - drawW);
  const minBaseY = Math.min(0, targetH - drawH);
  const baseX = clamp((targetW - drawW) / 2 + panX, minBaseX, 0);
  const baseY = clamp((targetH - drawH) * clamp(verticalAnchor, 0, 1) + panY, minBaseY, 0);

  // Compute the true source cropped pixel width before upscaling to targetW x targetH
  const sourceCropW = Math.max(16, Math.round(targetW / Math.max(0.1, drawScale)));
  const hdTier: AutoHdTier = autoHdEnhance ? classifyAutoHdTier(sourceCropW) : "none";

  let canvas: HTMLCanvasElement;
  if (drawScale > 1.25) {
    // Capture at native source pixel scale first, then upscale progressively in <= 1.5x steps
    const nativeW = Math.max(32, Math.round(sourceCropW));
    const nativeH = Math.max(32, Math.round(targetH / Math.max(0.1, drawScale)));
    const nativeStage = document.createElement("canvas");
    nativeStage.width = nativeW;
    nativeStage.height = nativeH;
    const nCtx = nativeStage.getContext("2d", { willReadFrequently: true });
    if (!nCtx) return null;
    nCtx.fillStyle = prefill;
    nCtx.fillRect(0, 0, nativeW, nativeH);
    nCtx.imageSmoothingEnabled = true;
    nCtx.imageSmoothingQuality = "high";
    nCtx.drawImage(
      img,
      baseX / drawScale,
      baseY / drawScale,
      img.naturalWidth,
      img.naturalHeight
    );
    canvas = resampleCanvasProgressive(nativeStage, targetW, targetH);
  } else {
    canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.fillStyle = prefill;
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, baseX, baseY, drawW, drawH);
  }

  if (autoHdEnhance && hdTier !== "none") {
    applyAdaptiveHdToCanvas(canvas, hdTier);
  }

  const cutout = await extractStudioCutoutCanvas(canvas, tolerance);
  if (!cutout) {
    return {
      dataUrl: canvas.toDataURL("image/png"),
      appliedColor: prefill,
      hdTier,
    };
  }
  const chosenColor = smartAuto ? detectDressContrastOnCanvas(cutout) : color;
  const flattened = compositeSubjectOnSolidColor(cutout, chosenColor);
  if (!flattened) {
    return { dataUrl: canvas.toDataURL("image/png"), appliedColor: chosenColor, hdTier };
  }
  return {
    dataUrl: flattened.toDataURL("image/png"),
    cutoutUrl: cutout.toDataURL("image/png"),
    appliedColor: chosenColor,
    hdTier,
  };
}

/**
 * Cover-crop a source photo into the exact passport aspect box, optionally
 * zoomed/panned inside the frame, then flatten its studio background onto the
 * selected solid colour.
 */
export async function renderPhotoWithSolidBackground(options: {
  sourceUrl: string;
  widthMm: number;
  heightMm: number;
  color: string;
  zoom?: number;
  offsetX?: number;
  offsetY?: number;
  verticalAnchor?: number;
  tolerance?: number;
}): Promise<string | null> {
  const result = await renderPhotoWithStudioBackground(options);
  return result?.dataUrl ?? null;
}

/**
 * Recolour an already-flattened photo (e.g. a red passport backdrop) to a new
 * solid colour at draw/export time. Used by the per-photo BG switcher pills.
 *
 * The flat backdrop is replaced with an edge-seeded flood fill first so a white
 * shirt on a white/grey backdrop is never tinted along with the background. If
 * no connected backdrop is found we fall back to tinting every pixel close to
 * the detected border colour.
 */
export function recolorFlatBackground(img: HTMLImageElement, targetColor: string): HTMLCanvasElement | null {
  if (!img.naturalWidth || !img.naturalHeight) return null;
  const maxWidth = 900;
  const scale = Math.min(1, maxWidth / img.naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  if (replaceFlatBackgroundOnCanvas(canvas, targetColor, 46)) {
    return canvas;
  }

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    return null;
  }
  const data = imageData.data;
  const seeds = narrowToDominantSeeds(detectBorderColors(data, canvas.width, canvas.height));
  if (seeds.length === 0) return canvas;

  const target = hexToRgb(targetColor);
  const threshold = 58;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const { distance } = nearestSeedDistance(r, g, b, seeds);
    if (distance > threshold) continue;
    const ratio = clamp((distance - threshold * 0.65) / (threshold * 0.35 || 1), 0, 1);
    data[i] = Math.round(r * ratio + target.r * (1 - ratio));
    data[i + 1] = Math.round(g * ratio + target.g * (1 - ratio));
    data[i + 2] = Math.round(b * ratio + target.b * (1 - ratio));
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

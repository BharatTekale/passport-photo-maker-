/**
 * Offline-first smart ID card scan engine.
 *
 * Provides pure pixel-buffer algorithms (unit-testable in Node) plus thin browser
 * wrappers for:
 *  - Splitting a single photo/scan that contains two CR80 cards
 *  - Fast heuristics to decide which card is the Front and which is the Back
 *  - Gentle lighting/shadow/white-balance/levels/sharpen correction
 *
 * No network calls and no external CV dependencies.
 */

import { detectDocumentQuad, type QuadCorners } from "./perspectiveWarp";

export interface CardBox {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export interface DetectedCardRegion {
  box: CardBox;
  corners: QuadCorners;
  aspect: number;
  areaRatio: number;
}

export interface CardRegionDetection {
  regions: DetectedCardRegion[];
  mode: "two" | "single" | "none";
}

export interface CardSideEvidence {
  frontScore: number;
  backScore: number;
  skin: number;
  header: number;
  qr: number;
  barcode: number;
  text: number;
}

export interface CardPairClassification {
  frontIndex: 0 | 1;
  matched: boolean;
  confidence: number;
  scores: [CardSideEvidence, CardSideEvidence];
}

export interface AutoCardCorrectionOptions {
  autoCorrect?: boolean;
  colorBoost?: number; // -20..60
  sharpness?: number; // 0..80
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const clamp01 = (value: number) => clamp(value, 0, 1);
const CR80_ASPECT = 85.6 / 54;

/* -------------------------------------------------------------------------- */
/* Background / mask helpers                                                   */
/* -------------------------------------------------------------------------- */

function medianOf(values: number[]): number {
  if (values.length === 0) return 128;
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

function estimateBackground(data: Uint8ClampedArray, width: number, height: number) {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const step = Math.max(1, Math.round(Math.min(width, height) / 90));
  const push = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    rs.push(data[idx]);
    gs.push(data[idx + 1]);
    bs.push(data[idx + 2]);
  };
  // Sample a ring just inside the outer edge. Screenshots/scans often carry a
  // dark 1-2px frame at x=0/y=0; sampling the outermost pixels would mistake
  // that frame for the background and mark the whole white page as content.
  const inset = Math.max(2, Math.round(Math.min(width, height) * 0.015));
  const x0 = Math.min(width - 1, inset);
  const x1 = Math.max(0, width - 1 - inset);
  const y0 = Math.min(height - 1, inset);
  const y1 = Math.max(0, height - 1 - inset);
  for (let x = x0; x <= x1; x += step) {
    push(x, y0);
    push(x, y1);
  }
  for (let y = y0; y <= y1; y += step) {
    push(x0, y);
    push(x1, y);
  }
  return { r: medianOf(rs), g: medianOf(gs), b: medianOf(bs) };
}

function buildLuma(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const luma = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) | 0;
  }
  return luma;
}

function buildContentMasks(data: Uint8ClampedArray, width: number, height: number) {
  const bg = estimateBackground(data, width, height);
  const total = width * height;
  const fg = new Uint8Array(total);
  const edge = new Uint8Array(total);
  const luma = buildLuma(data, width, height);

  let fgCount = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const p = i * 4;
      const dist =
        Math.abs(data[p] - bg.r) * 0.35 +
        Math.abs(data[p + 1] - bg.g) * 0.45 +
        Math.abs(data[p + 2] - bg.b) * 0.2;
      if (dist > 36) {
        fg[i] = 1;
        fgCount++;
      }
      if (x + 1 < width && y + 1 < height) {
        const dx = Math.abs(luma[i + 1] - luma[i]);
        const dy = Math.abs(luma[i + width] - luma[i]);
        if (dx + dy > 46) edge[i] = 1;
      }
    }
  }

  return { fg, edge, luma, fgCoverage: fgCount / total };
}

/* -------------------------------------------------------------------------- */
/* Connected components                                                       */
/* -------------------------------------------------------------------------- */

interface RawComponent {
  count: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  tl: { x: number; y: number };
  tr: { x: number; y: number };
  br: { x: number; y: number };
  bl: { x: number; y: number };
}

interface ComponentCollection {
  components: RawComponent[];
  /** Component index per pixel, -1 for background. */
  labels: Int32Array;
}

function collectComponents(mask: Uint8Array, width: number, height: number): ComponentCollection {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const labels = new Int32Array(total);
  labels.fill(-1);
  const components: RawComponent[] = [];

  for (let start = 0; start < total; start++) {
    if (!mask[start] || visited[start]) continue;
    const componentIndex = components.length;
    let head = 0;
    let tail = 0;
    visited[start] = 1;
    queue[tail++] = start;

    let count = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    let minSum = Infinity;
    let maxSum = -Infinity;
    let minDiff = Infinity;
    let maxDiff = -Infinity;
    let tl = { x: 0, y: 0 };
    let tr = { x: 0, y: 0 };
    let br = { x: 0, y: 0 };
    let bl = { x: 0, y: 0 };

    while (head < tail) {
      const curr = queue[head++];
      const x = curr % width;
      const y = (curr - x) / width;
      labels[curr] = componentIndex;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const sum = x + y;
      const diff = x - y;
      if (sum < minSum) {
        minSum = sum;
        tl = { x, y };
      }
      if (sum > maxSum) {
        maxSum = sum;
        br = { x, y };
      }
      if (diff > maxDiff) {
        maxDiff = diff;
        tr = { x, y };
      }
      if (diff < minDiff) {
        minDiff = diff;
        bl = { x, y };
      }

      if (x > 0 && mask[curr - 1] && !visited[curr - 1]) {
        visited[curr - 1] = 1;
        queue[tail++] = curr - 1;
      }
      if (x + 1 < width && mask[curr + 1] && !visited[curr + 1]) {
        visited[curr + 1] = 1;
        queue[tail++] = curr + 1;
      }
      if (y > 0 && mask[curr - width] && !visited[curr - width]) {
        visited[curr - width] = 1;
        queue[tail++] = curr - width;
      }
      if (y + 1 < height && mask[curr + width] && !visited[curr + width]) {
        visited[curr + width] = 1;
        queue[tail++] = curr + width;
      }
    }

    components.push({ count, minX, maxX, minY, maxY, tl, tr, br, bl });
  }

  return { components, labels };
}

function componentFillRatio(c: RawComponent): number {
  const boxArea = Math.max(1, (c.maxX - c.minX + 1) * (c.maxY - c.minY + 1));
  return c.count / boxArea;
}

function componentAspect(c: RawComponent): number {
  return (c.maxX - c.minX + 1) / Math.max(1, c.maxY - c.minY + 1);
}

function componentAreaRatio(c: RawComponent, width: number, height: number): number {
  return c.count / (width * height);
}

/**
 * Page borders, screenshot frames and scanner edges are huge thin rectangles.
 * They must never be treated as card content, otherwise their bounding box
 * stretches the detected card area to the whole page.
 */
function isFrameLikeComponent(c: RawComponent, width: number, height: number): boolean {
  const boxW = (c.maxX - c.minX + 1) / width;
  const boxH = (c.maxY - c.minY + 1) / height;
  const fill = componentFillRatio(c);
  const touchesLeft = c.minX <= 1;
  const touchesRight = c.maxX >= width - 2;
  const touchesTop = c.minY <= 1;
  const touchesBottom = c.maxY >= height - 2;

  if (boxW > 0.985 || boxH > 0.985) return true;
  if (boxW > 0.94 && boxH > 0.94 && fill < 0.4) return true;
  if (touchesLeft && touchesRight && touchesTop && touchesBottom) return true;
  if (
    (boxW > 0.9 && boxH < 0.22 && fill < 0.12) ||
    (boxH > 0.9 && boxW < 0.22 && fill < 0.12)
  ) {
    return true;
  }
  return false;
}

interface ContentBand {
  box: CardBox;
  rowScore: number;
}

/**
 * Finds dense horizontal content bands (e.g. two cards printed near the top of
 * a mostly-blank A4 page, or two stacked cards). Page-frame pixels are excluded
 * through `frameFlags`.
 */
function findDenseBandBoxes(
  collection: ComponentCollection,
  frameFlags: Uint8Array,
  width: number,
  height: number
): ContentBand[] {
  const { components, labels } = collection;
  if (components.length === 0) return [];

  const rowCounts = new Float64Array(height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    for (let x = 0; x < width; x++) {
      const label = labels[row + x];
      if (label >= 0 && !frameFlags[label]) count++;
    }
    rowCounts[y] = count;
  }

  const rowThreshold = Math.max(2, width * 0.004);
  const minBandHeight = Math.max(8, height * 0.06);
  const bands: ContentBand[] = [];
  let runStart = -1;
  let runScore = 0;
  const pushRun = (runEnd: number) => {
    const bandHeight = runEnd - runStart + 1;
    if (bandHeight < minBandHeight) return;
    const colThreshold = Math.max(1, bandHeight * 0.005);
    let minX = width;
    let maxX = -1;
    for (let x = 0; x < width; x++) {
      let count = 0;
      for (let y = runStart; y <= runEnd; y++) {
        const label = labels[y * width + x];
        if (label >= 0 && !frameFlags[label]) count++;
      }
      if (count >= colThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    if (maxX <= minX) return;
    bands.push({
      box: {
        x: minX / width,
        y: runStart / height,
        w: (maxX - minX + 1) / width,
        h: bandHeight / height,
      },
      rowScore: runScore,
    });
  };

  for (let y = 0; y <= height; y++) {
    const active = y < height && rowCounts[y] >= rowThreshold;
    if (active) {
      if (runStart < 0) {
        runStart = y;
        runScore = 0;
      }
      runScore += rowCounts[y];
    }
    if ((!active || y === height) && runStart >= 0) {
      pushRun(y - 1);
      runStart = -1;
    }
  }

  return bands.sort((a, b) => b.rowScore - a.rowScore);
}

/**
 * Two stacked cards on a white page show up as two dense row bands. Returns
 * them directly so each slot gets the card, not half of the blank page.
 */
function cardPairFromBands(
  bands: ContentBand[],
  mask: Uint8Array,
  width: number,
  height: number
): [DetectedCardRegion, DetectedCardRegion] | null {
  let best: { pair: [ContentBand, ContentBand]; score: number } | null = null;
  for (let i = 0; i < bands.length; i++) {
    for (let j = i + 1; j < bands.length; j++) {
      const a = bands[i];
      const b = bands[j];
      const ra = regionFromBox(a.box, width, height);
      const rb = regionFromBox(b.box, width, height);
      if (ra.aspect < 1.1 || ra.aspect > 2.2) continue;
      if (rb.aspect < 1.1 || rb.aspect > 2.2) continue;
      const upper = a.box.y <= b.box.y ? a : b;
      const lower = a.box.y <= b.box.y ? b : a;
      const gap = lower.box.y - (upper.box.y + upper.box.h);
      if (gap < -0.01 || gap > 0.35) continue;
      const overlapX = Math.max(
        0,
        Math.min(upper.box.x + upper.box.w, lower.box.x + lower.box.w) -
          Math.max(upper.box.x, lower.box.x)
      );
      if (overlapX / Math.max(1e-6, Math.min(upper.box.w, lower.box.w)) < 0.6) continue;
      const pair: [DetectedCardRegion, DetectedCardRegion] = [
        regionFromBox(upper.box, width, height),
        regionFromBox(lower.box, width, height),
      ];
      if (!splitLooksValid(pair, mask, width, height)) continue;
      const score =
        upper.rowScore +
        lower.rowScore +
        (1 - Math.abs(ra.aspect - rb.aspect)) * 100 +
        (1 - Math.abs((ra.aspect + rb.aspect) / 2 - CR80_ASPECT)) * 200;
      if (!best || score > best.score) best = { pair: [upper, lower], score };
    }
  }
  if (!best) return null;
  const [upper, lower] = best.pair;
  return [
    regionFromBox(upper.box, width, height),
    regionFromBox(lower.box, width, height),
  ];
}

function unionComponentBox(
  components: RawComponent[],
  width: number,
  height: number
): CardBox | null {
  if (components.length === 0) return null;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (const c of components) {
    if (c.minX < minX) minX = c.minX;
    if (c.minY < minY) minY = c.minY;
    if (c.maxX > maxX) maxX = c.maxX;
    if (c.maxY > maxY) maxY = c.maxY;
  }
  if (maxX <= minX || maxY <= minY) return null;
  return {
    x: minX / width,
    y: minY / height,
    w: (maxX - minX + 1) / width,
    h: (maxY - minY + 1) / height,
  };
}

function regionMaskCoverage(
  mask: Uint8Array,
  width: number,
  height: number,
  box: CardBox
): number {
  const x0 = Math.max(0, Math.round(box.x * width));
  const y0 = Math.max(0, Math.round(box.y * height));
  const x1 = Math.min(width, Math.round((box.x + box.w) * width));
  const y1 = Math.min(height, Math.round((box.y + box.h) * height));
  if (x1 <= x0 || y1 <= y0) return 0;
  const insetX = Math.max(1, Math.round((x1 - x0) * 0.04));
  const insetY = Math.max(1, Math.round((y1 - y0) * 0.04));
  const sx0 = x0 + insetX;
  const sy0 = y0 + insetY;
  const sx1 = Math.max(sx0 + 1, x1 - insetX);
  const sy1 = Math.max(sy0 + 1, y1 - insetY);
  let hits = 0;
  let total = 0;
  for (let y = sy0; y < sy1; y++) {
    const row = y * width;
    for (let x = sx0; x < sx1; x++) {
      if (mask[row + x]) hits++;
      total++;
    }
  }
  return hits / Math.max(1, total);
}

function quadFromBox(box: CardBox): QuadCorners {
  return [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ];
}

function quadAreaRatio(quad: QuadCorners, width: number, height: number): number {
  const pts = quad.map((p) => ({ x: p.x * width, y: p.y * height }));
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

function isConvexQuad(quad: QuadCorners, width: number, height: number): boolean {
  const pts = quad.map((p) => ({ x: p.x * width, y: p.y * height }));
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 2) return false;
    const nextSign = Math.sign(cross);
    if (sign === 0) sign = nextSign;
    else if (nextSign !== sign) return false;
  }
  return true;
}

function expandQuad(quad: QuadCorners, factor = 1.015): QuadCorners {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  return quad.map((p) => ({
    x: clamp01(cx + (p.x - cx) * factor),
    y: clamp01(cy + (p.y - cy) * factor),
  })) as QuadCorners;
}

function componentToQuad(c: RawComponent, width: number, height: number): QuadCorners {
  const boxArea = Math.max(1, (c.maxX - c.minX + 1) * (c.maxY - c.minY + 1));
  const corners: QuadCorners = [
    { x: c.tl.x / width, y: c.tl.y / height },
    { x: c.tr.x / width, y: c.tr.y / height },
    { x: c.br.x / width, y: c.br.y / height },
    { x: c.bl.x / width, y: c.bl.y / height },
  ];
  const quadArea = quadAreaRatio(corners, width, height);
  if (!isConvexQuad(corners, width, height) || quadArea / boxArea < 0.55) {
    return quadFromBox({
      x: c.minX / width,
      y: c.minY / height,
      w: (c.maxX - c.minX + 1) / width,
      h: (c.maxY - c.minY + 1) / height,
    });
  }
  return expandQuad(corners);
}

function regionFromComponent(c: RawComponent, width: number, height: number): DetectedCardRegion {
  const box: CardBox = {
    x: c.minX / width,
    y: c.minY / height,
    w: (c.maxX - c.minX + 1) / width,
    h: (c.maxY - c.minY + 1) / height,
  };
  return {
    box,
    corners: componentToQuad(c, width, height),
    aspect: componentAspect(c),
    areaRatio: componentAreaRatio(c, width, height),
  };
}

/* -------------------------------------------------------------------------- */
/* Region detection                                                           */
/* -------------------------------------------------------------------------- */

function overlapRatio(a: CardBox, b: CardBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  if (x2 <= x1 || y2 <= y1) return 0;
  const intersect = (x2 - x1) * (y2 - y1);
  return intersect / Math.max(1e-6, Math.min(a.w * a.h, b.w * b.h));
}

function cardAspectScore(aspect: number): number {
  const distance = Math.min(Math.abs(aspect - CR80_ASPECT), Math.abs(aspect - 1 / CR80_ASPECT));
  return clamp(1 - distance / 0.9, 0, 1);
}

function validComponent(c: RawComponent, width: number, height: number): boolean {
  const area = componentAreaRatio(c, width, height);
  const boxW = (c.maxX - c.minX + 1) / width;
  const boxH = (c.maxY - c.minY + 1) / height;
  const aspect = componentAspect(c);
  const fill = componentFillRatio(c);
  if (area < 0.018 || area > 0.62) return false;
  if (boxW < 0.1 || boxH < 0.07) return false;
  if (boxW > 0.985 && boxH > 0.985) return false;
  if (aspect < 0.42 || aspect > 2.8) return false;
  if (fill < 0.38) return false;
  return cardAspectScore(aspect) > 0.2;
}

function findGapFraction(
  mask: Uint8Array,
  width: number,
  height: number,
  box: CardBox,
  axis: "vertical" | "horizontal"
): number {
  const x0 = Math.max(0, Math.round(box.x * width));
  const y0 = Math.max(0, Math.round(box.y * height));
  const x1 = Math.min(width, Math.round((box.x + box.w) * width));
  const y1 = Math.min(height, Math.round((box.y + box.h) * height));
  if (x1 - x0 < 20 || y1 - y0 < 20) return 0.5;

  const bins = 80;
  const scores = new Float32Array(bins);
  if (axis === "vertical") {
    const stride = Math.max(1, Math.floor((y1 - y0) / 120));
    for (let x = x0; x < x1; x++) {
      let hits = 0;
      let samples = 0;
      for (let y = y0; y < y1; y += stride) {
        hits += mask[y * width + x] ? 1 : 0;
        samples++;
      }
      const bin = Math.min(bins - 1, Math.floor(((x - x0) / (x1 - x0)) * bins));
      scores[bin] += hits / Math.max(1, samples);
    }
  } else {
    const stride = Math.max(1, Math.floor((x1 - x0) / 120));
    for (let y = y0; y < y1; y++) {
      let hits = 0;
      let samples = 0;
      for (let x = x0; x < x1; x += stride) {
        hits += mask[y * width + x] ? 1 : 0;
        samples++;
      }
      const bin = Math.min(bins - 1, Math.floor(((y - y0) / (y1 - y0)) * bins));
      scores[bin] += hits / Math.max(1, samples);
    }
  }

  // Smooth the projection and only search the central band so we do not split
  // near a card edge.
  const smoothed = new Float32Array(bins);
  for (let i = 0; i < bins; i++) {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(bins - 1, i + 2); k++) {
      sum += scores[k];
      n++;
    }
    smoothed[i] = sum / n;
  }

  let bestBin = Math.round(bins * 0.5);
  let bestScore = Infinity;
  for (let i = Math.round(bins * 0.36); i <= Math.round(bins * 0.64); i++) {
    if (smoothed[i] < bestScore) {
      bestScore = smoothed[i];
      bestBin = i;
    }
  }
  // A merged pair of touching cards has no empty corridor; splitting at the
  // midpoint is still correct for two equal CR80 cards.
  if (bestScore > 0.28) return 0.5;
  return (bestBin + 0.5) / bins;
}

function splitRegion(
  region: DetectedCardRegion,
  axis: "vertical" | "horizontal",
  mask: Uint8Array,
  width: number,
  height: number
): [DetectedCardRegion, DetectedCardRegion] {
  const fraction = findGapFraction(mask, width, height, region.box, axis);
  if (axis === "vertical") {
    const leftW = region.box.w * fraction;
    const rightW = region.box.w - leftW;
    return [
      {
        box: { x: region.box.x, y: region.box.y, w: leftW, h: region.box.h },
        corners: quadFromBox({ x: region.box.x, y: region.box.y, w: leftW, h: region.box.h }),
        aspect: (leftW * width) / Math.max(1, region.box.h * height),
        areaRatio: region.areaRatio * fraction,
      },
      {
        box: { x: region.box.x + leftW, y: region.box.y, w: rightW, h: region.box.h },
        corners: quadFromBox({
          x: region.box.x + leftW,
          y: region.box.y,
          w: rightW,
          h: region.box.h,
        }),
        aspect: (rightW * width) / Math.max(1, region.box.h * height),
        areaRatio: region.areaRatio * (1 - fraction),
      },
    ];
  }
  const topH = region.box.h * fraction;
  const bottomH = region.box.h - topH;
  return [
    {
      box: { x: region.box.x, y: region.box.y, w: region.box.w, h: topH },
      corners: quadFromBox({ x: region.box.x, y: region.box.y, w: region.box.w, h: topH }),
      aspect: (region.box.w * width) / Math.max(1, topH * height),
      areaRatio: region.areaRatio * fraction,
    },
    {
      box: { x: region.box.x, y: region.box.y + topH, w: region.box.w, h: bottomH },
      corners: quadFromBox({
        x: region.box.x,
        y: region.box.y + topH,
        w: region.box.w,
        h: bottomH,
      }),
      aspect: (region.box.w * width) / Math.max(1, bottomH * height),
      areaRatio: region.areaRatio * (1 - fraction),
    },
  ];
}

function sortRegionsForReadingOrder(regions: [DetectedCardRegion, DetectedCardRegion]): [
  DetectedCardRegion,
  DetectedCardRegion,
] {
  const [a, b] = regions;
  const acx = a.box.x + a.box.w / 2;
  const acy = a.box.y + a.box.h / 2;
  const bcx = b.box.x + b.box.w / 2;
  const bcy = b.box.y + b.box.h / 2;
  const dx = Math.abs(acx - bcx);
  const dy = Math.abs(acy - bcy);
  return dy > dx
    ? acy <= bcy
      ? [a, b]
      : [b, a]
    : acx <= bcx
      ? [a, b]
      : [b, a];
}

function splitLooksValid(
  regions: [DetectedCardRegion, DetectedCardRegion],
  mask: Uint8Array,
  width: number,
  height: number
): boolean {
  return regions.every((r) => {
    if (r.aspect < 1.05 || r.aspect > 2.35) return false;
    if (r.box.w < 0.06 || r.box.h < 0.06) return false;
    // Reject bogus halves such as the blank lower half of an A4 page. A real
    // card always carries some text, photo, QR or edge detail.
    return regionMaskCoverage(mask, width, height, r.box) >= 0.006;
  });
}

function regionFromBox(box: CardBox, width: number, height: number): DetectedCardRegion {
  return {
    box,
    corners: quadFromBox(box),
    aspect: (box.w * width) / Math.max(1, box.h * height),
    areaRatio: box.w * box.h,
  };
}

function trySplitForPair(
  region: DetectedCardRegion,
  mask: Uint8Array,
  width: number,
  height: number
): [DetectedCardRegion, DetectedCardRegion] | null {
  if (region.aspect >= 2.4) {
    const split = splitRegion(region, "vertical", mask, width, height);
    if (splitLooksValid(split, mask, width, height)) return split;
  }
  if (region.aspect <= 0.88) {
    const split = splitRegion(region, "horizontal", mask, width, height);
    if (splitLooksValid(split, mask, width, height)) return split;
  }
  return null;
}

function findBandPairFromBands(
  bands: ContentBand[],
  mask: Uint8Array,
  width: number,
  height: number
): [DetectedCardRegion, DetectedCardRegion] | null {
  const stacked = cardPairFromBands(bands, mask, width, height);
  if (stacked) return stacked;

  // Side-by-side pair: the densest band is wider than one CR80 card, so split
  // it at the central gap and validate both halves.
  let best: [DetectedCardRegion, DetectedCardRegion] | null = null;
  let bestScore = -Infinity;
  for (const band of bands) {
    const candidate = regionFromBox(band.box, width, height);
    const split = trySplitForPair(candidate, mask, width, height);
    if (!split) continue;
    const score =
      split.reduce((sum, r) => sum + cardAspectScore(r.aspect), 0) -
      (split[0].areaRatio + split[1].areaRatio) * 0.15;
    if (score > bestScore) {
      bestScore = score;
      best = split;
    }
  }
  return best;
}

function findBandPair(
  mask: Uint8Array,
  width: number,
  height: number
): [DetectedCardRegion, DetectedCardRegion] | null {
  const collection = collectComponents(mask, width, height);
  if (collection.components.length === 0) return null;
  const frameFlags = new Uint8Array(collection.components.length);
  for (let i = 0; i < collection.components.length; i++) {
    if (isFrameLikeComponent(collection.components[i], width, height)) frameFlags[i] = 1;
  }
  const bands = findDenseBandBoxes(collection, frameFlags, width, height);
  return findBandPairFromBands(bands, mask, width, height);
}

/**
 * Detects one or two card-shaped regions from an RGBA pixel buffer.
 * Handles two separate cards, a touching side-by-side pair, a stacked pair,
 * and a tightly-cropped single card.
 */
export function detectCardRegionsFromPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number
): CardRegionDetection {
  if (width < 48 || height < 40 || data.length < width * height * 4) {
    return { regions: [], mode: "none" };
  }

  const { fg, edge, fgCoverage } = buildContentMasks(data, width, height);
  const { components: rawComponents } = collectComponents(fg, width, height);
  const components = rawComponents
    .filter((c) => validComponent(c, width, height))
    .sort((a, b) => {
      const score = (c: RawComponent) => {
        const aspect = cardAspectScore(componentAspect(c));
        const fill = componentFillRatio(c);
        return componentAreaRatio(c, width, height) * (0.35 + aspect * 0.65) * (0.6 + fill * 0.4);
      };
      return score(b) - score(a);
    });

  if (components.length > 0) {
    const best = components[0];
    const bestRegion = regionFromComponent(best, width, height);
    const second = components
      .slice(1)
      .find(
        (c) =>
          c.count >= best.count * 0.35 &&
          overlapRatio(
            regionFromComponent(c, width, height).box,
            bestRegion.box
          ) < 0.2
      );

    if (second) {
      const secondRegion = regionFromComponent(second, width, height);
      return {
        regions: sortRegionsForReadingOrder([bestRegion, secondRegion]),
        mode: "two",
      };
    }

    const split = trySplitForPair(bestRegion, fg, width, height);
    if (split) return { regions: split, mode: "two" };

    // One card component can look valid while its partner is nearly white
    // (e.g. the QR side of an Aadhaar card). Check the dense content band for a
    // side-by-side pair before giving up and returning a single card.
    const bandPair = findBandPair(fg, width, height);
    if (bandPair) return { regions: bandPair, mode: "two" };
    return { regions: [bestRegion], mode: "single" };
  }

  // White card on white paper/background: use edge content when the colour mask
  // has almost nothing to grab onto.
  const fallbackMask = fgCoverage > 0.045 ? fg : edge;
  const collection = collectComponents(fallbackMask, width, height);
  const frameFlags = new Uint8Array(collection.components.length);
  for (let i = 0; i < collection.components.length; i++) {
    if (isFrameLikeComponent(collection.components[i], width, height)) frameFlags[i] = 1;
  }
  const fallbackComponents = collection.components
    .filter((c, i) => !frameFlags[i] && c.count > width * height * 0.0015)
    .sort((a, b) => b.count - a.count);

  // Two stacked cards on a white page show up as two dense row bands; a
  // side-by-side pair shows up as one wide band. Try both, and also try the
  // union of the strongest non-frame components. The page border can never
  // stretch the crop to the whole page.
  const bands = findDenseBandBoxes(collection, frameFlags, width, height);
  const bandPair = findBandPairFromBands(bands, fallbackMask, width, height);
  if (bandPair) return { regions: bandPair, mode: "two" };

  const unionBox = unionComponentBox(fallbackComponents.slice(0, 12), width, height);
  if (unionBox) {
    const split = trySplitForPair(
      regionFromBox(unionBox, width, height),
      fallbackMask,
      width,
      height
    );
    if (split) return { regions: split, mode: "two" };
  }

  let contentBox: CardBox | null = null;
  const candidateBoxes = [...bands.map((b) => b.box), unionBox].filter(
    (box): box is CardBox => box !== null
  );
  if (candidateBoxes.length > 0) {
    contentBox = [...candidateBoxes].sort((a, b) => {
      const score = (box: CardBox) => {
        const aspect = (box.w * width) / Math.max(1, box.h * height);
        return cardAspectScore(aspect) - box.w * box.h * 0.1;
      };
      return score(b) - score(a);
    })[0];
  }

  if (!contentBox) {
    // Tight single-card upload: the card is the frame.
    const frameAspect = width / height;
    if (frameAspect >= 1.12 && frameAspect <= 2.2) {
      contentBox = { x: 0.02, y: 0.02, w: 0.96, h: 0.96 };
    } else {
      return { regions: [], mode: "none" };
    }
  }

  return { regions: [regionFromBox(contentBox, width, height)], mode: "single" };
}

/**
 * Browser wrapper: downsamples the source image to <= 900px and detects regions.
 * If detection is inconclusive, existing perspective-quad detection is used as a
 * safe single-card fallback.
 */
export function detectCardRegions(img: HTMLImageElement): CardRegionDetection {
  const naturalW = Math.max(1, img.naturalWidth || img.width);
  const naturalH = Math.max(1, img.naturalHeight || img.height);
  const scale = Math.min(1, 900 / Math.max(naturalW, naturalH, 1));
  const w = Math.max(32, Math.round(naturalW * scale));
  const h = Math.max(32, Math.round(naturalH * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { regions: [], mode: "none" };
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  try {
    const result = detectCardRegionsFromPixels(ctx.getImageData(0, 0, w, h).data, w, h);
    if (result.regions.length > 0) return result;
  } catch {
    // fall through to quad detection
  }

  const corners = detectDocumentQuad(img);
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const box: CardBox = {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
  return {
    regions: [
      {
        box,
        corners,
        aspect: (box.w * naturalW) / Math.max(1, box.h * naturalH),
        areaRatio: box.w * box.h,
      },
    ],
    mode: "single",
  };
}

/* -------------------------------------------------------------------------- */
/* Region crop (manual-editing friendly)                                      */
/* -------------------------------------------------------------------------- */

export interface CardRegionCrop {
  canvas: HTMLCanvasElement;
  corners: QuadCorners;
  box: CardBox;
}

/**
 * Crops a detected card region with a small margin so manual 4-corner handles
 * still have context on both sides of the card edge.
 */
export function cropCardRegionForEditing(
  img: HTMLImageElement,
  region: DetectedCardRegion,
  padding = 0.07
): CardRegionCrop {
  const padX = region.box.w * padding;
  const padY = region.box.h * padding;
  const box: CardBox = {
    x: clamp01(region.box.x - padX),
    y: clamp01(region.box.y - padY),
    w: clamp01(Math.min(1 - Math.max(0, region.box.x - padX), region.box.w + padX * 2)),
    h: clamp01(Math.min(1 - Math.max(0, region.box.y - padY), region.box.h + padY * 2)),
  };
  const srcW = Math.max(1, img.naturalWidth || img.width);
  const srcH = Math.max(1, img.naturalHeight || img.height);
  const sx = Math.round(box.x * srcW);
  const sy = Math.round(box.y * srcH);
  const sw = Math.max(20, Math.min(srcW - sx, Math.round(box.w * srcW)));
  const sh = Math.max(20, Math.min(srcH - sy, Math.round(box.h * srcH)));

  const maxOut = 1800;
  const outScale = Math.min(1, maxOut / Math.max(sw, sh));
  const outW = Math.max(20, Math.round(sw * outScale));
  const outH = Math.max(20, Math.round(sh * outScale));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
  }

  const mapPoint = (p: { x: number; y: number }) => ({
    x: clamp01((p.x - box.x) / Math.max(1e-6, box.w)),
    y: clamp01((p.y - box.y) / Math.max(1e-6, box.h)),
  });
  return {
    canvas,
    corners: region.corners.map(mapPoint) as QuadCorners,
    box,
  };
}

/* -------------------------------------------------------------------------- */
/* Front vs Back classifier                                                   */
/* -------------------------------------------------------------------------- */

function isSkinPixel(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return (
    y > 55 &&
    cb >= 74 &&
    cb <= 134 &&
    cr >= 132 &&
    cr <= 182 &&
    r > 62 &&
    g > 30 &&
    b > 15 &&
    r > g &&
    r > b &&
    max - min > 14 &&
    r - b > 9
  );
}

function analyzeCardPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number
): CardSideEvidence {
  const total = width * height;
  const step = Math.max(1, Math.floor(Math.sqrt(total / 90000)));
  const gridX = 18;
  const gridY = 11;

  // Portrait/skin evidence in the typical left/right photo boxes.
  const skinCells = new Float32Array(gridX * gridY);
  for (let y = 0; y < height; y += step) {
    const cellY = Math.min(gridY - 1, Math.floor((y / height) * gridY));
    for (let x = 0; x < width; x += step) {
      const p = (y * width + x) * 4;
      if (!isSkinPixel(data[p], data[p + 1], data[p + 2])) continue;
      const nx = x / width;
      if (nyInPhotoBand(y / height)) {
        if (nx < 0.48 || nx > 0.52) {
          const cellX = Math.min(gridX - 1, Math.floor(nx * gridX));
          skinCells[cellY * gridX + cellX] += 1;
        }
      }
    }
  }
  const cellArea = Math.max(
    1,
    (width / gridX / step) * (height / gridY / step)
  );
  let bestSkinBlock = 0;
  for (let gy = 0; gy < gridY - 2; gy++) {
    for (let gx = 0; gx < gridX - 2; gx++) {
      let sum = 0;
      for (let yy = 0; yy < 3; yy++) {
        for (let xx = 0; xx < 3; xx++) {
          sum += skinCells[(gy + yy) * gridX + gx + xx];
        }
      }
      bestSkinBlock = Math.max(bestSkinBlock, sum / (cellArea * 9));
    }
  }
  const skin = clamp01((bestSkinBlock - 0.035) / 0.34);

  // Header colour: tricolour band, blue PAN header, or emblem contrast.
  let saffron = 0;
  let green = 0;
  let blue = 0;
  let headerSamples = 0;
  const headerBottom = Math.max(2, Math.round(height * 0.3));
  for (let y = Math.max(0, Math.round(height * 0.02)); y < headerBottom; y += step) {
    for (let x = 0; x < width; x += step) {
      const p = (y * width + x) * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      headerSamples++;
      if (r > 145 && r > g + 34 && b < 120 && g > 40) saffron++;
      if (g > 72 && g > r * 0.9 && g > b * 1.12 && r < 150) green++;
      if (b > 92 && b > r + 18 && b > g + 6) blue++;
    }
  }
  const saffronDensity = saffron / Math.max(1, headerSamples);
  const greenDensity = green / Math.max(1, headerSamples);
  const blueDensity = blue / Math.max(1, headerSamples);
  const tricolor = Math.min(clamp01((saffronDensity - 0.004) / 0.035), clamp01((greenDensity - 0.004) / 0.035));
  const blueHeader = clamp01((blueDensity - 0.08) / 0.28);
  const header = Math.max(tricolor, blueHeader * 0.82);

  // Edge/dark grid used for QR, barcode and text density.
  const luma = buildLuma(data, width, height);
  const cells = new Float32Array(gridX * gridY);
  const darkCells = new Float32Array(gridX * gridY);
  const cellCounts = new Float32Array(gridX * gridY);
  const sampleW = width - 1;
  const sampleH = height - 1;
  for (let y = 0; y < sampleH; y += step) {
    const cellY = Math.min(gridY - 1, Math.floor((y / height) * gridY));
    for (let x = 0; x < sampleW; x += step) {
      const i = y * width + x;
      const dx = Math.abs(luma[i + 1] - luma[i]) > 38 ? 1 : 0;
      const dy = Math.abs(luma[i + width] - luma[i]) > 38 ? 1 : 0;
      const cell = cellY * gridX + Math.min(gridX - 1, Math.floor((x / width) * gridX));
      cells[cell] += dx + dy;
      darkCells[cell] += luma[i] < 118 ? 1 : 0;
      cellCounts[cell]++;
    }
  }
  for (let i = 0; i < cells.length; i++) {
    cells[i] = cells[i] / Math.max(1, cellCounts[i] * 2);
    darkCells[i] = darkCells[i] / Math.max(1, cellCounts[i]);
  }

  let bestQr = 0;
  for (let gy = 0; gy < gridY - 2; gy++) {
    for (let gx = 0; gx < gridX - 2; gx++) {
      let edgeSum = 0;
      let darkSum = 0;
      for (let yy = 0; yy < 3; yy++) {
        for (let xx = 0; xx < 3; xx++) {
          edgeSum += cells[(gy + yy) * gridX + gx + xx];
          darkSum += darkCells[(gy + yy) * gridX + gx + xx];
        }
      }
      const avgEdge = edgeSum / 9;
      const avgDark = darkSum / 9;
      const balance = clamp01(1 - Math.abs(avgDark - 0.48) * 1.55);
      const qr = clamp01((avgEdge - 0.13) / 0.4) * balance;
      bestQr = Math.max(bestQr, qr);
    }
  }
  const qr = bestQr;

  // Wide 1D barcode: a short horizontal band with many transitions.
  let barcode = 0;
  const minBandRows = Math.max(3, Math.round(height * 0.025));
  const maxBandRows = Math.max(minBandRows + 1, Math.round(height * 0.14));
  for (let bandH = minBandRows; bandH <= maxBandRows; bandH += Math.max(1, Math.round(bandH / 3))) {
    for (let y = 0; y + bandH < height; y += Math.max(2, Math.round(height / 45))) {
      let transitions = 0;
      let samples = 0;
      for (let yy = y; yy < y + bandH; yy += Math.max(1, Math.round(bandH / 3))) {
        for (let x = 1; x < width - 1; x += step) {
          if (Math.abs(luma[yy * width + x + 1] - luma[yy * width + x]) > 46) transitions++;
          samples++;
        }
      }
      const density = transitions / Math.max(1, samples);
      const bandScore = clamp01((density - 0.16) / 0.3) * clamp01(bandH / (height * 0.08));
      barcode = Math.max(barcode, bandScore);
    }
  }

  let textEdges = 0;
  let textSamples = 0;
  for (let y = Math.round(height * 0.28); y < height - 1; y += step) {
    for (let x = 0; x < width - 1; x += step) {
      const i = y * width + x;
      textEdges += Math.abs(luma[i + 1] - luma[i]) > 34 ? 1 : 0;
      textEdges += Math.abs(luma[i + width] - luma[i]) > 34 ? 1 : 0;
      textSamples += 2;
    }
  }
  const text = clamp01((textEdges / Math.max(1, textSamples) - 0.12) / 0.3);

  const frontScore = clamp01(skin * 0.68 + header * 0.22 + text * 0.02);
  const backScore = clamp01(qr * 0.58 + barcode * 0.17 + text * 0.11 + (1 - skin) * 0.14);

  return { frontScore, backScore, skin, header, qr, barcode, text };
}

function nyInPhotoBand(ny: number): boolean {
  return ny >= 0.12 && ny <= 0.92;
}

/**
 * Scores two card canvases and assigns the more front-like card to Front.
 * Pure logic lives here so it is easy to unit test with synthetic cards.
 */
export function classifyCardPairFromPixels(
  a: { data: Uint8ClampedArray; width: number; height: number },
  b: { data: Uint8ClampedArray; width: number; height: number }
): CardPairClassification {
  const scores: [CardSideEvidence, CardSideEvidence] = [
    analyzeCardPixels(a.data, a.width, a.height),
    analyzeCardPixels(b.data, b.width, b.height),
  ];
  const frontness = (s: CardSideEvidence) => s.frontScore - s.backScore * 0.35;
  const diff = frontness(scores[0]) - frontness(scores[1]);
  const matched = Math.abs(diff) >= 0.045;
  return {
    frontIndex: diff >= 0 ? 0 : 1,
    matched,
    confidence: clamp01(0.5 + Math.abs(diff) * 1.8),
    scores,
  };
}

export function classifyCardPairFromCanvases(
  a: HTMLCanvasElement,
  b: HTMLCanvasElement
): CardPairClassification {
  const size = { width: 360, height: 227 };
  const extract = (canvas: HTMLCanvasElement) => {
    const probe = document.createElement("canvas");
    probe.width = size.width;
    probe.height = size.height;
    const ctx = probe.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return { data: new Uint8ClampedArray(size.width * size.height * 4), ...size };
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(canvas, 0, 0, size.width, size.height);
    return { data: ctx.getImageData(0, 0, size.width, size.height).data, ...size };
  };
  return classifyCardPairFromPixels(extract(a), extract(b));
}

/* -------------------------------------------------------------------------- */
/* Auto-correct: shadow / white balance / levels / saturation / sharpen        */
/* -------------------------------------------------------------------------- */

function buildLuminancePercentiles(luma: Float32Array): { low: number; high: number } {
  const hist = new Uint32Array(256);
  for (let i = 0; i < luma.length; i++) {
    hist[Math.max(0, Math.min(255, Math.round(luma[i])))]++;
  }
  const total = luma.length;
  let low = 0;
  let high = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= total * 0.04) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= total * 0.04) {
      high = v;
      break;
    }
  }
  return { low, high };
}

/**
 * Applies a gentle, colour-preserving correction directly to RGBA pixels.
 * Geometry/perspective is handled separately by the card warp.
 */
export function autoCorrectCardPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options: AutoCardCorrectionOptions = {}
): void {
  const total = width * height;
  if (total < 16 || data.length < total * 4) return;
  const auto = options.autoCorrect !== false;
  const colorBoost = clamp(options.colorBoost ?? 0, -20, 60);
  const userSharpness = clamp(options.sharpness ?? 0, 0, 80);
  if (!auto && colorBoost === 0 && userSharpness === 0) return;

  const luma = new Float32Array(total);
  const computeLuma = () => {
    for (let i = 0, p = 0; i < total; i++, p += 4) {
      luma[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
    }
  };
  computeLuma();

  if (auto) {
    // 1. Large-radius local illumination estimate via integral image.
    const integralW = width + 1;
    const integral = new Float64Array(integralW * (height + 1));
    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      for (let x = 0; x < width; x++) {
        rowSum += luma[y * width + x];
        integral[(y + 1) * integralW + x + 1] = integral[y * integralW + x + 1] + rowSum;
      }
    }
    const radius = Math.max(14, Math.round(Math.min(width, height) / 6));
    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      for (let x = 0; x < width; x++) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(width - 1, x + radius);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);
        const sum =
          integral[(y1 + 1) * integralW + x1 + 1] -
          integral[y0 * integralW + x1 + 1] -
          integral[(y1 + 1) * integralW + x0] +
          integral[y0 * integralW + x0];
        const local = sum / Math.max(1, area);
        if (local >= 205) continue;

        const p = (y * width + x) * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const saturation = max > 0 ? (max - min) / max : 0;
        // Saturated official card colours get less illumination lift.
        const chromaGuard = 1 - clamp(saturation, 0, 0.8) * 0.65;
        const shadowNeed = clamp((205 - local) / 205, 0, 1);
        const gain = 1 + shadowNeed * 0.46 * chromaGuard;
        if (gain > 1.005) {
          data[p] = clamp(r * gain, 0, 255);
          data[p + 1] = clamp(g * gain, 0, 255);
          data[p + 2] = clamp(b * gain, 0, 255);
        }
      }
    }
    computeLuma();

    // 2. Gray-world white balance using near-neutral bright pixels only.
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let samples = 0;
    for (let i = 0, p = 0; i < total; i++, p += 4) {
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const saturation = max > 0 ? (max - min) / max : 0;
      if (luma[i] >= 145 && luma[i] <= 252 && saturation <= 0.24) {
        sumR += r;
        sumG += g;
        sumB += b;
        samples++;
      }
    }
    if (samples >= total * 0.015) {
      const meanR = sumR / samples;
      const meanG = sumG / samples;
      const meanB = sumB / samples;
      const avg = (meanR + meanG + meanB) / 3;
      const gainR = clamp(avg / Math.max(1, meanR), 0.9, 1.11);
      const gainG = clamp(avg / Math.max(1, meanG), 0.9, 1.11);
      const gainB = clamp(avg / Math.max(1, meanB), 0.9, 1.11);
      for (let p = 0; p < data.length; p += 4) {
        data[p] = clamp(data[p] * (1 + (gainR - 1) * 0.75), 0, 255);
        data[p + 1] = clamp(data[p + 1] * (1 + (gainG - 1) * 0.75), 0, 255);
        data[p + 2] = clamp(data[p + 2] * (1 + (gainB - 1) * 0.75), 0, 255);
      }
      computeLuma();
    }

    // 3. Highlight recovery + gamma lift. A classic levels stretch would crush
    // large shadow areas (half the card under a hand shadow), so only lift the
    // curve here and leave black points alone.
    const { low, high } = buildLuminancePercentiles(luma);
    const highlightGain = high > 0 && high < 238 ? clamp(246 / high, 1, 1.09) : 1;
    const gamma = low < 62 ? 0.92 : 0.965;
    for (let i = 0, p = 0; i < total; i++, p += 4) {
      const oldLum = luma[i];
      const scaled = clamp(oldLum * highlightGain, 0, 255);
      const corrected = 255 * Math.pow(scaled / 255, gamma);
      const newLum = oldLum + (corrected - oldLum) * 0.65;
      const factor = oldLum > 1 ? newLum / oldLum : 1;
      data[p] = clamp(data[p] * factor, 0, 255);
      data[p + 1] = clamp(data[p + 1] * factor, 0, 255);
      data[p + 2] = clamp(data[p + 2] * factor, 0, 255);
    }
  }

  // 4. Saturation / colour boost (also works when auto-correct is off).
  const saturationFactor = 1 + (auto ? 0.045 : 0) + colorBoost / 150;
  if (Math.abs(saturationFactor - 1) > 0.005) {
    for (let p = 0; p < data.length; p += 4) {
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const gray = r * 0.299 + g * 0.587 + b * 0.114;
      data[p] = clamp(gray + (r - gray) * saturationFactor, 0, 255);
      data[p + 1] = clamp(gray + (g - gray) * saturationFactor, 0, 255);
      data[p + 2] = clamp(gray + (b - gray) * saturationFactor, 0, 255);
    }
  }

  // 5. Light unsharp mask for small card numbers / QR modules.
  const sharpness = clamp(userSharpness + (auto ? 24 : 0), 0, 100);
  if (sharpness > 0 && width >= 3 && height >= 3) {
    const amount = (sharpness / 100) * 0.8;
    const src = new Uint8ClampedArray(data);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const p = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          const center = src[p + channel];
          const blur =
            (src[p - width * 4 + channel] +
              src[p + width * 4 + channel] +
              src[p - 4 + channel] +
              src[p + 4 + channel]) *
              2 +
            src[p - width * 4 - 4 + channel] +
            src[p - width * 4 + 4 + channel] +
            src[p + width * 4 - 4 + channel] +
            src[p + width * 4 + 4 + channel] +
            center * 4;
          const blurred = blur / 16;
          data[p + channel] = clamp(center + (center - blurred) * amount, 0, 255);
        }
      }
    }
  }
}

/**
 * Browser wrapper around the pure auto-correct pass. Mutates the canvas in place
 * and returns it for convenient chaining.
 */
export function applyAutoCardCorrectionToCanvas(
  canvas: HTMLCanvasElement,
  options: AutoCardCorrectionOptions = {}
): HTMLCanvasElement {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || canvas.width < 3 || canvas.height < 3) return canvas;
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  autoCorrectCardPixels(image.data, canvas.width, canvas.height, options);
  ctx.putImageData(image, 0, 0);
  return canvas;
}

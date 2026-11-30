export interface NormPoint {
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
}

export type QuadCorners = [NormPoint, NormPoint, NormPoint, NormPoint]; // TL, TR, BR, BL

export type ScanFilterPreset = "original" | "smart-card" | "clean-scan" | "grayscale" | "bw-xerox";

/**
 * Estimates natural width/height aspect ratio of the user's 4-corner quad in pixel space
 * so "Auto / Original Size" scans keep exact proportions without stretching.
 */
export function estimateQuadAspectRatio(
  img: HTMLImageElement,
  corners: QuadCorners,
  rotation = 0
): number {
  const rot = ((rotation % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const w = swap ? img.naturalHeight || 1000 : img.naturalWidth || 1000;
  const h = swap ? img.naturalWidth || 1400 : img.naturalHeight || 1400;

  const p0 = { x: corners[0].x * w, y: corners[0].y * h };
  const p1 = { x: corners[1].x * w, y: corners[1].y * h };
  const p2 = { x: corners[2].x * w, y: corners[2].y * h };
  const p3 = { x: corners[3].x * w, y: corners[3].y * h };

  const topW = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const botW = Math.hypot(p2.x - p3.x, p2.y - p3.y);
  const leftH = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const rightH = Math.hypot(p2.x - p1.x, p2.y - p1.y);

  const avgW = (topW + botW) / 2;
  const avgH = (leftH + rightH) / 2;
  if (avgW < 10 || avgH < 10) return w / Math.max(1, h);
  return Math.max(0.25, Math.min(4.0, avgW / avgH));
}

export const DEFAULT_FULL_QUAD: QuadCorners = [
  { x: 0.04, y: 0.04 },
  { x: 0.96, y: 0.04 },
  { x: 0.96, y: 0.96 },
  { x: 0.04, y: 0.96 },
];

/**
 * Automatically detects the rectangular bounding box of an ID card or paper document
 * photographed on a darker/contrasting desk or table surface (respecting 90° rotations).
 */
export function detectDocumentQuad(img: HTMLImageElement, rotation = 0): QuadCorners {
  const rot = ((rotation % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const sampleMax = 240;
  const scale = Math.min(1, sampleMax / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const rawW = Math.max(32, Math.round(img.naturalWidth * scale));
  const rawH = Math.max(32, Math.round(img.naturalHeight * scale));
  const w = swap ? rawH : rawW;
  const h = swap ? rawW : rawH;

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return DEFAULT_FULL_QUAD;

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(img, -rawW / 2, -rawH / 2, rawW, rawH);
  ctx.restore();
  const { data } = ctx.getImageData(0, 0, w, h);

  // Sample outer border pixels and take channel medians (glare & finger resistant!)
  const bgRs: number[] = [];
  const bgGs: number[] = [];
  const bgBs: number[] = [];
  const addBg = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    bgRs.push(data[idx]);
    bgGs.push(data[idx + 1]);
    bgBs.push(data[idx + 2]);
  };
  for (let x = 0; x < w; x += 2) {
    addBg(x, 0);
    addBg(x, h - 1);
  }
  for (let y = 0; y < h; y += 2) {
    addBg(0, y);
    addBg(w - 1, y);
  }
  const median = (arr: number[]) => {
    if (arr.length === 0) return 128;
    arr.sort((a, b) => a - b);
    return arr[arr.length >> 1];
  };
  const bgR = median(bgRs);
  const bgG = median(bgGs);
  const bgB = median(bgBs);

  // Build foreground mask (pixels contrasting against desk/border background)
  const fg = new Uint8Array(w * h);
  const threshold = 38;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const dist =
        Math.abs(data[idx] - bgR) * 0.35 +
        Math.abs(data[idx + 1] - bgG) * 0.45 +
        Math.abs(data[idx + 2] - bgB) * 0.2;
      if (dist > threshold) {
        fg[y * w + x] = 1;
      }
    }
  }

  // Find largest 4-connected foreground component so stray desk objects/glare don't skew corners
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let bestPixels: number[] = [];

  for (let start = 0; start < w * h; start++) {
    if (!fg[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    visited[start] = 1;
    queue[tail++] = start;

    while (head < tail) {
      const curr = queue[head++];
      const cx = curr % w;
      const cy = (curr - cx) / w;
      if (cx > 0 && fg[curr - 1] && !visited[curr - 1]) {
        visited[curr - 1] = 1;
        queue[tail++] = curr - 1;
      }
      if (cx + 1 < w && fg[curr + 1] && !visited[curr + 1]) {
        visited[curr + 1] = 1;
        queue[tail++] = curr + 1;
      }
      if (cy > 0 && fg[curr - w] && !visited[curr - w]) {
        visited[curr - w] = 1;
        queue[tail++] = curr - w;
      }
      if (cy + 1 < h && fg[curr + w] && !visited[curr + w]) {
        visited[curr + w] = 1;
        queue[tail++] = curr + w;
      }
    }

    if (tail > bestPixels.length) {
      bestPixels = Array.from(queue.subarray(0, tail));
    }
  }

  const areaRatio = bestPixels.length / (w * h);
  if (areaRatio < 0.08 || areaRatio > 0.94) {
    return DEFAULT_FULL_QUAD;
  }

  // Find true tilted 4 extremal corners: TL min(x+y), TR max(x-y), BR max(x+y), BL min(x-y)
  let minSum = Infinity;
  let maxSum = -Infinity;
  let maxDiff = -Infinity;
  let minDiff = Infinity;
  let tl = { x: 0, y: 0 };
  let tr = { x: w - 1, y: 0 };
  let br = { x: w - 1, y: h - 1 };
  let bl = { x: 0, y: h - 1 };

  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;

  for (let i = 0; i < bestPixels.length; i++) {
    const p = bestPixels[i];
    const x = p % w;
    const y = (p - x) / w;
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
  }

  const boxW = (maxX - minX) / w;
  const boxH = (maxY - minY) / h;
  if (boxW < 0.22 || boxH < 0.22 || (boxW > 0.96 && boxH > 0.96)) {
    return DEFAULT_FULL_QUAD;
  }

  // Validate quad is strictly convex and covers sensible area; otherwise fall back to clean bbox
  const pts = [tl, tr, br, bl];
  let crossSign = 0;
  let convex = true;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 4) {
      convex = false;
      break;
    }
    if (crossSign === 0) crossSign = Math.sign(cross);
    else if (Math.sign(cross) !== crossSign) {
      convex = false;
      break;
    }
  }

  // Shoelace quad area vs bounding box area check
  const quadArea =
    Math.abs(
      tl.x * tr.y -
        tr.x * tl.y +
        tr.x * br.y -
        br.x * tr.y +
        br.x * bl.y -
        bl.x * br.y +
        bl.x * tl.y -
        tl.x * bl.y
    ) / 2;
  const bboxArea = Math.max(1, (maxX - minX) * (maxY - minY));

  if (!convex || quadArea / bboxArea < 0.45) {
    const padX = Math.min(0.012, boxW * 0.015);
    const padY = Math.min(0.012, boxH * 0.015);
    const x1 = Math.max(0, minX / w - padX);
    const x2 = Math.min(1, maxX / w + padX);
    const y1 = Math.max(0, minY / h - padY);
    const y2 = Math.min(1, maxY / h + padY);
    return [
      { x: x1, y: y1 },
      { x: x2, y: y1 },
      { x: x2, y: y2 },
      { x: x1, y: y2 },
    ];
  }

  // Normalize and gently expand 1% outward from centroid so edges are never clipped
  const cx = (tl.x + tr.x + br.x + bl.x) / 4;
  const cy = (tl.y + tr.y + br.y + bl.y) / 4;
  const expand = (pt: { x: number; y: number }): NormPoint => ({
    x: Math.max(0, Math.min(1, (cx + (pt.x - cx) * 1.012) / w)),
    y: Math.max(0, Math.min(1, (cy + (pt.y - cy) * 1.012) / h)),
  });

  return [expand(tl), expand(tr), expand(br), expand(bl)];
}

/**
 * Solves an 8x8 linear system (Gaussian elimination with partial pivoting)
 * to compute exact 3x3 projective homography from destination rectangle -> source quad.
 */
function solveHomography(
  dstW: number,
  dstH: number,
  srcPts: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }]
): number[] | null {
  const dstPts = [
    { x: 0, y: 0 },
    { x: dstW, y: 0 },
    { x: dstW, y: dstH },
    { x: 0, y: dstH },
  ];

  // Build augmented matrix [A | b] of size 8x9
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const X = dstPts[i].x;
    const Y = dstPts[i].y;
    const u = srcPts[i].x;
    const v = srcPts[i].y;
    A.push([X, Y, 1, 0, 0, 0, -u * X, -u * Y, u]);
    A.push([0, 0, 0, X, Y, 1, -v * X, -v * Y, v]);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(A[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = A[col];
      A[col] = A[pivotRow];
      A[pivotRow] = tmp;
    }
    const pivot = A[col][col];
    for (let j = col; j <= n; j++) A[col][j] /= pivot;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j++) {
        A[r][j] -= factor * A[col][j];
      }
    }
  }

  return [A[0][8], A[1][8], A[2][8], A[3][8], A[4][8], A[5][8], A[6][8], A[7][8], 1];
}

/**
 * Applies optional rotation (0/90/180/270) to source image, warps the 4-corner quad
 * into a flat exact-resolution rectangle using projective homography with bilinear interpolation,
 * and applies document scan enhancement filters.
 */
export function warpAndEnhanceDocument(
  img: HTMLImageElement,
  corners: QuadCorners,
  targetWidth: number,
  targetHeight: number,
  options: {
    rotation?: number; // 0, 90, 180, 270
    filter?: ScanFilterPreset;
    brightness?: number; // -40..40
    contrast?: number; // -40..60
  } = {}
): HTMLCanvasElement {
  const rot = (((options.rotation || 0) % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;

  // Prepare rotated source image at reasonable high res (capped at 2200px for crisp speed)
  const maxSrc = 2200;
  const srcScale = Math.min(1, maxSrc / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const rawW = Math.max(1, Math.round(img.naturalWidth * srcScale));
  const rawH = Math.max(1, Math.round(img.naturalHeight * srcScale));
  const srcW = swap ? rawH : rawW;
  const srcH = swap ? rawW : rawH;

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext("2d")!;
  srcCtx.fillStyle = "#ffffff";
  srcCtx.fillRect(0, 0, srcW, srcH);
  srcCtx.save();
  srcCtx.translate(srcW / 2, srcH / 2);
  srcCtx.rotate((rot * Math.PI) / 180);
  srcCtx.imageSmoothingEnabled = true;
  srcCtx.imageSmoothingQuality = "high";
  srcCtx.drawImage(img, -rawW / 2, -rawH / 2, rawW, rawH);
  srcCtx.restore();

  const safeTargetW = Math.max(2, Math.round(targetWidth));
  const safeTargetH = Math.max(2, Math.round(targetHeight));
  const outCanvas = document.createElement("canvas");
  outCanvas.width = safeTargetW;
  outCanvas.height = safeTargetH;
  const outCtx = outCanvas.getContext("2d")!;
  outCtx.fillStyle = "#ffffff";
  outCtx.fillRect(0, 0, safeTargetW, safeTargetH);

  const srcPts: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ] = [
    { x: corners[0].x * (srcW - 1), y: corners[0].y * (srcH - 1) },
    { x: corners[1].x * (srcW - 1), y: corners[1].y * (srcH - 1) },
    { x: corners[2].x * (srcW - 1), y: corners[2].y * (srcH - 1) },
    { x: corners[3].x * (srcW - 1), y: corners[3].y * (srcH - 1) },
  ];

  const H = solveHomography(safeTargetW - 1, safeTargetH - 1, srcPts);

  if (H) {
    const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;
    const outImg = outCtx.createImageData(safeTargetW, safeTargetH);
    const dst = outImg.data;
    const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
    const maxX = srcW - 1;
    const maxY = srcH - 1;

    for (let y = 0; y < safeTargetH; y++) {
      const hyU = h1 * y + h2;
      const hyV = h4 * y + h5;
      const hyW = h7 * y + 1;
      const rowOffset = y * safeTargetW;

      for (let x = 0; x < safeTargetW; x++) {
        const wDen = h6 * x + hyW;
        const sx = (h0 * x + hyU) / wDen;
        const sy = (h3 * x + hyV) / wDen;
        const dIdx = (rowOffset + x) * 4;

        if (sx < 0 || sy < 0 || sx >= maxX || sy >= maxY) {
          const cx = sx < 0 ? 0 : sx > maxX ? maxX : Math.round(sx);
          const cy = sy < 0 ? 0 : sy > maxY ? maxY : Math.round(sy);
          const sIdx = (cy * srcW + cx) * 4;
          dst[dIdx] = srcData[sIdx];
          dst[dIdx + 1] = srcData[sIdx + 1];
          dst[dIdx + 2] = srcData[sIdx + 2];
          dst[dIdx + 3] = 255;
        } else {
          const x0 = sx | 0;
          const y0 = sy | 0;
          const fx = sx - x0;
          const fy = sy - y0;
          const ifx = 1 - fx;
          const ify = 1 - fy;

          const i00 = (y0 * srcW + x0) * 4;
          const i10 = i00 + 4;
          const i01 = i00 + srcW * 4;
          const i11 = i01 + 4;

          const w00 = ifx * ify;
          const w10 = fx * ify;
          const w01 = ifx * fy;
          const w11 = fx * fy;

          dst[dIdx] = (srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11) | 0;
          dst[dIdx + 1] =
            (srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11) | 0;
          dst[dIdx + 2] =
            (srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11) | 0;
          dst[dIdx + 3] = 255;
        }
      }
    }

    applyScanFilterInPlace(
      dst,
      safeTargetW,
      safeTargetH,
      options.filter || "original",
      options.brightness || 0,
      options.contrast || 0
    );
    outCtx.putImageData(outImg, 0, 0);
  } else {
    // Fallback rectangular draw
    outCtx.drawImage(srcCanvas, 0, 0, safeTargetW, safeTargetH);
  }

  return outCanvas;
}

function applyScanFilterInPlace(
  d: Uint8ClampedArray,
  width: number,
  height: number,
  filter: ScanFilterPreset,
  brightnessOffset: number,
  contrastOffset: number
): void {
  const needsFilter = filter !== "original" || brightnessOffset !== 0 || contrastOffset !== 0;
  if (!needsFilter) return;

  // Estimate 94th percentile paper white point for clean document filters
  let whitePoint = 248;
  if (filter === "smart-card" || filter === "clean-scan" || filter === "grayscale" || filter === "bw-xerox") {
    const hist = new Uint32Array(256);
    const step = Math.max(1, Math.floor((width * height) / 30000));
    let samples = 0;
    for (let i = 0; i < d.length; i += 4 * step) {
      const lum = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
      hist[lum]++;
      samples++;
    }
    let acc = 0;
    const p93 = samples * 0.93;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= p93) {
        whitePoint = Math.max(165, Math.min(248, v));
        break;
      }
    }
  }

  const baseGain =
    filter === "smart-card"
      ? 252 / whitePoint
      : filter === "clean-scan" || filter === "grayscale" || filter === "bw-xerox"
      ? 258 / whitePoint
      : 1;
  const presetContrast =
    filter === "smart-card"
      ? 1.12
      : filter === "clean-scan"
      ? 1.24
      : filter === "grayscale"
      ? 1.18
      : filter === "bw-xerox"
      ? 1.48
      : 1;
  const userContrast = 1 + contrastOffset / 100;
  const totalContrast = presetContrast * userContrast;
  const brightShift = brightnessOffset * 1.4;

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] * baseGain + brightShift;
    let g = d[i + 1] * baseGain + brightShift;
    let b = d[i + 2] * baseGain + brightShift;

    r = (r - 128) * totalContrast + 128;
    g = (g - 128) * totalContrast + 128;
    b = (b - 128) * totalContrast + 128;

    if (filter === "grayscale") {
      const lum = Math.round(r * 0.299 + g * 0.587 + b * 0.114);
      r = lum;
      g = lum;
      b = lum;
    } else if (filter === "bw-xerox") {
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const crisp = lum > 202 ? 255 : lum < 58 ? 0 : Math.round(((lum - 58) / 144) * 255);
      r = crisp;
      g = crisp;
      b = crisp;
    }

    d[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    d[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
}

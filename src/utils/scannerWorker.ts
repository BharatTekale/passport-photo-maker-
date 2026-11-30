/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Dedicated Web Worker for heavy 300 DPI perspective homography warping
 * and adaptive scan filters (smart-card, clean-scan, grayscale, bw-xerox).
 * Keeps the main UI thread 60fps smooth while exporting 15–30 page documents.
 */

export interface WarpWorkerRequest {
  id: number;
  srcBuffer: ArrayBuffer;
  srcW: number;
  srcH: number;
  corners: Array<{ x: number; y: number }>;
  outW: number;
  outH: number;
  filter: "original" | "smart-card" | "clean-scan" | "grayscale" | "bw-xerox";
  brightness: number;
  contrast: number;
}

export interface WarpWorkerResponse {
  id: number;
  outBuffer?: ArrayBuffer;
  outW: number;
  outH: number;
  error?: string;
}

function solveLinearSystem8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const pivot = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= pivot;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

function computeHomography(
  src: Array<{ x: number; y: number }>,
  dst: Array<{ x: number; y: number }>
): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }
  const h = solveLinearSystem8(A, b);
  if (!h) return null;
  return [...h, 1];
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function applyFilterInWorker(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  filter: WarpWorkerRequest["filter"],
  brightness: number,
  contrast: number
): void {
  const bOffset = brightness * 2.2;
  const cFactor = (100 + contrast * 1.4) / 100;

  if (filter === "original" && brightness === 0 && contrast === 0) return;

  if (filter === "bw-xerox" || filter === "clean-scan") {
    const lum = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      lum[p] = clampByte(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    }
    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        rowSum += lum[y * w + x];
        integral[(y + 1) * (w + 1) + (x + 1)] = integral[y * (w + 1) + (x + 1)] + rowSum;
      }
    }
    const radius = Math.max(12, Math.round(Math.min(w, h) * 0.045));
    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - radius);
      const y2 = Math.min(h - 1, y + radius);
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - radius);
        const x2 = Math.min(w - 1, x + radius);
        const area = (x2 - x1 + 1) * (y2 - y1 + 1);
        const sum =
          integral[(y2 + 1) * (w + 1) + (x2 + 1)] -
          integral[y1 * (w + 1) + (x2 + 1)] -
          integral[(y2 + 1) * (w + 1) + x1] +
          integral[y1 * (w + 1) + x1];
        const localMean = sum / area;
        const idx = (y * w + x) * 4;
        if (filter === "bw-xerox") {
          const thresh = localMean * 0.9 - bOffset * 0.25;
          const v = lum[y * w + x] < thresh ? 18 : 255;
          data[idx] = v;
          data[idx + 1] = v;
          data[idx + 2] = v;
        } else {
          const gain = localMean > 25 ? Math.min(2.6, 245 / localMean) : 1;
          for (let ch = 0; ch < 3; ch++) {
            let val = data[idx + ch] * gain;
            val = (val - 128) * (cFactor * 1.15) + 128 + bOffset;
            if (val > 236) val = 255;
            data[idx + ch] = clampByte(val);
          }
        }
      }
    }
    return;
  }

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    if (filter === "grayscale") {
      let gray = 0.299 * r + 0.587 * g + 0.114 * b;
      gray = (gray - 128) * (cFactor * 1.12) + 128 + bOffset;
      const v = clampByte(gray);
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      continue;
    }

    if (filter === "smart-card") {
      r = (r - 120) * 1.16 + 126;
      g = (g - 120) * 1.16 + 126;
      b = (b - 120) * 1.16 + 126;
      const avg = (r + g + b) / 3;
      r = avg + (r - avg) * 1.14;
      g = avg + (g - avg) * 1.14;
      b = avg + (b - avg) * 1.14;
    }

    r = (r - 128) * cFactor + 128 + bOffset;
    g = (g - 128) * cFactor + 128 + bOffset;
    b = (b - 128) * cFactor + 128 + bOffset;

    data[i] = clampByte(r);
    data[i + 1] = clampByte(g);
    data[i + 2] = clampByte(b);
  }
}

self.onmessage = (e: MessageEvent<WarpWorkerRequest>) => {
  const { id, srcBuffer, srcW, srcH, corners, outW, outH, filter, brightness, contrast } = e.data;
  try {
    const src = new Uint8ClampedArray(srcBuffer);
    const dstPts = [
      { x: 0, y: 0 },
      { x: outW - 1, y: 0 },
      { x: outW - 1, y: outH - 1 },
      { x: 0, y: outH - 1 },
    ];
    const srcPts = corners.map((c) => ({ x: c.x * (srcW - 1), y: c.y * (srcH - 1) }));
    const H = computeHomography(dstPts, srcPts);
    if (!H) {
      throw new Error("Degenerate perspective quad");
    }

    const out = new Uint8ClampedArray(outW * outH * 4);
    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;

    for (let y = 0; y < outH; y++) {
      const rowOffset = y * outW * 4;
      for (let x = 0; x < outW; x++) {
        const denom = h6 * x + h7 * y + h8;
        const dstIdx = rowOffset + x * 4;
        if (Math.abs(denom) < 1e-8) {
          out[dstIdx] = 255;
          out[dstIdx + 1] = 255;
          out[dstIdx + 2] = 255;
          out[dstIdx + 3] = 255;
          continue;
        }
        const sx = (h0 * x + h1 * y + h2) / denom;
        const sy = (h3 * x + h4 * y + h5) / denom;

        if (sx < -0.5 || sy < -0.5 || sx > srcW - 0.5 || sy > srcH - 0.5) {
          out[dstIdx] = 255;
          out[dstIdx + 1] = 255;
          out[dstIdx + 2] = 255;
          out[dstIdx + 3] = 255;
          continue;
        }

        const clampedX = sx < 0 ? 0 : sx > srcW - 1 ? srcW - 1 : sx;
        const clampedY = sy < 0 ? 0 : sy > srcH - 1 ? srcH - 1 : sy;
        const x0 = clampedX | 0;
        const y0 = clampedY | 0;
        const x1 = x0 + 1 < srcW ? x0 + 1 : x0;
        const y1 = y0 + 1 < srcH ? y0 + 1 : y0;
        const fx = clampedX - x0;
        const fy = clampedY - y0;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const row0 = y0 * srcW;
        const row1 = y1 * srcW;
        const i00 = (row0 + x0) * 4;
        const i10 = (row0 + x1) * 4;
        const i01 = (row1 + x0) * 4;
        const i11 = (row1 + x1) * 4;

        out[dstIdx] = (src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11) | 0;
        out[dstIdx + 1] =
          (src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11) | 0;
        out[dstIdx + 2] =
          (src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11) | 0;
        out[dstIdx + 3] = 255;
      }
    }

    applyFilterInWorker(out, outW, outH, filter, brightness, contrast);

    const resp: WarpWorkerResponse = {
      id,
      outBuffer: out.buffer,
      outW,
      outH,
    };
    (self as unknown as Worker).postMessage(resp, [out.buffer]);
  } catch (err) {
    const resp: WarpWorkerResponse = {
      id,
      outW,
      outH,
      error: err instanceof Error ? err.message : "Worker warp failed",
    };
    (self as unknown as Worker).postMessage(resp);
  }
};

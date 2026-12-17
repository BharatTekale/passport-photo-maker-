/**
 * Neural Multi-Background Portrait Segmentation Engine (CDN + PWA Offline Cache)
 *
 * Uses MediaPipe's multiclass selfie segmentation model fetched from version-locked
 * CDN endpoints and cached persistently in Browser Cache Storage + PWA Workbox
 * CacheFirst storage so subsequent runs work 100% offline while keeping the Git
 * repository lightweight (~2 MB instead of 47 MB).
 */

import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";

export interface NeuralMatteResult {
  /** Refined foreground probability [0..1] per pixel (length = width * height) */
  fgProb: Float32Array;
  width: number;
  height: number;
}

const MEDIAPIPE_VISION_VERSION = "1.3.0";
export const MEDIAPIPE_WASM_CDN_ROOTS = [
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm`,
  `https://unpkg.com/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm`,
] as const;

export const MEDIAPIPE_MODEL_CDN_URL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite";

const MODEL_CACHE_NAME = "mediapipe-portrait-model-cache";

type VisionFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

let segmenterPromise: Promise<ImageSegmenter> | null = null;
let segmenterInstance: ImageSegmenter | null = null;

/**
 * Loads the MediaPipe portrait `.tflite` model bytes with Cache Storage persistence
 * so offline repeat runs work immediately even outside Workbox navigation scope.
 */
async function loadCachedModelBuffer(): Promise<Uint8Array | null> {
  const canUseCache = typeof window !== "undefined" && "caches" in window;
  if (canUseCache) {
    try {
      const cache = await window.caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(MEDIAPIPE_MODEL_CDN_URL);
      if (cached && cached.ok) {
        const buf = await cached.arrayBuffer();
        if (buf.byteLength > 100_000) {
          return new Uint8Array(buf);
        }
      }
    } catch {
      // Ignore cache read failures (e.g. private browsing restrictions)
    }
  }

  try {
    const res = await fetch(MEDIAPIPE_MODEL_CDN_URL, { mode: "cors" });
    if (!res.ok) {
      throw new Error(`Model CDN HTTP ${res.status}`);
    }
    const resClone = canUseCache ? res.clone() : null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength <= 100_000) return null;
    if (canUseCache && resClone) {
      try {
        const cache = await window.caches.open(MODEL_CACHE_NAME);
        await cache.put(MEDIAPIPE_MODEL_CDN_URL, resClone);
      } catch {
        // Ignore quota/storage errors; Workbox or memory still handles runtime
      }
    }
    return new Uint8Array(buf);
  } catch (err) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new Error(
        "Portrait AI model is not cached offline yet. Connect online once to cache it automatically, or use the offline Magic Wand / Brush cutout tools."
      );
    }
    throw err;
  }
}

/**
 * Resolves the MediaPipe WASM fileset using the primary CDN with automatic mirror fallback.
 */
async function resolveVisionFileset(): Promise<VisionFileset> {
  let lastErr: unknown = null;
  for (const wasmRoot of MEDIAPIPE_WASM_CDN_ROOTS) {
    try {
      return await FilesetResolver.forVisionTasks(wasmRoot);
    } catch (err) {
      lastErr = err;
      console.warn(`MediaPipe WASM root failed (${wasmRoot}), trying mirror:`, err);
    }
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error(
      "Portrait AI runtime is not cached offline yet. Connect online once to cache it automatically, or use the offline Magic Wand / Brush cutout tools."
    );
  }
  throw lastErr ?? new Error("Unable to load MediaPipe Vision WASM runtime from CDN.");
}

async function createSegmenter(
  vision: VisionFileset,
  modelBytes: Uint8Array | null,
  delegate: "GPU" | "CPU"
): Promise<ImageSegmenter> {
  const baseOptions = modelBytes
    ? { modelAssetBuffer: new Uint8Array(modelBytes), delegate }
    : { modelAssetPath: MEDIAPIPE_MODEL_CDN_URL, delegate };

  return ImageSegmenter.createFromOptions(vision, {
    baseOptions,
    runningMode: "IMAGE",
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
}

/**
 * Lazily initializes and caches the MediaPipe ImageSegmenter.
 * Uses version-locked CDN + PWA Cache Storage for offline reuse and falls back
 * cleanly from WebGL GPU delegate to CPU WASM if needed.
 */
export async function getPortraitSegmenter(): Promise<ImageSegmenter> {
  if (segmenterInstance) return segmenterInstance;
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const [vision, modelBytes] = await Promise.all([
        resolveVisionFileset(),
        loadCachedModelBuffer(),
      ]);
      try {
        const gpuSeg = await createSegmenter(vision, modelBytes, "GPU");
        segmenterInstance = gpuSeg;
        return gpuSeg;
      } catch (gpuErr) {
        console.warn("MediaPipe GPU delegate unavailable, falling back to CPU:", gpuErr);
        const cpuSeg = await createSegmenter(vision, modelBytes, "CPU");
        segmenterInstance = cpuSeg;
        return cpuSeg;
      }
    })().catch((err) => {
      segmenterPromise = null;
      throw err;
    });
  }
  return segmenterPromise;
}

/**
 * Separable O(W*H) sliding-window box filter for Float32Arrays.
 */
function boxFilterFloat(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    let count = 0;
    const initEnd = Math.min(width - 1, radius);
    for (let x = 0; x <= initEnd; x++) {
      sum += src[row + x];
      count++;
    }
    tmp[row] = sum / count;

    for (let x = 1; x < width; x++) {
      const addIdx = x + radius;
      if (addIdx < width) {
        sum += src[row + addIdx];
        count++;
      }
      const remIdx = x - radius - 1;
      if (remIdx >= 0) {
        sum -= src[row + remIdx];
        count--;
      }
      tmp[row + x] = sum / count;
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    let sum = 0;
    let count = 0;
    const initEnd = Math.min(height - 1, radius);
    for (let y = 0; y <= initEnd; y++) {
      sum += tmp[y * width + x];
      count++;
    }
    out[x] = sum / count;

    for (let y = 1; y < height; y++) {
      const addY = y + radius;
      if (addY < height) {
        sum += tmp[addY * width + x];
        count++;
      }
      const remY = y - radius - 1;
      if (remY >= 0) {
        sum -= tmp[remY * width + x];
        count--;
      }
      out[y * width + x] = sum / count;
    }
  }

  return out;
}

/**
 * Fast Grayscale Guided Filter (He, Sun, Tang) that aligns the 256×256 neural
 * confidence matte sharply onto high-resolution hair, hat, ear, and collar edges.
 */
function guidedRefineMatte(
  rawFg: Float32Array,
  imgPixels: Uint8ClampedArray,
  width: number,
  height: number,
  radius = 4,
  eps = 0.0025
): Float32Array {
  const n = width * height;
  const guide = new Float32Array(n);
  const II = new Float32Array(n);
  const Ip = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const i4 = i * 4;
    const lum = (imgPixels[i4] * 0.299 + imgPixels[i4 + 1] * 0.587 + imgPixels[i4 + 2] * 0.114) / 255;
    const p = rawFg[i];
    guide[i] = lum;
    II[i] = lum * lum;
    Ip[i] = lum * p;
  }

  const meanI = boxFilterFloat(guide, width, height, radius);
  const meanP = boxFilterFloat(rawFg, width, height, radius);
  const corrII = boxFilterFloat(II, width, height, radius);
  const corrIp = boxFilterFloat(Ip, width, height, radius);

  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const varI = Math.max(0, corrII[i] - meanI[i] * meanI[i]);
    const covIp = corrIp[i] - meanI[i] * meanP[i];
    const ai = covIp / (varI + eps);
    a[i] = ai;
    b[i] = meanP[i] - ai * meanI[i];
  }

  const meanA = boxFilterFloat(a, width, height, radius);
  const meanB = boxFilterFloat(b, width, height, radius);

  const refined = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const raw = rawFg[i];
    const q = meanA[i] * guide[i] + meanB[i];
    const clampedQ = q < 0 ? 0 : q > 1 ? 1 : q;

    // Preserve rock-solid deep interior & deep exterior; snap transition band sharply to image edges
    if (raw >= 0.96) {
      refined[i] = Math.max(raw, clampedQ);
    } else if (raw <= 0.04) {
      refined[i] = Math.min(raw, clampedQ);
    } else {
      const blended = clampedQ * 0.72 + raw * 0.28;
      refined[i] = blended < 0 ? 0 : blended > 1 ? 1 : blended;
    }
  }

  return refined;
}

/**
 * Resamples a Float32Array mask from (srcW, srcH) to (dstW, dstH) using bilinear interpolation.
 */
function bilinearResampleMask(
  src: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Float32Array {
  if (srcW === dstW && srcH === dstH) {
    return new Float32Array(src);
  }
  const out = new Float32Array(dstW * dstH);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    const row0 = y0 * srcW;
    const row1 = y1 * srcW;
    const dstRow = y * dstW;

    for (let x = 0; x < dstW; x++) {
      const sx = (x + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const v00 = src[row0 + x0];
      const v10 = src[row0 + x1];
      const v01 = src[row1 + x0];
      const v11 = src[row1 + x1];

      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      out[dstRow + x] = top + (bot - top) * fy;
    }
  }
  return out;
}

/**
 * Runs MediaPipe multiclass portrait segmentation on a cropped studio canvas
 * and returns a high-resolution edge-guided foreground probability matte [0..1].
 */
export async function segmentPortraitNeural(
  sourceCanvas: HTMLCanvasElement,
  imgPixels: Uint8ClampedArray
): Promise<NeuralMatteResult> {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;

  const segmenter = await getPortraitSegmenter();
  let result: ReturnType<ImageSegmenter["segment"]> | null = null;

  try {
    result = segmenter.segment(sourceCanvas);
    const masks = result.confidenceMasks;
    if (!masks || masks.length === 0) {
      throw new Error("Segmenter returned no confidence masks.");
    }

    // Class 0 in selfie_multiclass_256x256 is Background; classes 1..5 are hair/skin/face/clothes/accessories.
    const bgMask = masks[0];
    const maskW = bgMask.width;
    const maskH = bgMask.height;
    const bgFloat = bgMask.getAsFloat32Array();

    const rawFgAtMaskRes = new Float32Array(maskW * maskH);
    if (masks.length > 1) {
      for (let i = 0; i < bgFloat.length; i++) {
        const fg = 1 - bgFloat[i];
        rawFgAtMaskRes[i] = fg < 0 ? 0 : fg > 1 ? 1 : fg;
      }
    } else {
      // Single-mask fallback where class 0 is foreground
      for (let i = 0; i < bgFloat.length; i++) {
        const fg = bgFloat[i];
        rawFgAtMaskRes[i] = fg < 0 ? 0 : fg > 1 ? 1 : fg;
      }
    }

    // Release every native WASM/GPU mask buffer immediately
    for (const m of masks) {
      m.close();
    }

    const upsampledFg = bilinearResampleMask(rawFgAtMaskRes, maskW, maskH, width, height);
    const refinedFg = guidedRefineMatte(upsampledFg, imgPixels, width, height, 4, 0.0025);

    return {
      fgProb: refinedFg,
      width,
      height,
    };
  } finally {
    if (result) {
      try {
        result.close();
      } catch {
        // already closed
      }
    }
  }
}

/**
 * Removes tiny detached background noise blobs (e.g. stray bokeh/mirror fragments in corners)
 * while keeping the primary portrait subject intact.
 */
function removeStrayForegroundIslands(
  alpha: Uint8Array,
  width: number,
  height: number
): void {
  const total = width * height;
  const labels = new Int32Array(total);
  const queue = new Int32Array(total);
  const compSizes: number[] = [0]; // 1-indexed
  let currentLabel = 0;
  let maxCompLabel = 0;
  let maxCompSize = 0;

  for (let i = 0; i < total; i++) {
    if (alpha[i] < 48 || labels[i] !== 0) continue;
    currentLabel++;
    let head = 0;
    let tail = 0;
    labels[i] = currentLabel;
    queue[tail++] = i;

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % width;
      const y = (idx - x) / width;

      if (x > 0) {
        const n = idx - 1;
        if (alpha[n] >= 48 && labels[n] === 0) {
          labels[n] = currentLabel;
          queue[tail++] = n;
        }
      }
      if (x + 1 < width) {
        const n = idx + 1;
        if (alpha[n] >= 48 && labels[n] === 0) {
          labels[n] = currentLabel;
          queue[tail++] = n;
        }
      }
      if (y > 0) {
        const n = idx - width;
        if (alpha[n] >= 48 && labels[n] === 0) {
          labels[n] = currentLabel;
          queue[tail++] = n;
        }
      }
      if (y + 1 < height) {
        const n = idx + width;
        if (alpha[n] >= 48 && labels[n] === 0) {
          labels[n] = currentLabel;
          queue[tail++] = n;
        }
      }
    }

    compSizes[currentLabel] = tail;
    if (tail > maxCompSize) {
      maxCompSize = tail;
      maxCompLabel = currentLabel;
    }
  }

  if (maxCompLabel === 0 || maxCompSize < total * 0.04) return;

  // Keep the primary portrait + any large secondary segment (>= 5% of total canvas)
  const keepThreshold = Math.max(total * 0.05, maxCompSize * 0.12);
  for (let i = 0; i < total; i++) {
    const lbl = labels[i];
    if (lbl !== 0 && lbl !== maxCompLabel && compSizes[lbl] < keepThreshold) {
      alpha[i] = 0;
    }
  }
}

/**
 * Converts a refined neural foreground probability matte into RGBA mask canvas pixels,
 * controlled smoothly by the user's tolerance slider (5..100) and honoring any Face Shield.
 */
export function writeNeuralMatteToMaskPixels(
  fgProb: Float32Array,
  maskPixels: Uint8ClampedArray,
  shieldPixels: Uint8ClampedArray | null,
  width: number,
  height: number,
  tolerance: number
): void {
  const total = width * height;
  // Map tolerance (5..100, default 35) to matte cutoff [0.21 .. 0.74]
  const clampedTol = Math.max(5, Math.min(100, tolerance));
  const center = 0.18 + (clampedTol / 100) * 0.56;
  const halfBand = 0.13;
  const low = Math.max(0.03, center - halfBand);
  const high = Math.min(0.97, center + halfBand);
  const span = high - low || 0.01;

  const alphaBuf = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const i4 = i * 4;
    if (shieldPixels && shieldPixels[i4 + 3] > 10) {
      alphaBuf[i] = 255;
      continue;
    }
    const p = fgProb[i];
    if (p <= low) {
      alphaBuf[i] = 0;
    } else if (p >= high) {
      alphaBuf[i] = 255;
    } else {
      const t = (p - low) / span;
      const smooth = t * t * (3 - 2 * t);
      alphaBuf[i] = Math.round(smooth * 255);
    }
  }

  removeStrayForegroundIslands(alphaBuf, width, height);

  for (let i = 0; i < total; i++) {
    const i4 = i * 4;
    const a = alphaBuf[i];
    maskPixels[i4] = a > 0 ? 255 : 0;
    maskPixels[i4 + 1] = a > 0 ? 255 : 0;
    maskPixels[i4 + 2] = a > 0 ? 255 : 0;
    maskPixels[i4 + 3] = a;
  }
}

export interface PortraitFramingResult {
  /** Normalized head+hair bounding box [0..1] in source image */
  headTop: number;
  headBottom: number;
  faceCenterX: number;
  faceCenterY: number;
  headHeightRatio: number;
  confidence: number;
}

/**
 * Uses the local MediaPipe multiclass portrait model (class 1 = hair, class 3 = face-skin)
 * to locate the person's exact head & face bounding box for 1-click official passport framing.
 */
export async function detectPortraitFramingBox(
  img: HTMLImageElement
): Promise<PortraitFramingResult | null> {
  const maxDim = 320;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(64, Math.round((img.naturalWidth || 320) * scale));
  const h = Math.max(64, Math.round((img.naturalHeight || 320) * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);

  const segmenter = await getPortraitSegmenter();
  let result: ReturnType<ImageSegmenter["segment"]> | null = null;

  try {
    result = segmenter.segment(canvas);
    const masks = result.confidenceMasks;
    if (!masks || masks.length === 0) return null;

    const maskW = masks[0].width;
    const maskH = masks[0].height;

    // Class 1 = hair, Class 3 = face-skin in selfie_multiclass_256x256
    const hairArr = masks.length > 3 ? masks[1].getAsFloat32Array() : null;
    const faceArr = masks.length > 3 ? masks[3].getAsFloat32Array() : null;
    const bgArr = masks[0].getAsFloat32Array();

    let faceMinX = maskW;
    let faceMaxX = -1;
    let faceMinY = maskH;
    let faceMaxY = -1;
    let faceCount = 0;
    let faceSumX = 0;
    let faceSumY = 0;

    let headMinY = maskH;
    let headMaxY = -1;

    for (let y = 0; y < maskH; y++) {
      const row = y * maskW;
      for (let x = 0; x < maskW; x++) {
        const idx = row + x;
        const isFace = faceArr ? faceArr[idx] > 0.35 : false;
        const isHair = hairArr ? hairArr[idx] > 0.35 : false;
        const isFg = masks.length > 1 ? 1 - bgArr[idx] > 0.55 : bgArr[idx] > 0.55;

        if (isFace) {
          faceCount++;
          faceSumX += x;
          faceSumY += y;
          if (x < faceMinX) faceMinX = x;
          if (x > faceMaxX) faceMaxX = x;
          if (y < faceMinY) faceMinY = y;
          if (y > faceMaxY) faceMaxY = y;
        }
        if (isFace || isHair) {
          if (y < headMinY) headMinY = y;
          if (y > headMaxY) headMaxY = y;
        } else if (!faceArr && isFg) {
          if (y < headMinY) headMinY = y;
          if (y > headMaxY) headMaxY = y;
          faceSumX += x;
          faceSumY += y;
          faceCount++;
        }
      }
    }

    for (const m of masks) m.close();

    if (faceCount < maskW * maskH * 0.0008 || headMaxY <= headMinY) {
      return null;
    }

    const headTop = headMinY / maskH;
    // Chin is typically near faceMaxY; fallback to headMaxY
    const headBottom = (faceMaxY > headMinY ? Math.max(faceMaxY, headMinY + (faceMaxY - headMinY)) : headMaxY) / maskH;
    const faceCenterX = faceSumX / faceCount / maskW;
    const faceCenterY = faceSumY / faceCount / maskH;
    const headHeightRatio = Math.max(0.06, Math.min(0.95, headBottom - headTop));

    return {
      headTop,
      headBottom,
      faceCenterX,
      faceCenterY,
      headHeightRatio,
      confidence: Math.min(1, faceCount / (maskW * maskH * 0.06)),
    };
  } finally {
    if (result) {
      try {
        result.close();
      } catch {
        // ignore
      }
    }
  }
}


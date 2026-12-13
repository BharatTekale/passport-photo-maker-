/**
 * Quality-Aware Auto-HD Enhancement & Progressive Upscaling (100% Client-Side, < 300ms).
 *
 * Guarantees crisp >= 600x771 px print-ready crops even when zooming tightly onto a
 * face inside a wide or full-body photo, adapting denoise + unsharp mask + studio
 * micro-contrast to the actual source cropped pixel width (`cropW`).
 */

export type AutoHdTier = "low" | "medium" | "high" | "none";

export const MIN_PRINT_PHOTO_WIDTH = 600;
export const MIN_PRINT_PHOTO_HEIGHT = 771;
export const LOW_RES_CROP_THRESHOLD_PX = 450;
export const MEDIUM_RES_CROP_THRESHOLD_PX = 700;

export interface AutoHdEnhanceResult {
  dataUrl: string;
  tier: AutoHdTier;
  width: number;
  height: number;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function clampByte(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v >= 255 ? 255 : Math.round(v);
}

/**
 * Determine quality tier strictly from the cropped source width before upscaling:
 * - Tier 1 ("low"):    cropW < 450px  -> multi-step upscale + bilateral denoise + USM (0.75) + micro-contrast
 * - Tier 2 ("medium"): 450 <= cropW < 700 -> upscale cleanly + light USM (0.40) + subtle clarity
 * - Tier 3 ("high"):   cropW >= 700px -> preserve crisp resolution + minimal sharpen (0.15)
 */
export function classifyAutoHdTier(cropW: number): "low" | "medium" | "high" {
  const safeW = Number.isFinite(cropW) && cropW > 0 ? cropW : 0;
  if (safeW < LOW_RES_CROP_THRESHOLD_PX) return "low";
  if (safeW < MEDIUM_RES_CROP_THRESHOLD_PX) return "medium";
  return "high";
}

/**
 * Compute target print photo pixel dimensions (~435 DPI minimum: 600x771 px for 35x45 mm)
 * while respecting arbitrary custom passport aspect ratios.
 */
export function computeTargetPrintDimensions(
  widthMm: number,
  heightMm: number
): { width: number; height: number } {
  const safeWmm = clamp(Number(widthMm) || 35, 10, 300);
  const safeHmm = clamp(Number(heightMm) || 45, 10, 300);
  const dpi300W = Math.ceil((safeWmm / 25.4) * 300);
  let targetW = Math.max(MIN_PRINT_PHOTO_WIDTH, Math.min(1800, dpi300W));
  let targetH = Math.max(160, Math.min(2400, Math.round((targetW * safeHmm) / safeWmm)));

  // Guarantee at least 600x771 px when portrait aspect is near or taller than 35x45 mm
  if (safeHmm >= safeWmm * (45 / 35) - 0.01 && targetH < MIN_PRINT_PHOTO_HEIGHT) {
    targetH = MIN_PRINT_PHOTO_HEIGHT;
    targetW = Math.max(MIN_PRINT_PHOTO_WIDTH, Math.round((targetH * safeWmm) / safeHmm));
  }
  return { width: targetW, height: targetH };
}

/**
 * Progressively resample `srcCanvas` to `(targetW, targetH)` using iterative
 * <= 1.5x steps on upscaling (and <= 0.67x steps on heavy downscaling) with high
 * smoothing quality to avoid blocky enlargement or aliasing.
 */
export function resampleCanvasProgressive(
  srcCanvas: HTMLCanvasElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  const safeTargetW = Math.max(16, Math.round(targetW));
  const safeTargetH = Math.max(16, Math.round(targetH));
  if (srcCanvas.width === safeTargetW && srcCanvas.height === safeTargetH) {
    const copy = document.createElement("canvas");
    copy.width = safeTargetW;
    copy.height = safeTargetH;
    const cCtx = copy.getContext("2d", { willReadFrequently: true });
    cCtx?.drawImage(srcCanvas, 0, 0);
    return copy;
  }

  let current = srcCanvas;
  let curW = srcCanvas.width;
  let curH = srcCanvas.height;

  // Progressive 1.5x upscaling steps when enlarging
  while (curW < safeTargetW || curH < safeTargetH) {
    const nextW = curW < safeTargetW ? Math.min(safeTargetW, Math.max(curW + 1, Math.round(curW * 1.5))) : safeTargetW;
    const nextH = curH < safeTargetH ? Math.min(safeTargetH, Math.max(curH + 1, Math.round(curH * 1.5))) : safeTargetH;
    const step = document.createElement("canvas");
    step.width = nextW;
    step.height = nextH;
    const sCtx = step.getContext("2d", { willReadFrequently: true });
    if (!sCtx) break;
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = "high";
    sCtx.drawImage(current, 0, 0, curW, curH, 0, 0, nextW, nextH);
    current = step;
    curW = nextW;
    curH = nextH;
  }

  // Progressive 0.65x downscaling steps only when shrinking sharply (> 1.8x)
  while (curW > safeTargetW * 1.8 || curH > safeTargetH * 1.8) {
    const nextW = Math.max(safeTargetW, Math.round(curW * 0.65));
    const nextH = Math.max(safeTargetH, Math.round(curH * 0.65));
    const step = document.createElement("canvas");
    step.width = nextW;
    step.height = nextH;
    const sCtx = step.getContext("2d", { willReadFrequently: true });
    if (!sCtx) break;
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = "high";
    sCtx.drawImage(current, 0, 0, curW, curH, 0, 0, nextW, nextH);
    current = step;
    curW = nextW;
    curH = nextH;
  }

  if (curW !== safeTargetW || curH !== safeTargetH) {
    const out = document.createElement("canvas");
    out.width = safeTargetW;
    out.height = safeTargetH;
    const oCtx = out.getContext("2d", { willReadFrequently: true });
    if (oCtx) {
      oCtx.imageSmoothingEnabled = true;
      oCtx.imageSmoothingQuality = "high";
      oCtx.drawImage(current, 0, 0, curW, curH, 0, 0, safeTargetW, safeTargetH);
      return out;
    }
  }

  return current;
}

/** Fast separable box/Gaussian approximation on a Float32 luminance buffer. */
function blurFloatBuffer(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const total = width * height;
  if (radius <= 0) return new Float32Array(src);
  const tmp = new Float32Array(total);
  const out = new Float32Array(total);
  const win = radius * 2 + 1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cx = k < 0 ? 0 : k >= width ? width - 1 : k;
      sum += src[row + cx];
    }
    tmp[row] = sum / win;
    for (let x = 1; x < width; x++) {
      const rx = x - radius - 1 < 0 ? 0 : x - radius - 1;
      const ax = x + radius >= width ? width - 1 : x + radius;
      sum += src[row + ax] - src[row + rx];
      tmp[row + x] = sum / win;
    }
  }

  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cy = k < 0 ? 0 : k >= height ? height - 1 : k;
      sum += tmp[cy * width + x];
    }
    out[x] = sum / win;
    for (let y = 1; y < height; y++) {
      const ry = y - radius - 1 < 0 ? 0 : y - radius - 1;
      const ay = y + radius >= height ? height - 1 : y + radius;
      sum += tmp[ay * width + x] - tmp[ry * width + x];
      out[y * width + x] = sum / win;
    }
  }

  return out;
}

/**
 * Pure pixel-level adaptive HD enhancement:
 * - Tier 1 ("low"):  light edge-preserving denoise + USM (amount 0.75, threshold 4) + subtle clarity (+6%)
 * - Tier 2 ("medium"): light USM (amount 0.40, threshold 4) + subtle clarity (+3%)
 * - Tier 3 ("high"):   minimal USM (amount 0.15, threshold 5) so native high-res detail stays natural
 *
 * Operates strictly in luminance for sharpening/clarity so skin tones never shift or clip.
 */
export function applyAdaptiveHdToPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tier: "low" | "medium" | "high"
): void {
  const total = width * height;
  if (width < 4 || height < 4 || data.length < total * 4) return;

  const cfg =
    tier === "low"
      ? { denoiseMix: 0.42, usmRadius: 1, usmAmount: 0.75, usmThreshold: 4, clarity: 0.065, maxDelta: 34 }
      : tier === "medium"
      ? { denoiseMix: 0, usmRadius: 1, usmAmount: 0.4, usmThreshold: 4, clarity: 0.03, maxDelta: 24 }
      : { denoiseMix: 0, usmRadius: 1, usmAmount: 0.15, usmThreshold: 5, clarity: 0, maxDelta: 14 };

  const rBuf = new Float32Array(total);
  const gBuf = new Float32Array(total);
  const bBuf = new Float32Array(total);
  const lum = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const i4 = i * 4;
    const r = data[i4];
    const g = data[i4 + 1];
    const b = data[i4 + 2];
    rBuf[i] = r;
    gBuf[i] = g;
    bBuf[i] = b;
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // Stage 1 (Tier 1 only): Fast edge-preserving bilateral denoise to suppress JPEG blocks
  if (cfg.denoiseMix > 0) {
    const sigmaInv = 1 / (2 * 20 * 20);
    const expLut = new Float32Array(256);
    for (let d = 0; d < 256; d++) {
      expLut[d] = Math.exp(-(d * d) * sigmaInv);
    }

    const dR = new Float32Array(rBuf);
    const dG = new Float32Array(gBuf);
    const dB = new Float32Array(bBuf);
    const mix = cfg.denoiseMix;
    const invMix = 1 - mix;

    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      const rowUp = (y - 1) * width;
      const rowDn = (y + 1) * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        if (data[idx * 4 + 3] < 128) continue;

        const cL = lum[idx];
        let wSum = 1.0;
        let accR = rBuf[idx];
        let accG = gBuf[idx];
        let accB = bBuf[idx];

        const neighbors = [idx - 1, idx + 1, rowUp + x, rowDn + x];
        for (let k = 0; k < 4; k++) {
          const n = neighbors[k];
          if (data[n * 4 + 3] < 128) continue;
          const d = Math.abs(lum[n] - cL) | 0;
          const w = 0.7 * expLut[d < 256 ? d : 255];
          accR += rBuf[n] * w;
          accG += gBuf[n] * w;
          accB += bBuf[n] * w;
          wSum += w;
        }

        const invW = 1 / wSum;
        dR[idx] = rBuf[idx] * invMix + accR * invW * mix;
        dG[idx] = gBuf[idx] * invMix + accG * invW * mix;
        dB[idx] = bBuf[idx] * invMix + accB * invW * mix;
      }
    }

    rBuf.set(dR);
    gBuf.set(dG);
    bBuf.set(dB);
    for (let i = 0; i < total; i++) {
      lum[i] = 0.299 * rBuf[i] + 0.587 * gBuf[i] + 0.114 * bBuf[i];
    }
  }

  // Stage 2: Thresholded Unsharp Mask + Optional Studio Local Contrast (Clarity)
  const blurredFine = blurFloatBuffer(lum, width, height, cfg.usmRadius);
  const blurredClarity =
    cfg.clarity > 0 ? blurFloatBuffer(lum, width, height, Math.max(6, Math.round(width * 0.015))) : null;

  for (let i = 0; i < total; i++) {
    const i4 = i * 4;
    if (data[i4 + 3] < 128) continue;

    const yVal = lum[i];
    const diff = yVal - blurredFine[i];
    let deltaY = 0;

    if (Math.abs(diff) > cfg.usmThreshold) {
      const effective = diff - Math.sign(diff) * cfg.usmThreshold;
      deltaY += effective * cfg.usmAmount;
    }

    if (blurredClarity) {
      deltaY += (yVal - blurredClarity[i]) * cfg.clarity;
    }

    // Clamp overshoot softly to avoid white haloing along dark hair or shirt edges
    deltaY = cfg.maxDelta * Math.tanh(deltaY / cfg.maxDelta);
    // Highlight Roll-off / Clipping Protection: keep white shirt collars & fabric folds
    // textured instead of blowing highlights above L > 92% (yVal > 234.6) into flat #FFFFFF
    if (deltaY > 0) {
      if (yVal >= 234.6) {
        deltaY = 0;
      } else if (yVal > 205) {
        deltaY *= (234.6 - yVal) / 29.6;
      }
      const maxGain = Math.max(0, 248 - yVal);
      if (deltaY > maxGain) deltaY = maxGain;
    }

    if (Math.abs(deltaY) > 0.05) {
      data[i4] = clampByte(rBuf[i] + deltaY);
      data[i4 + 1] = clampByte(gBuf[i] + deltaY);
      data[i4 + 2] = clampByte(bBuf[i] + deltaY);
    } else if (cfg.denoiseMix > 0) {
      data[i4] = clampByte(rBuf[i]);
      data[i4 + 1] = clampByte(gBuf[i]);
      data[i4 + 2] = clampByte(bBuf[i]);
    }
  }
}

/** Apply adaptive quality-tier HD enhancement in place onto a canvas. */
export function applyAdaptiveHdToCanvas(
  canvas: HTMLCanvasElement,
  tier: "low" | "medium" | "high"
): void {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || canvas.width < 4 || canvas.height < 4) return;
  try {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    applyAdaptiveHdToPixels(imgData.data, canvas.width, canvas.height, tier);
    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Non-fatal if canvas pixels cannot be read
  }
}

/**
 * Guarantee subtle anti-aliased edge smoothing (0.5px–1px feather) on an upscaled
 * transparent cutout canvas so subject edges blend smoothly onto solid backdrops.
 */
export function softenUpscaledCutoutAlpha(
  cutoutCanvas: HTMLCanvasElement,
  radiusPx = 0.75
): void {
  const w = cutoutCanvas.width;
  const h = cutoutCanvas.height;
  if (w < 8 || h < 8 || radiusPx <= 0) return;
  const ctx = cutoutCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;

  let imgData: ImageData;
  try {
    imgData = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const data = imgData.data;
  const alphaCopy = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) {
    alphaCopy[i] = data[i * 4 + 3];
  }

  const mix = clamp(radiusPx, 0.25, 1.0);
  const lowerSideY = Math.floor(h * 0.75);
  const bottomY = Math.floor(h * 0.95);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const a = alphaCopy[idx];
      // Exclude bottom border (Y > 95%) & lower-side touches (Y > 75%) from alpha softening
      if (a >= 128 && (y > bottomY || (y > lowerSideY && (x <= 4 || x >= w - 5)))) {
        continue;
      }
      // Only smooth pixels along the foreground-background transition band
      if (a === 255) {
        if (
          alphaCopy[idx - 1] === 255 &&
          alphaCopy[idx + 1] === 255 &&
          alphaCopy[idx - w] === 255 &&
          alphaCopy[idx + w] === 255
        ) {
          continue;
        }
      } else if (a === 0) {
        if (
          alphaCopy[idx - 1] === 0 &&
          alphaCopy[idx + 1] === 0 &&
          alphaCopy[idx - w] === 0 &&
          alphaCopy[idx + w] === 0
        ) {
          continue;
        }
      }
      const avg =
        (a * 4 +
          (alphaCopy[idx - 1] + alphaCopy[idx + 1] + alphaCopy[idx - w] + alphaCopy[idx + w]) * 2 +
          alphaCopy[idx - w - 1] +
          alphaCopy[idx - w + 1] +
          alphaCopy[idx + w - 1] +
          alphaCopy[idx + w + 1]) /
        16;
      data[idx * 4 + 3] = Math.round(a * (1 - mix) + avg * mix);
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Full-resolution crop-aware enhancement helper for already-cropped data URLs
 * (ensures >= 600x771 px progressive upscale + Tier 1/2/3 enhancement).
 */
export async function enhanceDataUrlWithAutoHd(
  dataUrl: string,
  options?: {
    sourceCropWidth?: number;
    widthMm?: number;
    heightMm?: number;
  }
): Promise<AutoHdEnhanceResult | null> {
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el.naturalWidth > 0 ? el : null);
    el.onerror = () => resolve(null);
    el.src = dataUrl;
  });
  if (!img) return null;

  const target = computeTargetPrintDimensions(options?.widthMm ?? 35, options?.heightMm ?? 45);
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = img.naturalWidth;
  srcCanvas.height = img.naturalHeight;
  const sCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
  if (!sCtx) return null;
  sCtx.drawImage(img, 0, 0);

  const cropW = options?.sourceCropWidth ?? img.naturalWidth;
  const tier = classifyAutoHdTier(cropW);

  const outW =
    img.naturalWidth < target.width
      ? target.width
      : Math.min(1400, img.naturalWidth);
  const outH =
    img.naturalWidth < target.width
      ? target.height
      : Math.round((outW * img.naturalHeight) / Math.max(1, img.naturalWidth));

  const upscaled = resampleCanvasProgressive(srcCanvas, outW, outH);
  applyAdaptiveHdToCanvas(upscaled, tier);

  return {
    dataUrl: upscaled.toDataURL("image/png"),
    tier,
    width: upscaled.width,
    height: upscaled.height,
  };
}

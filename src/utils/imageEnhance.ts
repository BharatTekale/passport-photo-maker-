/**
 * Offline Studio Photo Auto-Enhance & Multi-Scale Deblur Engine (100% Client-Side, Zero AI)
 *
 * Restores blurry, soft, low-res, dull, or color-cast mobile/scanned portraits using:
 *   1. Edge-preserving 3x3 bilateral denoise (cleans JPEG/scan grain without blurring eyes/hair)
 *   2. Subject-only adaptive auto-levels + gentle white balance + underexposure midtone lift
 *   3. Multi-scale halo-protected deblur (fine radius 1px + medium blur-recovery radius 3px)
 *   4. Subtle skin-safe vibrance restoration
 */

export type OfflineEnhanceMode = "natural" | "hd" | "deblur";

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Fast separable Gaussian-like 1D blur on a Float32 luminance/channel buffer.
 * Runs in O(W*H) per radius via 2 box passes (approximates Gaussian cleanly without ringing).
 */
function separableBlurFloat(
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

  // Pass 1: Horizontal moving average
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cx = k < 0 ? 0 : k >= width ? width - 1 : k;
      sum += src[row + cx];
    }
    tmp[row] = sum / win;
    for (let x = 1; x < width; x++) {
      const removeIdx = x - radius - 1;
      const addIdx = x + radius;
      const rx = removeIdx < 0 ? 0 : removeIdx;
      const ax = addIdx >= width ? width - 1 : addIdx;
      sum += src[row + ax] - src[row + rx];
      tmp[row + x] = sum / win;
    }
  }

  // Pass 2: Vertical moving average
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cy = k < 0 ? 0 : k >= height ? height - 1 : k;
      sum += tmp[cy * width + x];
    }
    out[x] = sum / win;
    for (let y = 1; y < height; y++) {
      const removeIdx = y - radius - 1;
      const addIdx = y + radius;
      const ry = removeIdx < 0 ? 0 : removeIdx;
      const ay = addIdx >= height ? height - 1 : addIdx;
      sum += tmp[ay * width + x] - tmp[ry * width + x];
      out[y * width + x] = sum / win;
    }
  }

  return out;
}

/**
 * Apply 100% offline studio enhancement & blur restoration directly to the subject canvas.
 * Preserves alpha channel cleanly so background removal & defringe edges remain spotless.
 */
export function applyOfflineStudioEnhance(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: OfflineEnhanceMode = "hd",
  strengthPct: number = 75
): void {
  const s = clamp(strengthPct / 100, 0, 1);
  if (s <= 0.01) return;

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const total = width * height;

  // Mode tuning parameters
  const cfg =
    mode === "natural"
      ? {
          denoiseMix: 0.35 * s,
          levelsMix: 0.48 * s,
          wbMix: 0.25 * s,
          fineSharp: 0.85 * s,
          medDeblur: 0.45 * s,
          clarity: 0.14 * s,
          vibrance: 0.08 * s,
        }
      : mode === "deblur"
      ? {
          denoiseMix: 0.48 * s,
          levelsMix: 0.68 * s,
          wbMix: 0.34 * s,
          fineSharp: 1.65 * s,
          medDeblur: 1.05 * s,
          clarity: 0.26 * s,
          vibrance: 0.12 * s,
        }
      : {
          // "hd" balanced studio clarity
          denoiseMix: 0.42 * s,
          levelsMix: 0.6 * s,
          wbMix: 0.3 * s,
          fineSharp: 1.25 * s,
          medDeblur: 0.72 * s,
          clarity: 0.2 * s,
          vibrance: 0.11 * s,
        };

  // =========================================================================
  // STAGE 1: Edge-Preserving 3x3 Bilateral Denoise (cleans JPEG/scan grain)
  // =========================================================================
  const rBuf = new Float32Array(total);
  const gBuf = new Float32Array(total);
  const bBuf = new Float32Array(total);
  const lumOrig = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const i4 = i * 4;
    const r = data[i4];
    const g = data[i4 + 1];
    const b = data[i4 + 2];
    rBuf[i] = r;
    gBuf[i] = g;
    bBuf[i] = b;
    lumOrig[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  if (cfg.denoiseMix > 0.05) {
    const sigmaInv = 1 / (2 * 22 * 22); // Range sigma ~22 preserves eyes, hair, collar edges
    const dR = new Float32Array(rBuf);
    const dG = new Float32Array(gBuf);
    const dB = new Float32Array(bBuf);

    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        if (data[idx * 4 + 3] < 220) continue;

        const cL = lumOrig[idx];
        let wSum = 1.0;
        let accR = rBuf[idx];
        let accG = gBuf[idx];
        let accB = bBuf[idx];

        const neighbors = [
          idx - 1,
          idx + 1,
          idx - width,
          idx + width,
          idx - width - 1,
          idx - width + 1,
          idx + width - 1,
          idx + width + 1,
        ];

        for (let n = 0; n < 8; n++) {
          const nIdx = neighbors[n];
          if (data[nIdx * 4 + 3] < 220) continue;
          const diff = lumOrig[nIdx] - cL;
          const spatialW = n < 4 ? 0.65 : 0.42;
          const w = spatialW * Math.exp(-(diff * diff) * sigmaInv);
          accR += rBuf[nIdx] * w;
          accG += gBuf[nIdx] * w;
          accB += bBuf[nIdx] * w;
          wSum += w;
        }

        const invW = 1 / wSum;
        const mix = cfg.denoiseMix;
        dR[idx] = rBuf[idx] * (1 - mix) + accR * invW * mix;
        dG[idx] = gBuf[idx] * (1 - mix) + accG * invW * mix;
        dB[idx] = bBuf[idx] * (1 - mix) + accB * invW * mix;
      }
    }

    rBuf.set(dR);
    gBuf.set(dG);
    bBuf.set(dB);
  }

  // =========================================================================
  // STAGE 2: Adaptive Auto Levels + Gentle White Balance + Midtone Lift
  // =========================================================================
  const lumHist = new Uint32Array(256);
  let validCount = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumLum = 0;

  for (let i = 0; i < total; i++) {
    if (data[i * 4 + 3] < 200) continue;
    const r = rBuf[i];
    const g = gBuf[i];
    const b = bBuf[i];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    lumHist[clamp255(l)]++;
    sumR += r;
    sumG += g;
    sumB += b;
    sumLum += l;
    validCount++;
  }

  if (validCount > 100) {
    // Find 1.5% low & 98.5% high luminance percentiles
    const lowTarget = validCount * 0.015;
    const highTarget = validCount * 0.985;
    let cum = 0;
    let pLow = 0;
    let pHigh = 255;

    for (let bin = 0; bin < 256; bin++) {
      cum += lumHist[bin];
      if (cum >= lowTarget) {
        pLow = bin;
        break;
      }
    }
    cum = 0;
    for (let bin = 0; bin < 256; bin++) {
      cum += lumHist[bin];
      if (cum >= highTarget) {
        pHigh = bin;
        break;
      }
    }

    // Clamp stretch limits so extreme dark/bright portraits never clip harshly
    const effLow = clamp(pLow, 0, 58);
    const effHigh = clamp(pHigh, 195, 255);
    const range = Math.max(80, effHigh - effLow);

    // Gentle gray-world white balance gains (clamped to +/-12% to protect skin tones)
    const meanR = sumR / validCount;
    const meanG = sumG / validCount;
    const meanB = sumB / validCount;
    const avgGray = (meanR + meanG + meanB) / 3;

    const wbGainR = 1 + (clamp(avgGray / Math.max(1, meanR), 0.88, 1.12) - 1) * cfg.wbMix;
    const wbGainG = 1 + (clamp(avgGray / Math.max(1, meanG), 0.9, 1.1) - 1) * cfg.wbMix;
    const wbGainB = 1 + (clamp(avgGray / Math.max(1, meanB), 0.88, 1.14) - 1) * cfg.wbMix;

    // Subtle midtone lift if photo is underexposed/dark
    const meanLum = sumLum / validCount;
    const gamma =
      meanLum < 126
        ? clamp(1 - ((126 - meanLum) / 126) * 0.18 * s, 0.84, 1.0)
        : meanLum > 175
        ? clamp(1 + ((meanLum - 175) / 80) * 0.1 * s, 1.0, 1.08)
        : 1.0;

    const levelsMix = cfg.levelsMix;

    for (let i = 0; i < total; i++) {
      if (data[i * 4 + 3] === 0) continue;

      let r = rBuf[i] * wbGainR;
      let g = gBuf[i] * wbGainG;
      let b = bBuf[i] * wbGainB;

      // Apply soft luminance-preserving levels stretch
      const stR = clamp(((r - effLow) * 255) / range, 0, 255);
      const stG = clamp(((g - effLow) * 255) / range, 0, 255);
      const stB = clamp(((b - effLow) * 255) / range, 0, 255);

      r = r * (1 - levelsMix) + stR * levelsMix;
      g = g * (1 - levelsMix) + stG * levelsMix;
      b = b * (1 - levelsMix) + stB * levelsMix;

      if (Math.abs(gamma - 1.0) > 0.005) {
        r = 255 * Math.pow(clamp(r / 255, 0, 1), gamma);
        g = 255 * Math.pow(clamp(g / 255, 0, 1), gamma);
        b = 255 * Math.pow(clamp(b / 255, 0, 1), gamma);
      }

      rBuf[i] = r;
      gBuf[i] = g;
      bBuf[i] = b;
    }
  }

  // =========================================================================
  // STAGE 3: Multi-Scale Luminance Deblur & Structure Clarity
  // (Sharpening luminance Y preserves authentic skin/cloth colors with ZERO color fringing!)
  // =========================================================================
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    lum[i] = 0.299 * rBuf[i] + 0.587 * gBuf[i] + 0.114 * bBuf[i];
  }

  // Scale A: Fine detail (r=1) -> eyes, eyelashes, lips, hair texture
  const blurFine = separableBlurFloat(lum, width, height, 1);
  // Scale B: Medium blur recovery (r=3) -> out-of-focus portrait blur restoration
  const blurMed = separableBlurFloat(lum, width, height, 3);
  // Scale C: Broad local contrast / studio clarity (r=8)
  const blurBroad = separableBlurFloat(lum, width, height, 8);

  const fineThreshold = 2.2;
  const medThreshold = 3.0;

  for (let i = 0; i < total; i++) {
    const i4 = i * 4;
    const a = data[i4 + 3];
    if (a === 0) continue;

    let r = rBuf[i];
    let g = gBuf[i];
    let b = bBuf[i];

    // Skip sharpening on semi-transparent boundary pixels so cutout edges stay razor-clean & halo-free
    if (a >= 235) {
      const yVal = lum[i];

      // Fine-detail high-pass with noise threshold
      let dFine = yVal - blurFine[i];
      if (Math.abs(dFine) < fineThreshold) {
        dFine = 0;
      } else {
        dFine -= Math.sign(dFine) * fineThreshold;
      }

      // Medium deblur high-pass (restores soft/blurred portraits!)
      let dMed = blurFine[i] - blurMed[i];
      if (Math.abs(dMed) < medThreshold) {
        dMed = 0;
      } else {
        dMed -= Math.sign(dMed) * medThreshold;
      }

      // Broad studio micro-contrast
      const dBroad = yVal - blurBroad[i];

      // Combine with soft overshoot limiting (prevents white halos around dark hair/collar)
      let deltaY =
        dFine * cfg.fineSharp +
        dMed * cfg.medDeblur +
        dBroad * cfg.clarity;

      // Soft symmetric clamp around +/- 42 luminance units
      const maxDelta = mode === "deblur" ? 46 : 36;
      deltaY = maxDelta * Math.tanh(deltaY / maxDelta);

      // Protect near-white highlights from blowing out
      if (deltaY > 0 && yVal > 220) {
        deltaY *= clamp((255 - yVal) / 35, 0, 1);
      }

      r = clamp(r + deltaY, 0, 255);
      g = clamp(g + deltaY, 0, 255);
      b = clamp(b + deltaY, 0, 255);
    }

    // =========================================================================
    // STAGE 4: Subtle Skin-Safe Vibrance Restoration
    // =========================================================================
    if (cfg.vibrance > 0.005) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const avg = (r + g + b) / 3;
      // Less boost on already-saturated pixels & warm red/orange skin hues
      const skinGuard = r > g && g > b ? 0.65 : 1.0;
      const vibBoost = cfg.vibrance * (1 - sat) * skinGuard;

      r = r + (r - avg) * vibBoost;
      g = g + (g - avg) * vibBoost;
      b = b + (b - avg) * vibBoost;
    }

    data[i4] = clamp255(r);
    data[i4 + 1] = clamp255(g);
    data[i4 + 2] = clamp255(b);
  }

  ctx.putImageData(imgData, 0, 0);
}

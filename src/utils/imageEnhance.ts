/**
 * Offline Studio Photo Auto-Enhance, Dehaze & Multi-Scale Deblur Engine (100% Client-Side, Zero AI)
 *
 * Restores dull, hazy, yellow-cast, blurry, or low-resolution ID-card/mobile portraits using:
 *   1. Edge-preserving 3x3 bilateral denoise (cleans JPEG/scan blocks without blurring eyes/hair)
 *   2. Subject-midtone white balance (ignores pure white backdrop & clipped black so yellow/dull casts clear cleanly)
 *   3. Adaptive dehaze levels stretch + soft S-curve contrast + underexposed shadow lift
 *   4. Resolution-adaptive 3-scale halo-protected focus recovery (fine + medium + wide deblur + studio clarity)
 *   5. Skin-safe natural vibrance restoration
 */

export type OfflineEnhanceMode = "natural" | "hd" | "deblur";

function clamp255(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v >= 255 ? 255 : Math.round(v);
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

/**
 * Fast separable Gaussian-like blur on a Float32 luminance buffer.
 * Runs in O(W*H) per pass; 2 passes yield a smooth Gaussian kernel without box ringing.
 */
function separableBlurFloat(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
  passes = 1
): Float32Array {
  const total = width * height;
  if (radius <= 0) return new Float32Array(src);

  let current: Float32Array = src;
  const tmp = new Float32Array(total);
  const win = radius * 2 + 1;

  for (let p = 0; p < passes; p++) {
    const out = new Float32Array(total);

    // Pass A: Horizontal moving average
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const cx = k < 0 ? 0 : k >= width ? width - 1 : k;
        sum += current[row + cx];
      }
      tmp[row] = sum / win;
      for (let x = 1; x < width; x++) {
        const removeIdx = x - radius - 1;
        const addIdx = x + radius;
        const rx = removeIdx < 0 ? 0 : removeIdx;
        const ax = addIdx >= width ? width - 1 : addIdx;
        sum += current[row + ax] - current[row + rx];
        tmp[row + x] = sum / win;
      }
    }

    // Pass B: Vertical moving average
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

    current = out;
  }

  return current;
}

/**
 * Apply 100% offline studio enhancement, dehazing, and blur restoration directly to the subject canvas.
 * Preserves alpha channel cleanly so background removal & defringe edges remain spotless.
 */
export function applyOfflineStudioEnhance(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: OfflineEnhanceMode = "hd",
  strengthPct: number = 75
): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 4 || height < 4) return;
  const safeStrength = Number.isFinite(strengthPct) ? strengthPct : 75;
  const s = clamp(safeStrength / 100, 0, 1);
  if (s <= 0.01) return;

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const total = width * height;

  // Resolution-adaptive kernel scale so 560px preview and 1200px+ 300-DPI print match identically
  const pxScale = clamp(Math.round(Math.min(width, height) / 480), 1, 4);

  const cfg =
    mode === "natural"
      ? {
          denoiseMix: 0.42 * s,
          levelsMix: 0.56 * s,
          wbMix: 0.45 * s,
          shadowLift: 0.16 * s,
          sCurve: 0.16 * s,
          fineSharp: 1.05 * s,
          medDeblur: 0.72 * s,
          wideDeblur: 0.35 * s,
          clarity: 0.22 * s,
          vibrance: 0.12 * s,
          deconvPasses: 1,
        }
      : mode === "deblur"
      ? {
          denoiseMix: 0.62 * s,
          levelsMix: 0.78 * s,
          wbMix: 0.62 * s,
          shadowLift: 0.24 * s,
          sCurve: 0.26 * s,
          fineSharp: 1.95 * s,
          medDeblur: 1.55 * s,
          wideDeblur: 0.85 * s,
          clarity: 0.38 * s,
          vibrance: 0.16 * s,
          deconvPasses: 2,
        }
      : {
          // "hd" crisp studio clarity (default)
          denoiseMix: 0.52 * s,
          levelsMix: 0.68 * s,
          wbMix: 0.54 * s,
          shadowLift: 0.2 * s,
          sCurve: 0.22 * s,
          fineSharp: 1.5 * s,
          medDeblur: 1.15 * s,
          wideDeblur: 0.6 * s,
          clarity: 0.3 * s,
          vibrance: 0.14 * s,
          deconvPasses: 1,
        };

  // =========================================================================
  // STAGE 1: Edge-Preserving Bilateral Denoise (cleans JPEG/ID-scan blocks)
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
    // Precompute Gaussian range kernel LUT over |deltaL| in [0..255] to avoid ~14M Math.exp calls per 300-DPI photo
    const sigmaInv = 1 / (2 * 24 * 24);
    const expLut = new Float32Array(256);
    for (let d = 0; d < 256; d++) {
      expLut[d] = Math.exp(-(d * d) * sigmaInv);
    }

    const step = pxScale;
    const dR = new Float32Array(rBuf);
    const dG = new Float32Array(gBuf);
    const dB = new Float32Array(bBuf);
    const mix = cfg.denoiseMix;
    const invMix = 1 - mix;

    for (let y = step; y < height - step; y++) {
      const row = y * width;
      const rowUp = (y - step) * width;
      const rowDn = (y + step) * width;
      for (let x = step; x < width - step; x++) {
        const idx = row + x;
        if (data[idx * 4 + 3] < 220) continue;

        const cL = lumOrig[idx];
        let wSum = 1.0;
        let accR = rBuf[idx];
        let accG = gBuf[idx];
        let accB = bBuf[idx];

        // Unrolled 8-neighbor bilateral accumulation (zero per-pixel array allocations)
        let nIdx = idx - step;
        if (data[nIdx * 4 + 3] >= 220) {
          const d = Math.abs(lumOrig[nIdx] - cL) | 0;
          const w = 0.72 * expLut[d < 256 ? d : 255];
          accR += rBuf[nIdx] * w; accG += gBuf[nIdx] * w; accB += bBuf[nIdx] * w; wSum += w;
        }
        nIdx = idx + step;
        if (data[nIdx * 4 + 3] >= 220) {
          const d = Math.abs(lumOrig[nIdx] - cL) | 0;
          const w = 0.72 * expLut[d < 256 ? d : 255];
          accR += rBuf[nIdx] * w; accG += gBuf[nIdx] * w; accB += bBuf[nIdx] * w; wSum += w;
        }
        nIdx = rowUp + x;
        if (data[nIdx * 4 + 3] >= 220) {
          const d = Math.abs(lumOrig[nIdx] - cL) | 0;
          const w = 0.72 * expLut[d < 256 ? d : 255];
          accR += rBuf[nIdx] * w; accG += gBuf[nIdx] * w; accB += bBuf[nIdx] * w; wSum += w;
        }
        nIdx = rowDn + x;
        if (data[nIdx * 4 + 3] >= 220) {
          const d = Math.abs(lumOrig[nIdx] - cL) | 0;
          const w = 0.72 * expLut[d < 256 ? d : 255];
          accR += rBuf[nIdx] * w; accG += gBuf[nIdx] * w; accB += bBuf[nIdx] * w; wSum += w;
        }
        nIdx = rowUp + x - step;
        if (data[nIdx * 4 + 3] >= 220) {
          const d = Math.abs(lumOrig[nIdx] - cL) | 0;
          const w = 0.45 * expLut[d < 256 ? d : 255];
          accR += rBuf[nIdx] * w; accG += gBuf[nIdx] * w; accB += bBuf[nIdx] * w; wSum += w;
        }
        nIdx = rowUp + x + step;
        if (data[nIdx * 4 + 3] >= 220) {
          const d = Math.abs(lumOrig[nIdx] - cL) | 0;
          const w = 0.45 * expLut[d < 256 ? d : 255];
          accR += rBuf[nIdx] * w; accG += gBuf[nIdx] * w; accB += bBuf[nIdx] * w; wSum += w;
        }
        nIdx = rowDn + x - step;
        if (data[nIdx * 4 + 3] >= 220) {
          const d = Math.abs(lumOrig[nIdx] - cL) | 0;
          const w = 0.45 * expLut[d < 256 ? d : 255];
          accR += rBuf[nIdx] * w; accG += gBuf[nIdx] * w; accB += bBuf[nIdx] * w; wSum += w;
        }
        nIdx = rowDn + x + step;
        if (data[nIdx * 4 + 3] >= 220) {
          const d = Math.abs(lumOrig[nIdx] - cL) | 0;
          const w = 0.45 * expLut[d < 256 ? d : 255];
          accR += rBuf[nIdx] * w; accG += gBuf[nIdx] * w; accB += bBuf[nIdx] * w; wSum += w;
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
  }

  // =========================================================================
  // STAGE 2: Subject-Midtone White Balance, Dehaze & Adaptive Shadow Recovery
  // (Ignores pure white backdrop & clipped black so dull/yellow faces truly pop!)
  // =========================================================================
  const midHist = new Uint32Array(256);
  let midCount = 0;
  let wbCount = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumLum = 0;

  // Focus statistics primarily on the center portrait zone (12%..88% X, 10%..92% Y)
  const xMinStat = Math.floor(width * 0.12);
  const xMaxStat = Math.ceil(width * 0.88);
  const yMinStat = Math.floor(height * 0.1);
  const yMaxStat = Math.ceil(height * 0.92);

  for (let y = yMinStat; y < yMaxStat; y++) {
    const row = y * width;
    for (let x = xMinStat; x < xMaxStat; x++) {
      const i = row + x;
      if (data[i * 4 + 3] < 200) continue;
      const r = rBuf[i];
      const g = gBuf[i];
      const b = bBuf[i];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;

      // Exclude blown-out white background (>238) from subject levels & color cast measurement
      if (l < 238) {
        midHist[clamp255(l)]++;
        midCount++;
        sumLum += l;
      }

      // Measure color cast only on valid non-clipped, moderately saturated midtones
      if (l > 26 && l < 230) {
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
        // Skip hyper-saturated red/blue clothing so bright shirts don't skew white balance
        if (sat < 0.62) {
          sumR += r;
          sumG += g;
          sumB += b;
          wbCount++;
        }
      }
    }
  }

  if (midCount > 100) {
    // 3% low & 97% high percentiles of the SUBJECT (not white backdrop) -> strips milky haze!
    const lowTarget = midCount * 0.03;
    const highTarget = midCount * 0.97;
    let cum = 0;
    let pLow = 0;
    let pHigh = 240;

    for (let bin = 0; bin < 256; bin++) {
      cum += midHist[bin];
      if (cum >= lowTarget) {
        pLow = bin;
        break;
      }
    }
    cum = 0;
    for (let bin = 0; bin < 256; bin++) {
      cum += midHist[bin];
      if (cum >= highTarget) {
        pHigh = bin;
        break;
      }
    }

    const effLow = clamp(pLow, 0, 68);
    const effHigh = clamp(pHigh, 172, 246);
    const range = Math.max(72, effHigh - effLow);

    // True neutral white-balance recovery (cleans warm yellow/greenish indoor & ID-card scans!)
    let wbGainR = 1;
    let wbGainG = 1;
    let wbGainB = 1;
    if (wbCount > 80) {
      const meanR = sumR / wbCount;
      const meanG = sumG / wbCount;
      const meanB = sumB / wbCount;
      const avgGray = (meanR + meanG + meanB) / 3;

      // Gently preserve natural warm skin bias (+4% R, +1% G) while neutralizing heavy yellow/cyan casts
      const targetR = avgGray * 1.03;
      const targetG = avgGray * 1.0;
      const targetB = avgGray * 0.98;

      wbGainR = 1 + (clamp(targetR / Math.max(1, meanR), 0.82, 1.18) - 1) * cfg.wbMix;
      wbGainG = 1 + (clamp(targetG / Math.max(1, meanG), 0.85, 1.15) - 1) * cfg.wbMix;
      wbGainB = 1 + (clamp(targetB / Math.max(1, meanB), 0.84, 1.24) - 1) * cfg.wbMix;
    }

    // Adaptive midtone lift if subject face is dark/dull
    const meanLum = sumLum / midCount;
    const gamma =
      meanLum < 138
        ? clamp(1 - ((138 - meanLum) / 138) * 0.28 * s, 0.78, 1.0)
        : meanLum > 188
        ? clamp(1 + ((meanLum - 188) / 68) * 0.12 * s, 1.0, 1.1)
        : 1.0;

    const levelsMix = cfg.levelsMix;
    const sCurveAmt = cfg.sCurve;
    const shadowLiftAmt = cfg.shadowLift;

    for (let i = 0; i < total; i++) {
      if (data[i * 4 + 3] === 0) continue;

      let r = clamp(rBuf[i] * wbGainR, 0, 255);
      let g = clamp(gBuf[i] * wbGainG, 0, 255);
      let b = clamp(bBuf[i] * wbGainB, 0, 255);

      // Dehaze & dynamic-range stretch
      const stR = clamp(((r - effLow) * 255) / range, 0, 255);
      const stG = clamp(((g - effLow) * 255) / range, 0, 255);
      const stB = clamp(((b - effLow) * 255) / range, 0, 255);

      r = r * (1 - levelsMix) + stR * levelsMix;
      g = g * (1 - levelsMix) + stG * levelsMix;
      b = b * (1 - levelsMix) + stB * levelsMix;

      // Underexposed midtone gamma lift
      if (Math.abs(gamma - 1.0) > 0.005) {
        r = 255 * Math.pow(clamp(r / 255, 0, 1), gamma);
        g = 255 * Math.pow(clamp(g / 255, 0, 1), gamma);
        b = 255 * Math.pow(clamp(b / 255, 0, 1), gamma);
      }

      // Soft shadow recovery (brightens dark under-eye/chin shadows without washing out deep blacks)
      const lumCurr = 0.299 * r + 0.587 * g + 0.114 * b;
      if (shadowLiftAmt > 0.01 && lumCurr > 18 && lumCurr < 135) {
        const t = (135 - lumCurr) / 117;
        const bell = t * (1 - Math.exp(-(lumCurr - 18) / 22));
        const boost = 1 + shadowLiftAmt * 0.48 * bell;
        r = clamp(r * boost, 0, 255);
        g = clamp(g * boost, 0, 255);
        b = clamp(b * boost, 0, 255);
      }

      // Crisp studio S-curve contrast (removes dull flatness while protecting highlights & blacks)
      if (sCurveAmt > 0.01) {
        const applySCurve = (v: number) => {
          const n = clamp(v / 255, 0, 1);
          const curved = n < 0.5 ? 2 * n * n : 1 - 2 * (1 - n) * (1 - n);
          return (n * (1 - sCurveAmt) + curved * sCurveAmt) * 255;
        };
        r = applySCurve(r);
        g = applySCurve(g);
        b = applySCurve(b);
      }

      rBuf[i] = r;
      gBuf[i] = g;
      bBuf[i] = b;
    }
  }

  // =========================================================================
  // STAGE 3: Resolution-Adaptive 3-Scale Focus Recovery & Studio Micro-Contrast
  // (Sharpening luminance Y preserves authentic skin/cloth colors with ZERO color halos!)
  // =========================================================================
  const rFine = Math.max(1, pxScale);
  const rMed = Math.max(3, pxScale * 3);
  const rWide = Math.max(6, pxScale * 6);
  const rBroad = Math.max(14, pxScale * 14);

  let lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    lum[i] = 0.299 * rBuf[i] + 0.587 * gBuf[i] + 0.114 * bBuf[i];
  }

  // Optional 2-pass iterative deconvolution in "deblur" mode for severely soft/ID-cropped photos
  for (let pass = 0; pass < cfg.deconvPasses; pass++) {
    const passScale = cfg.deconvPasses === 2 ? (pass === 0 ? 0.65 : 0.55) : 1.0;
    const blurFine = separableBlurFloat(lum, width, height, rFine, 1);
    const blurMed = separableBlurFloat(lum, width, height, rMed, 2);
    const blurWide = separableBlurFloat(lum, width, height, rWide, 2);
    const blurBroad = pass === cfg.deconvPasses - 1 ? separableBlurFloat(lum, width, height, rBroad, 1) : null;

    const fineThreshold = 0.9;
    const medThreshold = 1.3;
    const wideThreshold = 1.8;
    const maxDelta = mode === "deblur" ? 54 : 44;

    const nextLum = new Float32Array(lum);

    for (let i = 0; i < total; i++) {
      const a = data[i * 4 + 3];
      if (a < 235) continue;

      const yVal = lum[i];

      // Band 1: Fine texture (eyes, eyelashes, lips, hair)
      let dFine = yVal - blurFine[i];
      if (Math.abs(dFine) < fineThreshold) dFine = 0;
      else dFine -= Math.sign(dFine) * fineThreshold;

      // Band 2: Medium focus recovery (classic out-of-focus portrait softness)
      let dMed = blurFine[i] - blurMed[i];
      if (Math.abs(dMed) < medThreshold) dMed = 0;
      else dMed -= Math.sign(dMed) * medThreshold;

      // Band 3: Wide focus recovery (low-res upscaled ID-card / WhatsApp crop blur!)
      let dWide = blurMed[i] - blurWide[i];
      if (Math.abs(dWide) < wideThreshold) dWide = 0;
      else dWide -= Math.sign(dWide) * wideThreshold;

      // Band 4: Broad studio local contrast (lifts dull flat faces into crisp 3D depth)
      const dBroad = blurBroad ? yVal - blurBroad[i] : 0;

      let deltaY =
        (dFine * cfg.fineSharp + dMed * cfg.medDeblur + dWide * cfg.wideDeblur) * passScale +
        dBroad * cfg.clarity;

      // Soft symmetric overshoot protection (eliminates harsh white ringing around dark hair)
      deltaY = maxDelta * Math.tanh(deltaY / maxDelta);

      // Protect bright white highlights (L > 92%, yVal > 234.6) from blowing out to flat #FFFFFF
      if (deltaY > 0) {
        if (yVal >= 234.6) {
          deltaY = 0;
        } else if (yVal > 205) {
          deltaY *= (234.6 - yVal) / 29.6;
        }
        const maxGain = Math.max(0, 248 - yVal);
        if (deltaY > maxGain) deltaY = maxGain;
      }

      nextLum[i] = clamp(yVal + deltaY, 0, 255);
    }

    // Apply luminance delta proportionally to RGB so chroma/skin hue stays natural
    for (let i = 0; i < total; i++) {
      if (data[i * 4 + 3] < 235) continue;
      const deltaY = nextLum[i] - lum[i];
      if (Math.abs(deltaY) > 0.001) {
        rBuf[i] = clamp(rBuf[i] + deltaY, 0, 255);
        gBuf[i] = clamp(gBuf[i] + deltaY, 0, 255);
        bBuf[i] = clamp(bBuf[i] + deltaY, 0, 255);
      }
    }

    lum = nextLum;
  }

  // =========================================================================
  // STAGE 4: Skin-Safe Natural Vibrance Restoration
  // =========================================================================
  for (let i = 0; i < total; i++) {
    const i4 = i * 4;
    if (data[i4 + 3] === 0) continue;

    let r = rBuf[i];
    let g = gBuf[i];
    let b = bBuf[i];

    if (cfg.vibrance > 0.005) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const avg = (r + g + b) / 3;
      const skinGuard = r > g && g > b ? 0.58 : 1.0;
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

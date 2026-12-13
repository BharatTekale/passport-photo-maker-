/**
 * Studio-Grade Edge Matting, Inward-Only Feathering & Edge Color Decontamination
 *
 * Eliminates white halos and pale cutout fringes when replacing light backgrounds
 * with Visa Red, Passport Blue, Navy, Grey, or custom colors—completely offline.
 */

export interface RGBSample {
  r: number;
  g: number;
  b: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1));
  return t * t * (3 - 2 * t);
}

function weightedColorDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return (
    Math.sqrt(
      ((512 + rMean) * dr * dr) / 256 +
        4 * dg * dg +
        ((767 - rMean) * db * db) / 256
    ) * 0.6
  );
}

/**
 * Pass 1: Smart Hair-Edge & Boundary Alpha Matting.
 *
 * Flood-fill stops cleanly at steep gradients, which often leaves a 1–4px ring
 * of blended foreground+background pixels (e.g. dark hair mixed with white wall)
 * at alpha = 255. This pass walks strictly within a narrow 4px fringe around the
 * erased boundary and computes smooth fractional alpha using color-vector projection
 * from the sampled background toward the local interior foreground color.
 */
export function applySmartBoundaryMatting(
  imgPixels: Uint8ClampedArray,
  maskPixels: Uint8ClampedArray,
  shieldPixels: Uint8ClampedArray | null,
  bgSamples: RGBSample[],
  width: number,
  height: number,
  tolerance: number
): void {
  if (bgSamples.length === 0) return;
  const total = width * height;
  const bandRadius = 4;

  // Distance map from erased background pixels (0 = erased, 1..bandRadius = boundary band, 255 = deep interior)
  const distFromBg = new Uint8Array(total);
  distFromBg.fill(255);

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < total; i++) {
    if (maskPixels[i * 4 + 3] < 24) {
      distFromBg[i] = 0;
      queue[tail++] = i;
    }
  }

  // Nothing erased yet -> skip
  if (tail === 0 || tail === total) return;

  while (head < tail) {
    const idx = queue[head++];
    const d = distFromBg[idx];
    if (d >= bandRadius) continue;

    const x = idx % width;
    const y = (idx - x) / width;
    const nextD = d + 1;

    if (x > 0) {
      const n = idx - 1;
      if (distFromBg[n] === 255) {
        distFromBg[n] = nextD;
        queue[tail++] = n;
      }
    }
    if (x + 1 < width) {
      const n = idx + 1;
      if (distFromBg[n] === 255) {
        distFromBg[n] = nextD;
        queue[tail++] = n;
      }
    }
    if (y > 0) {
      const n = idx - width;
      if (distFromBg[n] === 255) {
        distFromBg[n] = nextD;
        queue[tail++] = n;
      }
    }
    if (y + 1 < height) {
      const n = idx + width;
      if (distFromBg[n] === 255) {
        distFromBg[n] = nextD;
        queue[tail++] = n;
      }
    }
  }

  // Refine only pixels in the narrow 1..bandRadius silhouette fringe
  const extendedTol = Math.max(22, tolerance * 1.45);
  const sampleRadius = 4;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const p = rowOff + x;
      const d = distFromBg[p];
      if (d === 0 || d > bandRadius) continue;

      const p4 = p * 4;
      if (shieldPixels && shieldPixels[p4 + 3] > 10) continue;

      const r = imgPixels[p4];
      const g = imgPixels[p4 + 1];
      const b = imgPixels[p4 + 2];

      // Closest background sample color
      let closestBg = bgSamples[0];
      let minBgDist = Infinity;
      for (let s = 0; s < bgSamples.length; s++) {
        const bg = bgSamples[s];
        const cd = weightedColorDist(r, g, b, bg.r, bg.g, bg.b);
        if (cd < minBgDist) {
          minBgDist = cd;
          closestBg = bg;
        }
      }

      // Estimate local deep-interior foreground color (pixels with distFromBg >= bandRadius)
      let fgR = 0;
      let fgG = 0;
      let fgB = 0;
      let fgCount = 0;

      const yMin = Math.max(0, y - sampleRadius);
      const yMax = Math.min(height - 1, y + sampleRadius);
      const xMin = Math.max(0, x - sampleRadius);
      const xMax = Math.min(width - 1, x + sampleRadius);

      for (let ny = yMin; ny <= yMax; ny += 2) {
        const nRow = ny * width;
        for (let nx = xMin; nx <= xMax; nx += 2) {
          const np = nRow + nx;
          if (distFromBg[np] >= bandRadius) {
            const np4 = np * 4;
            fgR += imgPixels[np4];
            fgG += imgPixels[np4 + 1];
            fgB += imgPixels[np4 + 2];
            fgCount++;
          }
        }
      }

      // Case 1: Very close to background color right on the 1–2px rim
      if (d <= 2 && minBgDist <= extendedTol) {
        const rimAlpha = Math.round(
          smoothstep(tolerance * 0.55, extendedTol, minBgDist) * 255
        );
        if (rimAlpha < maskPixels[p4 + 3]) {
          maskPixels[p4 + 3] = rimAlpha;
        }
      }

      if (fgCount === 0) continue;

      fgR /= fgCount;
      fgG /= fgCount;
      fgB /= fgCount;

      // Project pixel RGB onto the vector (closestBg -> localFg)
      const vx = fgR - closestBg.r;
      const vy = fgG - closestBg.g;
      const vz = fgB - closestBg.b;
      const lenSq = vx * vx + vy * vy + vz * vz;

      // Require clear contrast between foreground and background before alpha-matting
      if (lenSq < 650) continue;

      const px = r - closestBg.r;
      const py = g - closestBg.g;
      const pz = b - closestBg.b;
      const t = (px * vx + py * vy + pz * vz) / lenSq;

      // Perpendicular distance from the (bg -> fg) line ensures unrelated hues (skin/lips) aren't eaten
      const projX = closestBg.r + clamp01(t) * vx;
      const projY = closestBg.g + clamp01(t) * vy;
      const projZ = closestBg.b + clamp01(t) * vz;
      const perpDist = Math.hypot(r - projX, g - projY, b - projZ);

      if (perpDist < 34 && t < 0.88) {
        // Outer pixels (d=1,2) matte aggressively; inner pixels (d=3,4) only if strongly bg-mixed
        const cutoff = d <= 2 ? 0.86 : 0.62;
        if (t < cutoff) {
          const softAlpha = Math.round(smoothstep(0.14, cutoff, t) * 255);
          if (softAlpha < maskPixels[p4 + 3]) {
            maskPixels[p4 + 3] = softAlpha;
          }
        }
      }
    }
  }
}

/**
 * Protect bottom (`Y > 95%`) and lower-side (`Y > 75%` where opaque torso/shirt pixels touch
 * or sit within 3px of left/right frame boundaries) alpha values so inward defringe/erosion
 * never carves a 2–4px red/backdrop sliver along the edges of the shirt.
 */
export function snapFrameEdgesAndProtectLowerBounds(
  alpha: Uint8Array,
  width: number,
  height: number
): { leftEdgeTouched: Uint8Array; rightEdgeTouched: Uint8Array; bottomEdgeTouched: Uint8Array } {
  const leftEdgeTouched = new Uint8Array(height);
  const rightEdgeTouched = new Uint8Array(height);
  const bottomEdgeTouched = new Uint8Array(width);

  const lowerSideStartY = Math.floor(height * 0.75);
  const snapDist = Math.min(3, Math.floor(width * 0.05));
  const bottomSnapRows = Math.min(3, Math.floor(height * 0.05));

  for (let y = 0; y < height; y++) {
    const row = y * width;
    // Left frame edge within 3px (prioritize lower torso sides Y > 75% or flush touch)
    let hasLeftFg = false;
    for (let x = 0; x <= snapDist && x < width; x++) {
      if (alpha[row + x] >= 128) {
        hasLeftFg = true;
        break;
      }
    }
    if (hasLeftFg && (y >= lowerSideStartY || alpha[row] >= 128)) {
      leftEdgeTouched[y] = 1;
      for (let x = 0; x <= snapDist && x < width; x++) {
        alpha[row + x] = 255;
      }
    }

    // Right frame edge within 3px
    let hasRightFg = false;
    for (let x = Math.max(0, width - 1 - snapDist); x < width; x++) {
      if (alpha[row + x] >= 128) {
        hasRightFg = true;
        break;
      }
    }
    if (hasRightFg && (y >= lowerSideStartY || alpha[row + width - 1] >= 128)) {
      rightEdgeTouched[y] = 1;
      for (let x = Math.max(0, width - 1 - snapDist); x < width; x++) {
        alpha[row + x] = 255;
      }
    }
  }

  // Bottom frame edge within 3px
  for (let x = 0; x < width; x++) {
    let hasBottomFg = false;
    for (let y = Math.max(0, height - 1 - bottomSnapRows); y < height; y++) {
      if (alpha[y * width + x] >= 128) {
        hasBottomFg = true;
        break;
      }
    }
    if (hasBottomFg) {
      bottomEdgeTouched[x] = 1;
      for (let y = Math.max(0, height - 1 - bottomSnapRows); y < height; y++) {
        alpha[y * width + x] = 255;
      }
    }
  }

  return { leftEdgeTouched, rightEdgeTouched, bottomEdgeTouched };
}

/**
 * Separable O(W*H) morphological erosion (minimum filter) on a 1-channel alpha buffer.
 */
function erodeAlphaSeparable(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  if (radius <= 0) return new Uint8Array(src);
  const tmp = new Uint8Array(width * height);
  const out = new Uint8Array(width * height);

  // Horizontal min pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let minVal = 255;
      const xStart = Math.max(0, x - radius);
      const xEnd = Math.min(width - 1, x + radius);
      for (let k = xStart; k <= xEnd; k++) {
        const v = src[row + k];
        if (v < minVal) minVal = v;
      }
      tmp[row + x] = minVal;
    }
  }

  // Vertical min pass
  for (let y = 0; y < height; y++) {
    const yStart = Math.max(0, y - radius);
    const yEnd = Math.min(height - 1, y + radius);
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let minVal = 255;
      for (let k = yStart; k <= yEnd; k++) {
        const v = tmp[k * width + x];
        if (v < minVal) minVal = v;
      }
      out[row + x] = minVal;
    }
  }

  return out;
}

/**
 * Fast 2-pass Chamfer (1 / 1.414) inward Euclidean distance transform from erased pixels.
 * Values are scaled by 10 (e.g. 10 = 1px inward, 14 = diagonal sqrt(2)px inward).
 */
function computeInwardDistanceX10(
  alpha: Uint8Array,
  width: number,
  height: number,
  maxDistPx: number
): Uint16Array {
  const total = width * height;
  const maxVal = Math.min(65000, Math.ceil((maxDistPx + 4) * 10));
  const dist = new Uint16Array(total);

  for (let i = 0; i < total; i++) {
    dist[i] = alpha[i] <= 12 ? 0 : maxVal;
  }

  // Forward pass (top-left -> bottom-right)
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;

      if (x > 0) {
        const cand = dist[idx - 1] + 10;
        if (cand < d) d = cand;
      }
      if (y > 0) {
        const up = idx - width;
        const cand = dist[up] + 10;
        if (cand < d) d = cand;
        if (x > 0) {
          const candTL = dist[up - 1] + 14;
          if (candTL < d) d = candTL;
        }
        if (x + 1 < width) {
          const candTR = dist[up + 1] + 14;
          if (candTR < d) d = candTR;
        }
      }
      dist[idx] = d;
    }
  }

  // Backward pass (bottom-right -> top-left)
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x--) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;

      if (x + 1 < width) {
        const cand = dist[idx + 1] + 10;
        if (cand < d) d = cand;
      }
      if (y + 1 < height) {
        const down = idx + width;
        const cand = dist[down] + 10;
        if (cand < d) d = cand;
        if (x + 1 < width) {
          const candBR = dist[down + 1] + 14;
          if (candBR < d) d = candBR;
        }
        if (x > 0) {
          const candBL = dist[down - 1] + 14;
          if (candBL < d) d = candBL;
        }
      }
      dist[idx] = d;
    }
  }

  return dist;
}

/**
 * Pass 2 & 3: Inward Edge Defringe + Inward-Only Soft Feather + Edge Color Decontamination.
 *
 * Replaces symmetric canvas blur (which leaks white background pixels outward into a
 * glowing halo) with:
 *   1. Sub-pixel morphological inward erosion (choke) controlled by `defringePx`.
 *   2. Strictly inward-clamped soft feather ramp (`featherPx`) + antialiasing -> ZERO outward glow.
 *   3. Multi-ring foreground RGB diffusion (Photoshop-style Decontaminate Colors) that pulls
 *      boundary/fringe RGB values toward the nearest solid interior hair/skin/clothing color.
 */
export function refineCutoutAndDecontaminate(
  subjectCtx: CanvasRenderingContext2D,
  maskCanvas: HTMLCanvasElement,
  width: number,
  height: number,
  defringePx: number,
  featherPx: number
): void {
  const mCtx = maskCanvas.getContext("2d");
  if (!mCtx) return;

  const total = width * height;
  const maskData = mCtx.getImageData(0, 0, width, height).data;
  const subjImgData = subjectCtx.getImageData(0, 0, width, height);
  const subj = subjImgData.data;

  // 1. Extract base alpha from mask canvas & snap opaque torso/shirt pixels within 3px of frame edges
  const baseAlpha = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    baseAlpha[i] = maskData[i * 4 + 3];
  }
  const { leftEdgeTouched, rightEdgeTouched, bottomEdgeTouched } =
    snapFrameEdgesAndProtectLowerBounds(baseAlpha, width, height);

  const lowerSideY = Math.floor(height * 0.75);
  const bottomProtectY = Math.floor(height * 0.95);
  const protectMarginX = 6;

  // 2. Sub-pixel inward morphological choke (Edge Defringe)
  // Slight automatic inward choke (0.65 * defringePx) pulls stubborn pale fringe inward without eating hair
  const chokeAmount = Math.max(0, defringePx * 0.65);
  let erodedAlpha: Uint8Array;
  if (chokeAmount <= 0.01) {
    erodedAlpha = baseAlpha;
  } else {
    const rLow = Math.floor(chokeAmount);
    const rHigh = Math.ceil(chokeAmount);
    const frac = chokeAmount - rLow;
    if (rLow === rHigh) {
      erodedAlpha = erodeAlphaSeparable(baseAlpha, width, height, rLow);
    } else {
      const lowBuf = rLow === 0 ? baseAlpha : erodeAlphaSeparable(baseAlpha, width, height, rLow);
      const highBuf = erodeAlphaSeparable(baseAlpha, width, height, rHigh);
      erodedAlpha = new Uint8Array(total);
      for (let i = 0; i < total; i++) {
        erodedAlpha[i] = Math.round(lowBuf[i] * (1 - frac) + highBuf[i] * frac);
      }
    }
  }

  // Exclude bottom border (Y > 95%) and lower-side frame touches (Y > 75%) from inward erosion
  for (let y = lowerSideY; y < height; y++) {
    const row = y * width;
    const isBottomBand = y > bottomProtectY;
    const lockLeft = leftEdgeTouched[y] === 1;
    const lockRight = rightEdgeTouched[y] === 1;
    if (!isBottomBand && !lockLeft && !lockRight) continue;
    for (let x = 0; x < width; x++) {
      if (
        (isBottomBand && bottomEdgeTouched[x] === 1 && baseAlpha[row + x] >= 128) ||
        (lockLeft && x < protectMarginX && baseAlpha[row + x] >= 128) ||
        (lockRight && x >= width - protectMarginX && baseAlpha[row + x] >= 128)
      ) {
        erodedAlpha[row + x] = baseAlpha[row + x];
      }
    }
  }

  // 3. Compute inward distance transform from the eroded silhouette boundary
  const maxDistNeeded = Math.max(6, Math.ceil(featherPx + defringePx) + 3);
  const distX10 = computeInwardDistanceX10(erodedAlpha, width, height, maxDistNeeded);

  // 4. Strictly Inward-Only Soft Edge Feathering (ZERO outward expansion!)
  const finalAlpha = new Uint8Array(total);
  if (featherPx > 0.05) {
    const featherX10 = Math.max(10, featherPx * 10);
    for (let i = 0; i < total; i++) {
      const ea = erodedAlpha[i];
      if (ea === 0) {
        finalAlpha[i] = 0;
        continue;
      }
      const d = distX10[i];
      if (d >= featherX10) {
        finalAlpha[i] = ea;
      } else {
        // Smooth inward falloff strictly inside the eroded silhouette
        const ramp = smoothstep(0, featherX10, d);
        finalAlpha[i] = Math.round(ea * ramp);
      }
    }

    // 1-pass 3x3 inward-clamped antialias smoothing for ultra-clean diagonal hair/shoulder edges
    const aaAlpha = new Uint8Array(finalAlpha);
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        const ea = erodedAlpha[idx];
        if (ea === 0 || distX10[idx] > featherX10 + 14) continue;
        const sum =
          finalAlpha[idx] * 4 +
          finalAlpha[idx - 1] * 2 +
          finalAlpha[idx + 1] * 2 +
          finalAlpha[idx - width] * 2 +
          finalAlpha[idx + width] * 2 +
          finalAlpha[idx - width - 1] +
          finalAlpha[idx - width + 1] +
          finalAlpha[idx + width - 1] +
          finalAlpha[idx + width + 1];
        const smoothed = Math.round(sum / 16);
        // Never exceed eroded silhouette ceiling -> strictly zero outward halo
        aaAlpha[idx] = smoothed < ea ? smoothed : ea;
      }
    }
    finalAlpha.set(aaAlpha);
  } else {
    finalAlpha.set(erodedAlpha);
  }

  // Final guard: keep bottom/lower-side frame-touching shirt pixels flush solid (alpha = 255)
  for (let y = lowerSideY; y < height; y++) {
    const row = y * width;
    const isBottomBand = y > bottomProtectY;
    const lockLeft = leftEdgeTouched[y] === 1;
    const lockRight = rightEdgeTouched[y] === 1;
    if (!isBottomBand && !lockLeft && !lockRight) continue;
    for (let x = 0; x < width; x++) {
      if (
        (isBottomBand && bottomEdgeTouched[x] === 1 && baseAlpha[row + x] >= 128) ||
        (lockLeft && x < protectMarginX && baseAlpha[row + x] >= 128) ||
        (lockRight && x >= width - protectMarginX && baseAlpha[row + x] >= 128)
      ) {
        finalAlpha[row + x] = 255;
      }
    }
  }

  // 5. Edge Color Decontamination (Photoshop-style Spill Removal)
  // Diffuse clean interior foreground RGB outward onto boundary/fringe pixels so white-wall spill vanishes
  if (defringePx > 0 || featherPx > 0) {
    // Interior donor distance threshold: solid pixels safely past the white-wall fringe
    const donorMinDistX10 = Math.max(20, Math.round((1.5 + defringePx * 0.55) * 10));
    const maxRimDistX10 = Math.round((Math.max(2.0, featherPx + defringePx * 0.85) + 1.5) * 10);

    const known = new Uint8Array(total);
    const cleanR = new Uint8Array(total);
    const cleanG = new Uint8Array(total);
    const cleanB = new Uint8Array(total);

    for (let i = 0; i < total; i++) {
      if (erodedAlpha[i] >= 242 && distX10[i] >= donorMinDistX10) {
        known[i] = 1;
        const i4 = i * 4;
        cleanR[i] = subj[i4];
        cleanG[i] = subj[i4 + 1];
        cleanB[i] = subj[i4 + 2];
      }
    }

    // Ring-by-ring outward RGB propagation from solid interior to silhouette rim
    const spreadPasses = Math.min(11, Math.ceil(donorMinDistX10 / 10) + 3);
    const nextKnown = new Uint8Array(known);
    const nextR = new Uint8Array(cleanR);
    const nextG = new Uint8Array(cleanG);
    const nextB = new Uint8Array(cleanB);

    for (let pass = 0; pass < spreadPasses; pass++) {
      let changed = false;
      for (let y = 0; y < height; y++) {
        const row = y * width;
        const hasUp = y > 0;
        const hasDown = y + 1 < height;
        for (let x = 0; x < width; x++) {
          const idx = row + x;
          if (known[idx] || finalAlpha[idx] === 0) continue;

          let sr = 0;
          let sg = 0;
          let sb = 0;
          let cnt = 0;

          const hasLeft = x > 0;
          const hasRight = x + 1 < width;

          if (hasLeft && known[idx - 1]) { const n = idx - 1; sr += cleanR[n]; sg += cleanG[n]; sb += cleanB[n]; cnt++; }
          if (hasRight && known[idx + 1]) { const n = idx + 1; sr += cleanR[n]; sg += cleanG[n]; sb += cleanB[n]; cnt++; }
          if (hasUp) {
            const up = idx - width;
            if (known[up]) { sr += cleanR[up]; sg += cleanG[up]; sb += cleanB[up]; cnt++; }
            if (hasLeft && known[up - 1]) { const n = up - 1; sr += cleanR[n]; sg += cleanG[n]; sb += cleanB[n]; cnt++; }
            if (hasRight && known[up + 1]) { const n = up + 1; sr += cleanR[n]; sg += cleanG[n]; sb += cleanB[n]; cnt++; }
          }
          if (hasDown) {
            const dn = idx + width;
            if (known[dn]) { sr += cleanR[dn]; sg += cleanG[dn]; sb += cleanB[dn]; cnt++; }
            if (hasLeft && known[dn - 1]) { const n = dn - 1; sr += cleanR[n]; sg += cleanG[n]; sb += cleanB[n]; cnt++; }
            if (hasRight && known[dn + 1]) { const n = dn + 1; sr += cleanR[n]; sg += cleanG[n]; sb += cleanB[n]; cnt++; }
          }

          if (cnt > 0) {
            nextKnown[idx] = 1;
            nextR[idx] = Math.round(sr / cnt);
            nextG[idx] = Math.round(sg / cnt);
            nextB[idx] = Math.round(sb / cnt);
            changed = true;
          }
        }
      }
      if (!changed) break;
      known.set(nextKnown);
      cleanR.set(nextR);
      cleanG.set(nextG);
      cleanB.set(nextB);
    }

    // Blend decontaminated interior RGB onto semi-transparent & fringe pixels
    const defringeStrength = clamp01(0.45 + defringePx * 0.14);

    for (let i = 0; i < total; i++) {
      const a = finalAlpha[i];
      const i4 = i * 4;
      subj[i4 + 3] = a;

      if (a === 0 || !known[i]) continue;

      const d = distX10[i];
      if (a < 252 || d <= maxRimDistX10) {
        const edgeProx = 1 - smoothstep(0, maxRimDistX10, d);
        const transpProx = a < 252 ? 1 - a / 255 : 0;

        // Stronger spill replacement on semi-transparent pixels & outer rim
        let mix = Math.max(transpProx * 0.96, edgeProx * defringeStrength);

        // On fully opaque rim pixels, boost replacement when pixel is paler/brighter than interior donor (white wall spill!)
        if (a >= 245) {
          const origLum = subj[i4] * 0.299 + subj[i4 + 1] * 0.587 + subj[i4 + 2] * 0.114;
          const cleanLum = cleanR[i] * 0.299 + cleanG[i] * 0.587 + cleanB[i] * 0.114;
          if (origLum <= cleanLum + 6) {
            mix *= 0.35; // Preserve natural dark details on solid interior rim
          } else {
            mix = Math.min(0.95, mix * 1.2); // Strip bright white/grey wall halo aggressively
          }
        }

        if (mix > 0.01) {
          subj[i4] = Math.round(subj[i4] * (1 - mix) + cleanR[i] * mix);
          subj[i4 + 1] = Math.round(subj[i4 + 1] * (1 - mix) + cleanG[i] * mix);
          subj[i4 + 2] = Math.round(subj[i4 + 2] * (1 - mix) + cleanB[i] * mix);
        }
      }
    }
  } else {
    for (let i = 0; i < total; i++) {
      subj[i * 4 + 3] = finalAlpha[i];
    }
  }

  subjectCtx.putImageData(subjImgData, 0, 0);
}

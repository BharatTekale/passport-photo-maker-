/**
 * Shared Aadhaar & ID Card PVC Auto Front+Back Capture Detector
 * + High-Visibility >= 2px Exterior Cutting Marks Renderer.
 *
 * Used by both AadhaarCardMaker (PDF Suite) and IdCardScannerStudio (ID Card CR80 Sheet).
 */

export interface NormalizedCardCropBox {
  x: number; // left % (0..100)
  y: number; // top % (0..100)
  w: number; // width % (5..100)
  h: number; // height % (5..100)
}

export interface DetectedAadhaarBounds {
  front: NormalizedCardCropBox;
  back: NormalizedCardCropBox;
  confidence: "border" | "ink" | "fallback";
}

export const CR80_WIDTH_MM = 85.6;
export const CR80_HEIGHT_MM = 54.0;
export const CR80_ASPECT_RATIO = CR80_WIDTH_MM / CR80_HEIGHT_MM; // 1.585185...

const MIN_BOX_W = 8;
const MIN_BOX_H = 6;
const roundTenth = (v: number) => Math.round(v * 10) / 10;

export function clampNormalizedCropBox(box: NormalizedCardCropBox): NormalizedCardCropBox {
  const w = Math.max(MIN_BOX_W, Math.min(100, box.w));
  const h = Math.max(MIN_BOX_H, Math.min(100, box.h));
  const x = Math.max(0, Math.min(100 - w, box.x));
  const y = Math.max(0, Math.min(100 - h, box.y));
  return {
    x: roundTenth(x),
    y: roundTenth(y),
    w: roundTenth(w),
    h: roundTenth(h),
  };
}

export const DEFAULT_UIDAI_STANDARD_FRONT: NormalizedCardCropBox = {
  x: 4.5,
  y: 69.0,
  w: 44.5,
  h: 20.2,
};

export const DEFAULT_UIDAI_STANDARD_BACK: NormalizedCardCropBox = {
  x: 51.0,
  y: 69.0,
  w: 44.5,
  h: 20.2,
};

/**
 * Pure pixel-buffer analyzer for Aadhaar Front & Back cut-out bounds.
 * Handles:
 *  - Modern 2020–2026 bottom-aligned UIDAI e-Aadhaar PDFs
 *  - Classic 2016–2019 off-center e-Aadhaar PDFs
 *  - Wide landscape dual-panel Front+Back card scans (aspect >= 1.8)
 */
export function detectAadhaarCardBoundsFromPixels(
  data: Uint8ClampedArray,
  aw: number,
  ah: number
): DetectedAadhaarBounds {
  const fallback: DetectedAadhaarBounds = {
    front: { ...DEFAULT_UIDAI_STANDARD_FRONT },
    back: { ...DEFAULT_UIDAI_STANDARD_BACK },
    confidence: "fallback",
  };

  if (aw < 60 || ah < 60 || data.length < aw * ah * 4) {
    return fallback;
  }

  const isInkPixel = (x: number, y: number): boolean => {
    const idx = (y * aw + x) * 4;
    return data[idx] < 232 || data[idx + 1] < 232 || data[idx + 2] < 232;
  };

  const isDarkBorderPixel = (x: number, y: number): boolean => {
    const idx = (y * aw + x) * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    return lum < 155;
  };

  const isPortraitA4 = ah > aw * 1.12;

  // Step 1: Detect horizontal bounds of printed card block
  const prelimYStart = isPortraitA4 ? Math.round(ah * 0.48) : Math.round(ah * 0.04);
  const prelimYEnd = Math.round(ah * 0.985);
  const prelimSpanY = Math.max(1, prelimYEnd - prelimYStart);
  const prelimColInk = new Float32Array(aw);
  const prelimColDark = new Float32Array(aw);

  for (let x = 0; x < aw; x++) {
    let ink = 0;
    let dark = 0;
    for (let y = prelimYStart; y < prelimYEnd; y++) {
      if (isInkPixel(x, y)) {
        ink++;
        if (isDarkBorderPixel(x, y)) dark++;
      }
    }
    prelimColInk[x] = ink / prelimSpanY;
    prelimColDark[x] = dark / prelimSpanY;
  }

  let docLeftX = Math.round(aw * 0.04);
  for (let x = Math.round(aw * 0.005); x <= Math.round(aw * 0.26); x++) {
    if (prelimColDark[x] >= 0.13 || prelimColInk[x] >= 0.09) {
      docLeftX = x;
      break;
    }
  }

  let docRightX = Math.round(aw * 0.955);
  for (let x = Math.round(aw * 0.995); x >= Math.round(aw * 0.64); x--) {
    if (prelimColDark[x] >= 0.13 || prelimColInk[x] >= 0.09) {
      docRightX = x;
      break;
    }
  }

  if (docRightX - docLeftX < aw * 0.4) {
    docLeftX = Math.round(aw * 0.045);
    docRightX = Math.round(aw * 0.955);
  }

  const docWidth = docRightX - docLeftX;
  const estHalfCardW = docWidth / 2;

  // Step 2: Scan horizontal dark border & ink ratios across [docLeftX .. docRightX]
  const rowDarkRatio = new Float32Array(ah);
  const rowInkRatio = new Float32Array(ah);
  for (let y = 0; y < ah; y++) {
    let dark = 0;
    let ink = 0;
    for (let x = docLeftX; x <= docRightX; x++) {
      if (isInkPixel(x, y)) {
        ink++;
        if (isDarkBorderPixel(x, y)) dark++;
      }
    }
    rowDarkRatio[y] = dark / Math.max(1, docWidth);
    rowInkRatio[y] = ink / Math.max(1, docWidth);
  }

  // Group adjacent horizontal border / dashed scissor lines (threshold >= 0.19 catches dashed cut lines too!)
  const hLines: number[] = [];
  let y = 0;
  while (y < ah) {
    if (rowDarkRatio[y] >= 0.19) {
      let end = y;
      let bestY = y;
      let bestScore = rowDarkRatio[y];
      while (end + 1 < ah && rowDarkRatio[end + 1] >= 0.15) {
        end++;
        if (rowDarkRatio[end] > bestScore) {
          bestScore = rowDarkRatio[end];
          bestY = end;
        }
      }
      hLines.push(bestY);
      y = end + 1;
    } else {
      y++;
    }
  }

  let cardTopY = -1;
  let cardBottomY = -1;
  let confidence: "border" | "ink" | "fallback" = "fallback";

  if (isPortraitA4 && hLines.length >= 2) {
    const candidateLines = hLines.filter((ly) => ly >= ah * 0.48 && ly <= ah * 0.99);

    let bestPair: { top: number; bottom: number; score: number } | null = null;
    for (let i = 0; i < candidateLines.length; i++) {
      for (let j = i + 1; j < candidateLines.length; j++) {
        const tY = candidateLines[i];
        const bY = candidateLines[j];
        const spanPx = bY - tY;
        if (spanPx < ah * 0.13 || spanPx > ah * 0.29) continue;

        const aspect = estHalfCardW / spanPx;
        if (aspect < 1.24 || aspect > 1.94) continue;

        let interiorInkSum = 0;
        const step = Math.max(1, Math.floor(spanPx / 18));
        let samples = 0;
        for (let ry = tY + step; ry < bY - step; ry += step) {
          interiorInkSum += rowInkRatio[ry];
          samples++;
        }
        const avgInteriorInk = samples > 0 ? interiorInkSum / samples : 0;
        if (avgInteriorInk < 0.04) continue;

        const aspectScore = Math.max(0, 1 - Math.abs(aspect - CR80_ASPECT_RATIO) / 0.38);
        const positionScore = (bY / ah) * 0.9 + (tY >= ah * 0.52 ? 0.5 : 0);
        const borderScore = Math.min(1.5, rowDarkRatio[tY] + rowDarkRatio[bY]);
        const contentScore = Math.min(0.6, avgInteriorInk * 2.5);
        const totalScore = aspectScore * 4.2 + positionScore * 1.5 + borderScore * 1.4 + contentScore;

        if (!bestPair || totalScore > bestPair.score) {
          bestPair = { top: tY, bottom: bY, score: totalScore };
        }
      }
    }

    if (bestPair) {
      cardTopY = bestPair.top;
      cardBottomY = bestPair.bottom;
      confidence = "border";
    }
  } else if (!isPortraitA4) {
    // Landscape dual-card scan: find tight vertical ink bounds
    let minInkY = -1;
    let maxInkY = -1;
    for (let ry = 0; ry < ah; ry++) {
      if (rowInkRatio[ry] > 0.025) {
        if (minInkY === -1) minInkY = ry;
        maxInkY = ry;
      }
    }
    if (minInkY !== -1 && maxInkY - minInkY > ah * 0.32) {
      cardTopY = minInkY;
      cardBottomY = maxInkY;
      confidence = "ink";
    }
  }

  // Smart CR80 ink fallback if dashed border lines weren't strong enough
  if (cardTopY === -1 || cardBottomY === -1) {
    let maxInkY = -1;
    for (let ry = ah - 1; ry >= Math.round(ah * 0.48); ry--) {
      if (rowInkRatio[ry] > 0.03) {
        maxInkY = ry;
        break;
      }
    }
    if (maxInkY !== -1) {
      const idealH = Math.round(estHalfCardW / CR80_ASPECT_RATIO);
      cardBottomY = maxInkY;
      cardTopY = Math.max(0, maxInkY - idealH);
      confidence = "ink";
    } else {
      return fallback;
    }
  }

  // Step 3: Re-scan vertical columns strictly inside [cardTopY .. cardBottomY] for surgical Left / Center / Right edges
  const ySpan = Math.max(1, cardBottomY - cardTopY);
  const colDarkRatio = new Float32Array(aw);
  const colInkRatio = new Float32Array(aw);
  for (let x = 0; x < aw; x++) {
    let dark = 0;
    let ink = 0;
    for (let ry = cardTopY; ry <= cardBottomY; ry++) {
      if (isInkPixel(x, ry)) {
        ink++;
        if (isDarkBorderPixel(x, ry)) dark++;
      }
    }
    colDarkRatio[x] = dark / ySpan;
    colInkRatio[x] = ink / ySpan;
  }

  let leftX = docLeftX;
  for (let x = Math.round(aw * 0.005); x <= Math.round(aw * 0.26); x++) {
    if (colDarkRatio[x] >= 0.28 || colInkRatio[x] >= 0.14) {
      leftX = x;
      break;
    }
  }

  let rightX = docRightX;
  for (let x = Math.round(aw * 0.995); x >= Math.round(aw * 0.64); x--) {
    if (colDarkRatio[x] >= 0.28 || colInkRatio[x] >= 0.14) {
      rightX = x;
      break;
    }
  }

  // Search for central fold divider around the midpoint of [leftX .. rightX] (±6.5%)
  const midX = Math.round((leftX + rightX) / 2);
  const searchRad = Math.max(8, Math.round((rightX - leftX) * 0.065));
  let centerX = midX;
  let bestCenterDark = 0;
  for (
    let x = Math.max(leftX + 10, midX - searchRad);
    x <= Math.min(rightX - 10, midX + searchRad);
    x++
  ) {
    if (colDarkRatio[x] > bestCenterDark) {
      bestCenterDark = colDarkRatio[x];
      centerX = x;
    }
  }

  // Tiny inward trim so heavy outer black/dashed cut lines don't clutter the finished PVC card edges
  const insetX = Math.max(1, Math.round(aw * 0.003));
  const insetY = Math.max(1, Math.round(ah * 0.0025));
  const cleanTopY = Math.min(ah - 10, cardTopY + insetY);
  const cleanBottomY = Math.max(cleanTopY + 10, cardBottomY - insetY);

  const fLeft = Math.max(0, leftX + insetX);
  const fRight = Math.max(fLeft + 20, centerX - insetX * 2);
  const bLeft = Math.min(aw - 20, centerX + insetX * 2);
  const bRight = Math.max(bLeft + 20, rightX - insetX);

  const yPct = roundTenth((cleanTopY / ah) * 100);
  const hPct = roundTenth(((cleanBottomY - cleanTopY) / ah) * 100);

  return {
    front: clampNormalizedCropBox({
      x: (fLeft / aw) * 100,
      y: yPct,
      w: ((fRight - fLeft) / aw) * 100,
      h: hPct,
    }),
    back: clampNormalizedCropBox({
      x: (bLeft / aw) * 100,
      y: yPct,
      w: ((bRight - bLeft) / aw) * 100,
      h: hPct,
    }),
    confidence,
  };
}

/**
 * Canvas wrapper around `detectAadhaarCardBoundsFromPixels`.
 */
export function autoDetectAadhaarCardBounds(srcCanvas: HTMLCanvasElement): DetectedAadhaarBounds {
  const fallback: DetectedAadhaarBounds = {
    front: { ...DEFAULT_UIDAI_STANDARD_FRONT },
    back: { ...DEFAULT_UIDAI_STANDARD_BACK },
    confidence: "fallback",
  };

  try {
    const w = srcCanvas.width;
    const h = srcCanvas.height;
    if (w < 100 || h < 100) return fallback;

    const scale = Math.min(1, 700 / w);
    const aw = Math.max(100, Math.round(w * scale));
    const ah = Math.max(100, Math.round(h * scale));
    const probe = document.createElement("canvas");
    probe.width = aw;
    probe.height = ah;
    const pCtx = probe.getContext("2d", { willReadFrequently: true });
    if (!pCtx) return fallback;
    pCtx.drawImage(srcCanvas, 0, 0, aw, ah);
    const data = pCtx.getImageData(0, 0, aw, ah).data;
    return detectAadhaarCardBoundsFromPixels(data, aw, ah);
  } catch {
    return fallback;
  }
}

/**
 * Crops a normalized box from a rendered PDF/image canvas into an exact CR80 output canvas
 * (defaults to 1011×638 @ 300 DPI).
 */
export function cropNormalizedBoxToCardCanvas(
  srcCanvas: HTMLCanvasElement,
  box: NormalizedCardCropBox,
  outW = 1011,
  outH = 638
): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext("2d");
  if (!ctx) return out;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const sx = Math.max(0, Math.round((box.x / 100) * srcCanvas.width));
  const sy = Math.max(0, Math.round((box.y / 100) * srcCanvas.height));
  const sw = Math.max(10, Math.min(srcCanvas.width - sx, Math.round((box.w / 100) * srcCanvas.width)));
  const sh = Math.max(10, Math.min(srcCanvas.height - sy, Math.round((box.h / 100) * srcCanvas.height)));

  ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
  return out;
}

export interface PrecisionCutMarksMetrics {
  lineWidthPx: number;
  sideOffsetPx: number;
  cornerArmPx: number;
  midTickPx: number;
}

/**
 * Pure geometry calculator for high-visibility exterior card cutting marks.
 * Guarantees AT LEAST 2px stroke thickness and AT LEAST 2px exterior clearance from
 * the card perimeter so scissors/cutters never damage the card border, QR code, or text.
 */
export function computePrecisionCutMarksMetrics(pxPerMm: number): PrecisionCutMarksMetrics {
  const safePxPerMm = Math.max(1, pxPerMm);
  return {
    lineWidthPx: Math.max(2, Math.round(0.28 * safePxPerMm)),
    sideOffsetPx: Math.max(2, Math.round(1.0 * safePxPerMm)),
    cornerArmPx: Math.max(8, Math.round(4.0 * safePxPerMm)),
    midTickPx: Math.max(5, Math.round(2.4 * safePxPerMm)),
  };
}

/**
 * Draws crisp, minimum-2px dark exterior cutting marks around a card rectangle:
 *  - 4 outer L-corner registration marks offset >= 2px outside the card edges
 *  - 4 mid-side blade-alignment ticks (top, bottom, left, right) outside the card edges
 *  - Optional subtle exterior cut-safe guide ticks so guillotine/scissor trimming is fast & exact
 */
export function drawPrecisionCardCutMarks(
  ctx: CanvasRenderingContext2D,
  xPx: number,
  yPx: number,
  wPx: number,
  hPx: number,
  pxPerMm: number,
  options?: {
    color?: string;
    includeMidSideTicks?: boolean;
    includeOuterSafeGuide?: boolean;
  }
): PrecisionCutMarksMetrics {
  const m = computePrecisionCutMarksMetrics(pxPerMm);
  const color = options?.color || "#0f172a";
  const includeMidSideTicks = options?.includeMidSideTicks !== false;
  const includeOuterSafeGuide = options?.includeOuterSafeGuide === true;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = m.lineWidthPx;
  ctx.lineCap = "square";
  ctx.setLineDash([]);

  // 1. Four exterior L-corner cut marks (aligned to the exact card cut line, offset cleanly OUTSIDE by sideOffsetPx >= 2px)
  const corners = [
    { x: xPx, y: yPx, dx: -1, dy: -1 },
    { x: xPx + wPx, y: yPx, dx: 1, dy: -1 },
    { x: xPx, y: yPx + hPx, dx: -1, dy: 1 },
    { x: xPx + wPx, y: yPx + hPx, dx: 1, dy: 1 },
  ];

  ctx.beginPath();
  for (const c of corners) {
    // Horizontal extension along top/bottom cut line (outside left/right edge by >= 2px)
    ctx.moveTo(c.x + c.dx * m.sideOffsetPx, c.y);
    ctx.lineTo(c.x + c.dx * (m.sideOffsetPx + m.cornerArmPx), c.y);
    // Vertical extension along left/right cut line (outside top/bottom edge by >= 2px)
    ctx.moveTo(c.x, c.y + c.dy * m.sideOffsetPx);
    ctx.lineTo(c.x, c.y + c.dy * (m.sideOffsetPx + m.cornerArmPx));
  }

  // 2. Four mid-side alignment ticks outside each side (helps keep long cuts straight!)
  if (includeMidSideTicks) {
    const midX = xPx + wPx / 2;
    const midY = yPx + hPx / 2;
    // Top center tick
    ctx.moveTo(midX, yPx - m.sideOffsetPx);
    ctx.lineTo(midX, yPx - m.sideOffsetPx - m.midTickPx);
    // Bottom center tick
    ctx.moveTo(midX, yPx + hPx + m.sideOffsetPx);
    ctx.lineTo(midX, yPx + hPx + m.sideOffsetPx + m.midTickPx);
    // Left center tick
    ctx.moveTo(xPx - m.sideOffsetPx, midY);
    ctx.lineTo(xPx - m.sideOffsetPx - m.midTickPx, midY);
    // Right center tick
    ctx.moveTo(xPx + wPx + m.sideOffsetPx, midY);
    ctx.lineTo(xPx + wPx + m.sideOffsetPx + m.midTickPx, midY);
  }
  ctx.stroke();

  // 3. Optional crisp dashed outer cut box offset >= 2px outside card perimeter
  if (includeOuterSafeGuide) {
    const pad = m.sideOffsetPx;
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = Math.max(2, Math.round(m.lineWidthPx * 0.75));
    ctx.setLineDash([Math.max(5, Math.round(1.6 * pxPerMm)), Math.max(4, Math.round(1.2 * pxPerMm))]);
    ctx.strokeRect(xPx - pad, yPx - pad, wPx + pad * 2, hPx + pad * 2);
  }

  ctx.restore();
  return m;
}

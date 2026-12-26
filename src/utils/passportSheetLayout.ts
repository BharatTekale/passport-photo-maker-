/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, shared geometry engine for Passport print sheets.
 *
 * All render paths (live preview canvas, print-ready PDF, PNG export, browser
 * print pages and native Windows print pages) consume THIS module through the
 * single `drawSheetOnCanvas` renderer in PrintLayoutPreview. Keeping the
 * geometry here prevents output-specific scaling/positioning drift.
 *
 * Geometry vocabulary (all values in millimetres):
 *  - imageSize      : visible photo rectangle drawn on the sheet.
 *  - safeCutMargin  : clear gutter between the image edge and the cut line on
 *                     every side. Cutting on the line can never touch the
 *                     printed image border.
 *  - cutSize        : printable piece enclosed by cut lines = imageSize + 2 x
 *                     safeCutMargin.
 *  - cutLinePosition: cut lines are rendered on the outer edge of the safe
 *                     gutter (`cut-area-edge`), i.e. exactly safeCutMargin from
 *                     the image edge.
 *  - gap            : legacy image-to-image gap requested by the user. The
 *                     actual gap between adjacent cut pieces is derived as
 *                     `max(0, gap - 2 x safeCutMargin)` so enlarging the safe
 *                     gutter never causes cut cells to overlap while the
 *                     visible image pitch stays unchanged.
 *  - pageMargin     : paper edge to outer cut-line boundary.
 */
export interface SizeMm {
  widthMm: number;
  heightMm: number;
}

export type A6PhotoLayoutMode = "standard8" | "compact10";
export type SheetVerticalAlign = "center" | "top";
export type CutLinePosition = "cut-area-edge";

export interface SheetLayoutInput {
  paperWidthMm: number;
  paperHeightMm: number;
  sheetId: string;
  /** Nominal/visible passport photo size requested by the user. */
  imageWidthMm: number;
  imageHeightMm: number;
  /** Per-side gutter between image edge and cut line. */
  safeCutMarginMm: number;
  /** Legacy image-to-image gap requested by the user. */
  gapMm: number;
  /** Optional override; defaults are sheet-specific. */
  pageMarginMm?: number;
  requestedCount: number;
  verticalAlign?: SheetVerticalAlign;
  a6Mode?: A6PhotoLayoutMode;
}

export interface SheetCellGeometry {
  index: number;
  row: number;
  col: number;
  /** Visible image placement on paper. */
  imageX: number;
  imageY: number;
  imageW: number;
  imageH: number;
  /** Cutting piece placement on paper (cut lines sit on this rectangle). */
  cutX: number;
  cutY: number;
  cutW: number;
  cutH: number;
  /** Exact distance from image edge to cut line on each side. */
  cutLineOffsetFromImageEdgeMm: number;
}

export interface SheetLayoutResult {
  paperWidthMm: number;
  paperHeightMm: number;
  sheetId: string;
  a6Mode: A6PhotoLayoutMode;
  requestedImageSize: SizeMm;
  imageSize: SizeMm;
  cutSize: SizeMm;
  safeCutMarginMm: number;
  /** Requested visible image-to-image gap. */
  gapMm: number;
  /** Actual blank space between adjacent cut pieces. */
  cutGapMm: number;
  pageMarginMm: number;
  cutLinePosition: CutLinePosition;
  cutLineOffsetFromImageEdgeMm: number;
  cols: number;
  rows: number;
  maxCols: number;
  maxRows: number;
  maxAllowedPhotos: number;
  renderedCount: number;
  gridWidthMm: number;
  gridHeightMm: number;
  offsetXMm: number;
  offsetYMm: number;
  cells: SheetCellGeometry[];
  imageScaled: boolean;
  fits: boolean;
  issues: string[];
}

export interface SafeCutMarginLimits {
  minMm: number;
  maxMm: number;
  stepMm: number;
  defaultMm: number;
  /** False when the active paper/photo/grid cannot fit even at the minimum margin. */
  supported: boolean;
  /** Human-readable reason when supported is false. */
  reason: string | null;
}

export interface A6CompactSupportResult {
  supported: boolean;
  reason: string | null;
  minImageDimensionMm: number;
}

export const MIN_SAFE_CUT_MARGIN_MM = 0.25;
/**
 * UX ceiling only. Physical limits are always computed from the actual paper,
 * visible image, grid and mode; e.g. A6 Standard 35×45 mm tops out at 0.5 mm.
 */
export const MAX_SAFE_CUT_MARGIN_MM = 5;
export const DEFAULT_SAFE_CUT_MARGIN_MM = 0.5;
export const DEFAULT_GAP_MM = 2;
/** Backwards-compatible export name used by print defaults. */
export const DEFAULT_CUT_GAP_MM = DEFAULT_GAP_MM;
export const MIN_COMPACT_IMAGE_WIDTH_MM = 10;
export const MIN_COMPACT_IMAGE_DIMENSION_MM = MIN_COMPACT_IMAGE_WIDTH_MM;
export const A6_COMPACT_MAX_COLS = 5;
export const A6_COMPACT_MAX_ROWS = 2;
export const CUT_LINE_POSITION: CutLinePosition = "cut-area-edge";
/**
 * When adjacent cut cells have at least this much clear space between them,
 * each photo draws its own dotted outer cut line (2 lines across the gap).
 * Tighter / regular gaps merge into 1 single centered dotted cut line.
 */
export const DOUBLE_CUT_LINE_MIN_GAP_MM = 2.5;

const EPS = 0.01;

function finitePositive(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function finiteNonNegative(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function getDefaultPageMarginMm(sheetId: string): number {
  // Measured to the outer cut-line boundary. With the default 0.5 mm safe-cut
  // margin this preserves legacy distances from the paper edge to the image:
  // A6 = 1 mm, 4×6 = 1.5 mm, A4/custom = 6 mm.
  if (sheetId === "a6") return 0.5;
  if (sheetId === "4x6") return 1;
  return 5.5;
}

/** Fixed capacity of the two A6 layout modes (8-up 4×2 vs compact 10-up 5×2). */
export function getA6ModeCapacity(mode: A6PhotoLayoutMode): number {
  return mode === "compact10" ? 10 : 8;
}

/**
 * Default photo copies for a fresh upload / new sheet. Keeps legacy A6 8-up
 * defaults and exposes 10-up compact capacity through the same helper.
 */
export function getDefaultSheetCopies(
  sheetId: string,
  a6Mode: A6PhotoLayoutMode = "standard8"
): number {
  if (sheetId === "a4") return 36;
  if (sheetId === "custom") return 12;
  if (sheetId === "a6") return getA6ModeCapacity(a6Mode);
  return 8;
}

/**
 * Distribute capacity evenly across photos (4+4 / 5+5 / 4+3+3 ...).
 * Pure helper shared by the sheet UI and tests.
 */
export function applyEvenSplit<T extends { copies: number }>(
  photos: T[],
  capacity: number
): T[] {
  if (photos.length === 0) return photos;
  const slots = Math.max(1, Math.floor(capacity) || photos.length);
  const base = Math.max(1, Math.floor(slots / photos.length));
  const remainder = Math.max(0, slots - base * photos.length);
  return photos.map((photo, idx) => ({
    ...photo,
    copies: base + (idx < remainder ? 1 : 0),
  }));
}

/**
 * Rebalance a sheet's copies when A6 8-up <-> 10-up changes capacity.
 * A full sheet is refilled to the new capacity; a manually sparse sheet keeps
 * its counts unless it exceeds the new maximum.
 */
export function adaptCopiesToCapacity<T extends { copies: number }>(
  photos: T[],
  previousCapacity: number,
  nextCapacity: number
): T[] {
  if (photos.length === 0) return photos;
  const safeNext = Math.max(1, Math.floor(nextCapacity));
  const total = photos.reduce(
    (sum, photo) => sum + Math.max(0, Math.floor(Number(photo.copies) || 0)),
    0
  );
  const shouldRefill =
    total === previousCapacity || total > safeNext;
  if (shouldRefill) return applyEvenSplit(photos, safeNext);
  return photos;
}

export function getSheetPageCount(totalPhotos: number, capacity: number): number {
  const safeTotal = Math.max(0, Math.floor(totalPhotos));
  const safeCapacity = Math.max(1, Math.floor(capacity) || 1);
  return Math.max(1, Math.ceil(safeTotal / safeCapacity));
}

function getGridDimensionsForRequested(
  maxCols: number,
  maxRows: number,
  requestedCount: number,
  verticalAlign: SheetVerticalAlign,
  cellW: number,
  cellH: number,
  availableW: number,
  availableH: number
): { cols: number; rows: number } {
  let cols = maxCols;
  let rows = maxRows;
  const safeRequested = Math.max(1, Math.floor(requestedCount) || 1);
  const maxCapacity = maxCols * maxRows;

  if (safeRequested < maxCapacity) {
    if (verticalAlign === "top") {
      cols = Math.min(maxCols, safeRequested);
      rows = Math.min(maxRows, Math.ceil(safeRequested / cols));
    } else {
      let bestCols = maxCols;
      let bestRows = maxRows;
      let minUnused = Infinity;
      let bestAspectDiff = Infinity;
      const sheetRatio = availableW / Math.max(0.001, availableH);
      for (let c = 1; c <= maxCols; c++) {
        for (let r = 1; r <= maxRows; r++) {
          const capacity = c * r;
          if (capacity < safeRequested) continue;
          const unused = capacity - safeRequested;
          const gridRatio = (c * cellW) / Math.max(0.001, r * cellH);
          const aspectDiff = Math.abs(gridRatio - sheetRatio);
          if (
            unused < minUnused ||
            (unused === minUnused && aspectDiff < bestAspectDiff)
          ) {
            minUnused = unused;
            bestCols = c;
            bestRows = r;
            bestAspectDiff = aspectDiff;
          }
        }
      }
      cols = bestCols;
      rows = bestRows;
    }
  }
  return { cols, rows };
}

function buildCells(
  cols: number,
  rows: number,
  offsetX: number,
  offsetY: number,
  imageW: number,
  imageH: number,
  safeCutMarginMm: number,
  cutGapMm: number
): SheetCellGeometry[] {
  const cells: SheetCellGeometry[] = [];
  const cutW = imageW + 2 * safeCutMarginMm;
  const cutH = imageH + 2 * safeCutMarginMm;
  const pitchX = cutW + cutGapMm;
  const pitchY = cutH + cutGapMm;
  let index = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cutX = offsetX + c * pitchX;
      const cutY = offsetY + r * pitchY;
      cells.push({
        index: index++,
        row: r,
        col: c,
        imageX: cutX + safeCutMarginMm,
        imageY: cutY + safeCutMarginMm,
        imageW,
        imageH,
        cutX,
        cutY,
        cutW,
        cutH,
        cutLineOffsetFromImageEdgeMm: safeCutMarginMm,
      });
    }
  }
  return cells;
}

export function computeSheetLayout(input: SheetLayoutInput): SheetLayoutResult {
  const paperWidthMm = finitePositive(input.paperWidthMm, 148);
  const paperHeightMm = finitePositive(input.paperHeightMm, 105);
  const sheetId = input.sheetId || "a6";
  const nominalW = finitePositive(input.imageWidthMm, 35);
  const nominalH = finitePositive(input.imageHeightMm, 45);
  const safeCutMarginMm = Math.max(
    0,
    finiteNonNegative(input.safeCutMarginMm, DEFAULT_SAFE_CUT_MARGIN_MM)
  );
  const gapMm = Math.max(0, finiteNonNegative(input.gapMm, DEFAULT_GAP_MM));
  const pageMarginMm = Math.max(
    0,
    finiteNonNegative(input.pageMarginMm, getDefaultPageMarginMm(sheetId))
  );
  const a6Mode: A6PhotoLayoutMode = input.a6Mode ?? "standard8";
  const verticalAlign: SheetVerticalAlign = input.verticalAlign ?? "center";
  const isCompact10 = sheetId === "a6" && a6Mode === "compact10";
  const expectedStandard8 =
    sheetId === "a6" &&
    a6Mode === "standard8" &&
    paperWidthMm >= paperHeightMm &&
    Math.abs(nominalW - 35) <= 0.01 &&
    Math.abs(nominalH - 45) <= 0.01;

  // Actual cut-to-cut gap: legacy `gapMm` is image-to-image spacing. Enlarging
  // the safe gutter eats into that gap first, then pushes cut cells apart so
  // cut areas never overlap.
  const cutGapMm = Math.max(0, gapMm - 2 * safeCutMarginMm);

  const issues: string[] = [];
  let imageW = nominalW;
  let imageH = nominalH;
  let maxCols = 1;
  let maxRows = 1;
  let cols = 1;
  let rows = 1;

  if (isCompact10) {
    // Compact 10-up always recalculates the image size from the printable
    // area (never hardcoded): 5 x 2 grid preserving the requested aspect ratio.
    maxCols = A6_COMPACT_MAX_COLS;
    maxRows = A6_COMPACT_MAX_ROWS;
    const availW =
      paperWidthMm - 2 * pageMarginMm - (maxCols - 1) * cutGapMm;
    const availH =
      paperHeightMm - 2 * pageMarginMm - (maxRows - 1) * cutGapMm;
    const maxCutW = availW / maxCols;
    const maxCutH = availH / maxRows;
    const maxImageW = maxCutW - 2 * safeCutMarginMm;
    const maxImageH = maxCutH - 2 * safeCutMarginMm;
    const aspect = nominalW / nominalH;
    const fitW = Math.min(maxImageW, maxImageH * aspect);

    if (fitW <= 0.05) {
      issues.push(
        "Safe-cut margin is too large to fit 10 compact photos on this sheet."
      );
      imageW = 0.05;
      imageH = Math.max(0.05, imageW / aspect);
    } else {
      imageW = fitW;
      imageH = imageW / aspect;
    }
    const minImageDimension = Math.min(imageW, imageH);
    if (minImageDimension < MIN_COMPACT_IMAGE_DIMENSION_MM - 0.001) {
      issues.push(
        `Compact 10-up image ${formatMm(imageW, 1)} × ${formatMm(imageH, 1)} mm falls below the ${MIN_COMPACT_IMAGE_DIMENSION_MM} mm minimum on one side; choose 8 Photos or a less extreme manual photo size.`
      );
    }

    // Compact 10-up is always a 5 × 2 grid; capacity never depends on how
    // many copies are currently requested, so pagination stays stable.
    cols = maxCols;
    rows = maxRows;
  } else {
    // Standard / other sheets preserve the requested visible image size.
    const cutW = imageW + 2 * safeCutMarginMm;
    const cutH = imageH + 2 * safeCutMarginMm;
    const availableW = paperWidthMm - 2 * pageMarginMm;
    const availableH = paperHeightMm - 2 * pageMarginMm;
    maxCols = Math.max(
      1,
      Math.floor((availableW + cutGapMm + EPS) / (cutW + cutGapMm))
    );
    maxRows = Math.max(
      1,
      Math.floor((availableH + cutGapMm + EPS) / (cutH + cutGapMm))
    );

    if (expectedStandard8 && (maxCols < 4 || maxRows < 2)) {
      issues.push(
        "A6 Standard 8-up keeps the 35 × 45 mm image. Reduce the Safe Cut Margin to fit 4 × 2 cut cells."
      );
    }

    const chosen = getGridDimensionsForRequested(
      maxCols,
      maxRows,
      input.requestedCount,
      verticalAlign,
      cutW,
      cutH,
      Math.max(0, availableW),
      Math.max(0, availableH)
    );
    cols = chosen.cols;
    rows = chosen.rows;
  }

  const cutW = imageW + 2 * safeCutMarginMm;
  const cutH = imageH + 2 * safeCutMarginMm;
  const gridWidthMm = cols * cutW + Math.max(0, cols - 1) * cutGapMm;
  const gridHeightMm = rows * cutH + Math.max(0, rows - 1) * cutGapMm;
  const offsetXMm = (paperWidthMm - gridWidthMm) / 2;
  const offsetYMm =
    verticalAlign === "top"
      ? pageMarginMm
      : (paperHeightMm - gridHeightMm) / 2;

  const cells = buildCells(
    cols,
    rows,
    offsetXMm,
    offsetYMm,
    imageW,
    imageH,
    safeCutMarginMm,
    cutGapMm
  );

  const requestedRaw = Number(input.requestedCount);
  const requestedCount = Number.isFinite(requestedRaw)
    ? Math.max(0, Math.floor(requestedRaw))
    : 0;
  const renderedCount = Math.min(requestedCount, cols * rows);

  if (
    gridWidthMm > paperWidthMm - 2 * pageMarginMm + 0.05 ||
    gridHeightMm > paperHeightMm - 2 * pageMarginMm + 0.05 ||
    offsetXMm < pageMarginMm - 0.05 ||
    offsetYMm < pageMarginMm - 0.05 ||
    offsetXMm + gridWidthMm > paperWidthMm - pageMarginMm + 0.05 ||
    offsetYMm + gridHeightMm > paperHeightMm - pageMarginMm + 0.05
  ) {
    issues.push(
      "Complete cut areas do not fit inside the printable paper area."
    );
  }
  if (gapMm < 0) {
    issues.push("Cut gap cannot be negative.");
  }
  if (expectedStandard8 && maxCols * maxRows !== 8) {
    if (!issues.some((issue) => issue.includes("35 × 45 mm"))) {
      issues.push("A6 Standard 8-up requires 4 × 2 = 8 cut cells.");
    }
  }

  const imageScaled =
    Math.abs(imageW - nominalW) > 0.005 ||
    Math.abs(imageH - nominalH) > 0.005;

  return {
    paperWidthMm,
    paperHeightMm,
    sheetId,
    a6Mode,
    requestedImageSize: { widthMm: nominalW, heightMm: nominalH },
    imageSize: { widthMm: imageW, heightMm: imageH },
    cutSize: { widthMm: cutW, heightMm: cutH },
    safeCutMarginMm,
    gapMm,
    cutGapMm,
    pageMarginMm,
    cutLinePosition: CUT_LINE_POSITION,
    cutLineOffsetFromImageEdgeMm: safeCutMarginMm,
    cols,
    rows,
    maxCols,
    maxRows,
    maxAllowedPhotos: Math.max(1, maxCols * maxRows),
    renderedCount,
    gridWidthMm,
    gridHeightMm,
    offsetXMm,
    offsetYMm,
    cells,
    imageScaled,
    fits: issues.length === 0,
    issues,
  };
}

/**
 * Determine whether A6 Compact 10-up can support the active manual photo size.
 * Compact always uses a 5×2 grid and scales the image preserve-aspect, so an
 * extreme aspect ratio can push one side below the 10 mm minimum even at the
 * smallest safe-cut margin. Standard 8-up preserves the requested size instead.
 */
export function getA6CompactSupport(input: {
  paperWidthMm: number;
  paperHeightMm: number;
  sheetId: string;
  imageWidthMm: number;
  imageHeightMm: number;
  gapMm: number;
  pageMarginMm?: number;
}): A6CompactSupportResult {
  const minImageDimensionMm = MIN_COMPACT_IMAGE_DIMENSION_MM;
  if ((input.sheetId || "a6") !== "a6") {
    return { supported: true, reason: null, minImageDimensionMm };
  }
  const layout = computeSheetLayout({
    paperWidthMm: input.paperWidthMm,
    paperHeightMm: input.paperHeightMm,
    sheetId: "a6",
    imageWidthMm: input.imageWidthMm,
    imageHeightMm: input.imageHeightMm,
    safeCutMarginMm: MIN_SAFE_CUT_MARGIN_MM,
    gapMm: input.gapMm,
    pageMarginMm: input.pageMarginMm,
    requestedCount: getA6ModeCapacity("compact10"),
    a6Mode: "compact10",
  });
  const minSide = Math.min(layout.imageSize.widthMm, layout.imageSize.heightMm);
  const supported = layout.fits && minSide >= minImageDimensionMm - 0.001;
  if (supported) return { supported: true, reason: null, minImageDimensionMm };
  const detail =
    layout.issues.find((issue) => issue.includes("minimum")) ||
    layout.issues[0] ||
    `Compact 10-up scales images to ${formatMm(layout.imageSize.widthMm, 1)} × ${formatMm(layout.imageSize.heightMm, 1)} mm, below the ${minImageDimensionMm} mm minimum.`;
  return {
    supported: false,
    reason: `10 Photos unavailable for ${formatMm(input.imageWidthMm)} × ${formatMm(input.imageHeightMm)} mm: ${detail}`,
    minImageDimensionMm,
  };
}

/**
 * Compute the physically valid Safe Cut Margin range for the active paper,
 * visible image size, gap and A6 mode. The maximum is derived from the actual
 * layout geometry (binary search over 0.01 mm steps) while preserving the
 * sheet's baseline grid capacity and, for Compact 10-up, the 10 mm minimum
 * image dimension on both sides. No generic 5 mm value can leak through: A6
 * Standard 35×45 mm caps at 0.5 mm because 4×36 + 3×1 = 147 mm.
 */
export function getSafeCutMarginLimits(input: {
  paperWidthMm: number;
  paperHeightMm: number;
  sheetId: string;
  imageWidthMm: number;
  imageHeightMm: number;
  gapMm: number;
  pageMarginMm?: number;
  a6Mode?: A6PhotoLayoutMode;
  requestedCount?: number;
}): SafeCutMarginLimits {
  const paperW = finitePositive(input.paperWidthMm, 148);
  const paperH = finitePositive(input.paperHeightMm, 105);
  const sheetId = input.sheetId || "a6";
  const imageW = finitePositive(input.imageWidthMm, 35);
  const imageH = finitePositive(input.imageHeightMm, 45);
  const gap = Math.max(0, finiteNonNegative(input.gapMm, DEFAULT_GAP_MM));
  const pageMargin = Math.max(
    0,
    finiteNonNegative(input.pageMarginMm, getDefaultPageMarginMm(sheetId))
  );
  const mode: A6PhotoLayoutMode = input.a6Mode ?? "standard8";
  const isCompact10 = sheetId === "a6" && mode === "compact10";
  const requestedCount =
    input.requestedCount ??
    (isCompact10 ? getA6ModeCapacity("compact10") : 9999);

  const buildAt = (safe: number, requested: number) =>
    computeSheetLayout({
      paperWidthMm: paperW,
      paperHeightMm: paperH,
      sheetId,
      imageWidthMm: imageW,
      imageHeightMm: imageH,
      safeCutMarginMm: safe,
      gapMm: gap,
      pageMarginMm: pageMargin,
      requestedCount: requested,
      a6Mode: mode,
    });

  const baseline = buildAt(MIN_SAFE_CUT_MARGIN_MM, requestedCount);
  const minCapacity = Math.max(1, baseline.maxAllowedPhotos);
  const probeRequested = Math.max(requestedCount, minCapacity);

  const isValid = (candidate: number): boolean => {
    const layout = buildAt(candidate, probeRequested);
    if (!layout.fits) return false;
    if (layout.maxAllowedPhotos < minCapacity) return false;
    if (isCompact10) {
      if (
        layout.imageSize.widthMm < MIN_COMPACT_IMAGE_DIMENSION_MM - 0.001 ||
        layout.imageSize.heightMm < MIN_COMPACT_IMAGE_DIMENSION_MM - 0.001
      ) {
        return false;
      }
    }
    return true;
  };

  if (!isValid(MIN_SAFE_CUT_MARGIN_MM)) {
    return {
      minMm: MIN_SAFE_CUT_MARGIN_MM,
      maxMm: MIN_SAFE_CUT_MARGIN_MM,
      stepMm: 0.05,
      defaultMm: MIN_SAFE_CUT_MARGIN_MM,
      supported: false,
      reason:
        baseline.issues[0] ||
        (isCompact10
          ? `Compact 10-up needs each visible image side to be at least ${MIN_COMPACT_IMAGE_DIMENSION_MM} mm.`
          : "This paper, image size and grid do not fit at the minimum Safe Cut Margin."),
    };
  }

  // No cut cell can be wider/taller than half the usable paper dimension.
  const geometryUpper = Math.min(
    Math.max(0, (paperW - 2 * pageMargin) / 2),
    Math.max(0, (paperH - 2 * pageMargin) / 2)
  );
  const upper = Math.min(MAX_SAFE_CUT_MARGIN_MM, geometryUpper);
  const maxStep = Math.max(
    0,
    Math.floor((upper - MIN_SAFE_CUT_MARGIN_MM) * 100 + 1e-6)
  );
  const round2 = (value: number) => Math.round(value * 100) / 100;

  let lo = 0;
  let hi = maxStep;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = round2(MIN_SAFE_CUT_MARGIN_MM + mid * 0.01);
    if (isValid(candidate)) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const maxValid =
    best >= 0 ? round2(MIN_SAFE_CUT_MARGIN_MM + best * 0.01) : MIN_SAFE_CUT_MARGIN_MM;

  return {
    minMm: MIN_SAFE_CUT_MARGIN_MM,
    maxMm: Math.max(MIN_SAFE_CUT_MARGIN_MM, maxValid),
    stepMm: 0.05,
    defaultMm: Math.min(
      DEFAULT_SAFE_CUT_MARGIN_MM,
      Math.max(MIN_SAFE_CUT_MARGIN_MM, maxValid)
    ),
    supported: true,
    reason: null,
  };
}

export interface CutLineSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Unique dotted cut-line segments for the rendered cells. When the cut-cell
 * gap is zero, adjacent cells share an exact boundary, so that edge is emitted
 * once instead of double-stroking the same shared cut line. When the cut-cell
 * gap is positive, each cell keeps its own outline (with the spare strip
 * between outlines documented by `getCutLineGuideText`). Coordinates are mm.
 */
export function getUniqueCutLineSegments(
  layout: Pick<SheetLayoutResult, "cells" | "renderedCount">
): CutLineSegment[] {
  const seen = new Set<string>();
  const segments: CutLineSegment[] = [];
  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const forward = x1 < x2 || (x1 === x2 && y1 <= y2);
    const nx1 = forward ? x1 : x2;
    const ny1 = forward ? y1 : y2;
    const nx2 = forward ? x2 : x1;
    const ny2 = forward ? y2 : y1;
    // Normalize the hash to 0.001 mm so shared edges dedupe even with float dust.
    const key = `${round3(nx1)},${round3(ny1)},${round3(nx2)},${round3(ny2)}`;
    if (seen.has(key)) return;
    seen.add(key);
    segments.push({ x1: nx1, y1: ny1, x2: nx2, y2: ny2 });
  };
  for (const cell of layout.cells.slice(0, layout.renderedCount)) {
    const left = cell.cutX;
    const top = cell.cutY;
    const right = cell.cutX + cell.cutW;
    const bottom = cell.cutY + cell.cutH;
    add(left, top, right, top);
    add(left, bottom, right, bottom);
    add(left, top, left, bottom);
    add(right, top, right, bottom);
  }
  return segments;
}

/**
 * Adaptive dotted cut-line grid for the rendered cells:
 *  - Regular / tight gap (< DOUBLE_CUT_LINE_MIN_GAP_MM): adjacent rows/columns
 *    share 1 single dotted line centered in the gap between them.
 *  - Extra wide gap (>= DOUBLE_CUT_LINE_MIN_GAP_MM): each photo keeps its own
 *    dotted outer cut line so both sides show a clear cut edge.
 * Outer sheet edges stay on each cell's cut-area boundary inside paper margins.
 */
export function getCenteredCutLineSegments(
  layout: Pick<SheetLayoutResult, "cells" | "renderedCount">
): CutLineSegment[] {
  const rendered = layout.cells.slice(0, layout.renderedCount);
  if (rendered.length === 0) return [];

  const rowBounds = new Map<number, { top: number; bottom: number }>();
  const colBounds = new Map<number, { left: number; right: number }>();
  for (const cell of rendered) {
    if (!rowBounds.has(cell.row)) {
      rowBounds.set(cell.row, { top: cell.cutY, bottom: cell.cutY + cell.cutH });
    }
    if (!colBounds.has(cell.col)) {
      colBounds.set(cell.col, { left: cell.cutX, right: cell.cutX + cell.cutW });
    }
  }

  const rows = Array.from(rowBounds.keys()).sort((a, b) => a - b);
  const cols = Array.from(colBounds.keys()).sort((a, b) => a - b);

  // Merge regular gaps to a single centered line; keep 2 separate lines when wide.
  const cellTop = new Map<number, number>();
  const cellBottom = new Map<number, number>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const curr = rowBounds.get(r)!;
    const prev = i > 0 ? rowBounds.get(rows[i - 1])! : null;
    const next = i < rows.length - 1 ? rowBounds.get(rows[i + 1])! : null;
    const mergeTop =
      prev !== null && curr.top - prev.bottom < DOUBLE_CUT_LINE_MIN_GAP_MM - 1e-6;
    const mergeBottom =
      next !== null && next.top - curr.bottom < DOUBLE_CUT_LINE_MIN_GAP_MM - 1e-6;
    cellTop.set(r, mergeTop ? (prev!.bottom + curr.top) / 2 : curr.top);
    cellBottom.set(r, mergeBottom ? (curr.bottom + next!.top) / 2 : curr.bottom);
  }

  const cellLeft = new Map<number, number>();
  const cellRight = new Map<number, number>();
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    const curr = colBounds.get(c)!;
    const prev = i > 0 ? colBounds.get(cols[i - 1])! : null;
    const next = i < cols.length - 1 ? colBounds.get(cols[i + 1])! : null;
    const mergeLeft =
      prev !== null && curr.left - prev.right < DOUBLE_CUT_LINE_MIN_GAP_MM - 1e-6;
    const mergeRight =
      next !== null && next.left - curr.right < DOUBLE_CUT_LINE_MIN_GAP_MM - 1e-6;
    cellLeft.set(c, mergeLeft ? (prev!.right + curr.left) / 2 : curr.left);
    cellRight.set(c, mergeRight ? (curr.right + next!.left) / 2 : curr.right);
  }

  const seen = new Set<string>();
  const segments: CutLineSegment[] = [];
  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const forward = x1 < x2 || (x1 === x2 && y1 <= y2);
    const nx1 = forward ? x1 : x2;
    const ny1 = forward ? y1 : y2;
    const nx2 = forward ? x2 : x1;
    const ny2 = forward ? y2 : y1;
    const key = `${round3(nx1)},${round3(ny1)},${round3(nx2)},${round3(ny2)}`;
    if (seen.has(key)) return;
    seen.add(key);
    segments.push({ x1: nx1, y1: ny1, x2: nx2, y2: ny2 });
  };

  for (const cell of rendered) {
    const left = cellLeft.get(cell.col)!;
    const right = cellRight.get(cell.col)!;
    const top = cellTop.get(cell.row)!;
    const bottom = cellBottom.get(cell.row)!;
    add(left, top, right, top);
    add(left, bottom, right, bottom);
    add(left, top, left, bottom);
    add(right, top, right, bottom);
  }
  return segments;
}

/**
 * Human-readable cutting instruction shown in the preview. Explains whether
 * adjacent pieces share a single cut line centered in the gap or on the exact
 * zero-gap boundary, and states the exact clearance from each visible image.
 */
export function getCutLineGuideText(
  layout: Pick<
    SheetLayoutResult,
    "cutGapMm" | "safeCutMarginMm" | "cutLineOffsetFromImageEdgeMm"
  >,
  style: "dotted" | "dashed" | "solid" = "dotted"
): string {
  const clearance = formatMm(layout.cutLineOffsetFromImageEdgeMm, 2);
  if (layout.cutGapMm >= DOUBLE_CUT_LINE_MIN_GAP_MM - 1e-6) {
    return `Cut along each photo's separate ${style} outer line (${clearance} mm outside the visible image). Adjacent cut lines leave a ${formatMm(
      layout.cutGapMm,
      2
    )} mm strip in between; the photo border is never cut.`;
  }
  if (layout.cutGapMm > 0.05) {
    const centerClearance = formatMm(
      layout.cutLineOffsetFromImageEdgeMm + layout.cutGapMm / 2,
      2
    );
    return `Cut along the single centered ${style} line between photos (${centerClearance} mm outside each adjacent image) and the outer ${style} border (${clearance} mm outside edge photos); the photo border is never cut.`;
  }
  return `Cut along the shared ${style} outer line around each photo, ${clearance} mm outside the visible image. Adjacent photos share one cut line; the photo border is never cut.`;
}

export interface SafeCutMarginValidation {
  value: number;
  error: string | null;
  clamped: boolean;
}

/**
 * Validate a raw Safe Cut Margin input against the dynamic limits and return a
 * user-facing error when it was excessive or below the physical minimum. The
 * returned value is always safe to apply (clamped to the valid range).
 */
export function validateSafeCutMarginInput(
  raw: number,
  limits: SafeCutMarginLimits,
  layoutLabel = "this layout"
): SafeCutMarginValidation {
  if (!limits.supported) {
    return {
      value: limits.defaultMm,
      error:
        limits.reason ||
        `This paper, image size and grid do not fit at the minimum Safe Cut Margin.`,
      clamped: false,
    };
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    return {
      value: limits.defaultMm,
      error: "Enter a valid Safe Cut Margin number in millimetres.",
      clamped: false,
    };
  }
  const value = clampSafeCutMargin(n, limits);
  if (n > limits.maxMm + 1e-9) {
    return {
      value,
      error: `${formatMm(n, 2)} mm exceeds the maximum Safe Cut Margin of ${formatMm(
        limits.maxMm,
        2
      )} mm for ${layoutLabel}; clamped to ${formatMm(value, 2)} mm.`,
      clamped: true,
    };
  }
  if (n < limits.minMm - 1e-9) {
    return {
      value,
      error: `${formatMm(n, 2)} mm is below the minimum Safe Cut Margin of ${formatMm(
        limits.minMm,
        2
      )} mm for ${layoutLabel}; clamped to ${formatMm(value, 2)} mm.`,
      clamped: true,
    };
  }
  return { value, error: null, clamped: false };
}

export function clampSafeCutMargin(
  value: number,
  limits: SafeCutMarginLimits
): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return limits.defaultMm;
  const clamped = Math.max(limits.minMm, Math.min(limits.maxMm, n));
  return Math.round(clamped * 100) / 100;
}

export function formatMm(value: number, digits = 2): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  const fixed = n.toFixed(digits);
  return fixed.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") || "0";
}

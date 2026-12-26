import { describe, expect, it } from "vitest";
import {
  A6_COMPACT_MAX_COLS,
  A6_COMPACT_MAX_ROWS,
  DEFAULT_SAFE_CUT_MARGIN_MM,
  adaptCopiesToCapacity,
  applyEvenSplit,
  clampSafeCutMargin,
  computeSheetLayout,
  formatMm,
  getA6CompactSupport,
  getA6ModeCapacity,
  getCenteredCutLineSegments,
  getCutLineGuideText,
  getDefaultSheetCopies,
  getSafeCutMarginLimits,
  getSheetPageCount,
  getUniqueCutLineSegments,
  validateSafeCutMarginInput,
  type SheetCellGeometry,
} from "../passportSheetLayout";

const A6 = { paperWidthMm: 148, paperHeightMm: 105 };

function assertCellsDoNotOverlap(cells: SheetCellGeometry[]) {
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      const a = cells[i];
      const b = cells[j];
      const overlapX = a.cutX < b.cutX + b.cutW - 1e-6 && a.cutX + a.cutW > b.cutX + 1e-6;
      const overlapY = a.cutY < b.cutY + b.cutH - 1e-6 && a.cutY + a.cutH > b.cutY + 1e-6;
      expect(overlapX && overlapY).toBe(false);
    }
  }
}

function assertCellsInsidePaper(
  cells: SheetCellGeometry[],
  paperW: number,
  paperH: number
) {
  for (const cell of cells) {
    expect(cell.cutX).toBeGreaterThanOrEqual(-1e-6);
    expect(cell.cutY).toBeGreaterThanOrEqual(-1e-6);
    expect(cell.cutX + cell.cutW).toBeLessThanOrEqual(paperW + 1e-6);
    expect(cell.cutY + cell.cutH).toBeLessThanOrEqual(paperH + 1e-6);
    expect(cell.imageX).toBeGreaterThanOrEqual(cell.cutX);
    expect(cell.imageY).toBeGreaterThanOrEqual(cell.cutY);
    expect(cell.imageX + cell.imageW).toBeLessThanOrEqual(cell.cutX + cell.cutW + 1e-6);
    expect(cell.imageY + cell.imageH).toBeLessThanOrEqual(cell.cutY + cell.cutH + 1e-6);
  }
}

describe("passportSheetLayout — A6 standard 8-up", () => {
  it("keeps the 35×45 mm image unchanged in a 4×2 grid", () => {
    const layout = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: DEFAULT_SAFE_CUT_MARGIN_MM,
      gapMm: 2,
      requestedCount: 8,
      a6Mode: "standard8",
    });

    expect(layout.fits).toBe(true);
    expect(layout.issues).toEqual([]);
    expect(layout.cols).toBe(4);
    expect(layout.rows).toBe(2);
    expect(layout.maxAllowedPhotos).toBe(8);
    expect(layout.renderedCount).toBe(8);
    expect(layout.imageSize).toEqual({ widthMm: 35, heightMm: 45 });
    expect(layout.requestedImageSize).toEqual({ widthMm: 35, heightMm: 45 });
    expect(layout.imageScaled).toBe(false);
    expect(layout.cutSize).toEqual({ widthMm: 36, heightMm: 46 });
    expect(layout.cutLinePosition).toBe("cut-area-edge");
    expect(layout.cutLineOffsetFromImageEdgeMm).toBe(0.5);
    expect(layout.cells).toHaveLength(8);
    expect(layout.gridWidthMm).toBeCloseTo(147, 5);
    expect(layout.gridHeightMm).toBeCloseTo(93, 5);
    assertCellsDoNotOverlap(layout.cells);
    assertCellsInsidePaper(layout.cells, 148, 105);
  });

  it("places cut lines outside the image border by exactly the safe-cut margin", () => {
    const layout = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 8,
    });
    for (const cell of layout.cells) {
      expect(cell.cutLineOffsetFromImageEdgeMm).toBeCloseTo(0.5, 6);
      expect(cell.imageX - cell.cutX).toBeCloseTo(0.5, 6);
      expect(cell.imageY - cell.cutY).toBeCloseTo(0.5, 6);
      expect(cell.cutX + cell.cutW - (cell.imageX + cell.imageW)).toBeCloseTo(0.5, 6);
      expect(cell.cutY + cell.cutH - (cell.imageY + cell.imageH)).toBeCloseTo(0.5, 6);
      // Cutting on the cut line leaves a 0.5 mm gutter before touching the image
      expect(cell.imageX - cell.cutX).toBeGreaterThanOrEqual(0.25);
    }
  });

  it("supports larger safe-cut margin by pushing cut cells apart without overlap", () => {
    const layout = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 20,
      imageHeightMm: 30,
      safeCutMarginMm: 2,
      gapMm: 2,
      requestedCount: 8,
    });
    expect(layout.fits).toBe(true);
    expect(layout.imageSize).toEqual({ widthMm: 20, heightMm: 30 });
    expect(layout.cutSize).toEqual({ widthMm: 24, heightMm: 34 });
    expect(layout.cutGapMm).toBe(0); // gap (2) consumed by 2×2 mm gutter
    for (const cell of layout.cells) {
      expect(cell.cutLineOffsetFromImageEdgeMm).toBeCloseTo(2, 6);
    }
    assertCellsDoNotOverlap(layout.cells);
    assertCellsInsidePaper(layout.cells, 148, 105);
  });

  it("reports an issue when the safe-cut margin makes 35×45 8-up impossible", () => {
    const layout = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 1,
      gapMm: 2,
      requestedCount: 8,
      a6Mode: "standard8",
    });
    expect(layout.fits).toBe(false);
    expect(layout.maxAllowedPhotos).toBeLessThan(8);
    expect(layout.issues.join(" ")).toMatch(/35 × 45 mm|printable paper area/);
  });
});

describe("passportSheetLayout — A6 compact 10-up", () => {
  it("uses a 5×2 grid, recalculates aspect-preserving image size and fits all cut areas", () => {
    const layout = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 10,
      a6Mode: "compact10",
    });

    expect(layout.fits).toBe(true);
    expect(layout.issues).toEqual([]);
    expect(layout.cols).toBe(A6_COMPACT_MAX_COLS);
    expect(layout.rows).toBe(A6_COMPACT_MAX_ROWS);
    expect(layout.cols).toBe(5);
    expect(layout.rows).toBe(2);
    expect(layout.maxAllowedPhotos).toBe(10);
    expect(layout.renderedCount).toBe(10);
    expect(layout.cells).toHaveLength(10);
    expect(layout.imageScaled).toBe(true);
    // Derived from printable area, not a hardcoded constant
    expect(layout.imageSize.widthMm).toBeLessThan(35);
    expect(layout.imageSize.widthMm).toBeGreaterThan(20);
    expect(layout.imageSize.widthMm / layout.imageSize.heightMm).toBeCloseTo(35 / 45, 6);
    expect(layout.cutSize.widthMm).toBeCloseTo(layout.imageSize.widthMm + 1, 6);
    expect(layout.cutSize.heightMm).toBeCloseTo(layout.imageSize.heightMm + 1, 6);
    expect(layout.gridWidthMm).toBeLessThanOrEqual(148);
    expect(layout.gridHeightMm).toBeLessThanOrEqual(105);
    expect(layout.offsetXMm).toBeGreaterThanOrEqual(0.5 - 1e-6);
    assertCellsDoNotOverlap(layout.cells);
    assertCellsInsidePaper(layout.cells, 148, 105);
    // Compact 10 is always 5×2 even when fewer copies are requested
    const partial = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 3,
      a6Mode: "compact10",
    });
    expect(partial.cols).toBe(5);
    expect(partial.rows).toBe(2);
    expect(partial.maxAllowedPhotos).toBe(10);
    expect(partial.renderedCount).toBe(3);
  });

  it("keeps cut line exactly outside the border and never overlaps the image", () => {
    for (const margin of [0.25, 0.5, 1]) {
      const layout = computeSheetLayout({
        ...A6,
        sheetId: "a6",
        imageWidthMm: 35,
        imageHeightMm: 45,
        safeCutMarginMm: margin,
        gapMm: 2,
        requestedCount: 10,
        a6Mode: "compact10",
      });
      expect(layout.fits).toBe(true);
      for (const cell of layout.cells) {
        expect(cell.cutLineOffsetFromImageEdgeMm).toBeCloseTo(margin, 6);
        expect(cell.imageX - cell.cutX).toBeCloseTo(margin, 6);
        expect(cell.cutX + cell.cutW - (cell.imageX + cell.imageW)).toBeCloseTo(margin, 6);
      }
      assertCellsDoNotOverlap(layout.cells);
      assertCellsInsidePaper(layout.cells, 148, 105);
    }
  });

  it("recalculates image size from available printable area and requested aspect", () => {
    const layout = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 50,
      imageHeightMm: 70,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 10,
      a6Mode: "compact10",
    });
    expect(layout.fits).toBe(true);
    expect(layout.imageSize.widthMm / layout.imageSize.heightMm).toBeCloseTo(50 / 70, 6);
    // Width constrained on A6: cut width = (148 - 1 - 4*1) / 5 = 28.6 -> image 27.6
    expect(layout.imageSize.widthMm).toBeCloseTo(27.6, 5);
    expect(layout.imageSize.heightMm).toBeCloseTo(27.6 * (70 / 50), 5);
  });
});

describe("passportSheetLayout — other sheets & manual sizes", () => {
  it("preserves explicit image size on 4×6, A4 and custom sheets", () => {
    const l46 = computeSheetLayout({
      paperWidthMm: 152.4,
      paperHeightMm: 101.6,
      sheetId: "4x6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 8,
    });
    expect(l46.fits).toBe(true);
    expect(l46.imageSize).toEqual({ widthMm: 35, heightMm: 45 });
    expect(l46.maxAllowedPhotos).toBe(8);

    const a4 = computeSheetLayout({
      paperWidthMm: 210,
      paperHeightMm: 297,
      sheetId: "a4",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 30,
    });
    expect(a4.fits).toBe(true);
    expect(a4.imageSize).toEqual({ widthMm: 35, heightMm: 45 });
    expect(a4.cols).toBe(5);
    expect(a4.rows).toBe(6);
    assertCellsDoNotOverlap(a4.cells);
    assertCellsInsidePaper(a4.cells, 210, 297);

    const customPhoto = computeSheetLayout({
      paperWidthMm: 210,
      paperHeightMm: 297,
      sheetId: "a4",
      imageWidthMm: 51,
      imageHeightMm: 51,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 16,
    });
    expect(customPhoto.fits).toBe(true);
    expect(customPhoto.imageSize).toEqual({ widthMm: 51, heightMm: 51 });
    assertCellsDoNotOverlap(customPhoto.cells);
    assertCellsInsidePaper(customPhoto.cells, 210, 297);
  });
});

describe("passportSheetLayout — copies, split & pagination", () => {
  it("derives mode-aware defaults and capacity", () => {
    expect(getA6ModeCapacity("standard8")).toBe(8);
    expect(getA6ModeCapacity("compact10")).toBe(10);
    expect(getDefaultSheetCopies("a6", "standard8")).toBe(8);
    expect(getDefaultSheetCopies("a6", "compact10")).toBe(10);
    expect(getDefaultSheetCopies("a4")).toBe(36);
    expect(getDefaultSheetCopies("custom")).toBe(12);
    expect(getDefaultSheetCopies("4x6")).toBe(8);
  });

  it("even-splits capacity across photos for 8 and 10 copies", () => {
    const two = [{ id: "a", copies: 8 }, { id: "b", copies: 8 }];
    expect(applyEvenSplit(two, 8).map((p) => p.copies)).toEqual([4, 4]);
    expect(applyEvenSplit(two, 10).map((p) => p.copies)).toEqual([5, 5]);
    const three = [{ id: "a", copies: 1 }, { id: "b", copies: 1 }, { id: "c", copies: 1 }];
    expect(applyEvenSplit(three, 8).map((p) => p.copies)).toEqual([3, 3, 2]);
    expect(applyEvenSplit(three, 10).map((p) => p.copies)).toEqual([4, 3, 3]);
  });

  it("rebalances a full sheet on mode switch but preserves manually sparse counts", () => {
    const full = [{ id: "a", copies: 8 }];
    expect(adaptCopiesToCapacity(full, 8, 10)[0].copies).toBe(10);
    const fullTen = [{ id: "a", copies: 10 }];
    expect(adaptCopiesToCapacity(fullTen, 10, 8)[0].copies).toBe(8);

    const manual = [{ id: "a", copies: 5 }];
    expect(adaptCopiesToCapacity(manual, 8, 10)[0].copies).toBe(5);
    expect(adaptCopiesToCapacity(manual, 10, 8)[0].copies).toBe(5);

    const two = [{ id: "a", copies: 4 }, { id: "b", copies: 4 }];
    expect(adaptCopiesToCapacity(two, 8, 10).map((p) => p.copies)).toEqual([5, 5]);

    // Counts exceeding the next capacity are clamped/rebalanced
    const over = [{ id: "a", copies: 7 }, { id: "b", copies: 3 }];
    expect(adaptCopiesToCapacity(over, 10, 8).map((p) => p.copies)).toEqual([4, 4]);
  });

  it("paginates by the active mode capacity", () => {
    expect(getSheetPageCount(8, 8)).toBe(1);
    expect(getSheetPageCount(9, 8)).toBe(2);
    expect(getSheetPageCount(10, 10)).toBe(1);
    expect(getSheetPageCount(11, 10)).toBe(2);
    expect(getSheetPageCount(20, 10)).toBe(2);
  });
});

describe("passportSheetLayout — safe margin limits & formatting", () => {
  it("caps A6 8-up safe margin so 35×45 stays 4×2", () => {
    const limits = getSafeCutMarginLimits({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      gapMm: 2,
      a6Mode: "standard8",
    });
    expect(limits.minMm).toBe(0.25);
    expect(limits.maxMm).toBeGreaterThanOrEqual(0.5);
    expect(limits.maxMm).toBeLessThanOrEqual(0.5);
    expect(limits.defaultMm).toBe(0.5);
    expect(clampSafeCutMargin(0.4, limits)).toBe(0.4);
    expect(clampSafeCutMargin(99, limits)).toBe(limits.maxMm);
    expect(clampSafeCutMargin(Number.NaN, limits)).toBe(limits.defaultMm);
  });

  it("allows compact 10-up margins up to 5 mm while keeping images >= 10 mm", () => {
    const limits = getSafeCutMarginLimits({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      gapMm: 2,
      a6Mode: "compact10",
    });
    expect(limits.minMm).toBe(0.25);
    expect(limits.maxMm).toBe(5);
    const atMax = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: limits.maxMm,
      gapMm: 2,
      requestedCount: 10,
      a6Mode: "compact10",
    });
    expect(atMax.fits).toBe(true);
    expect(atMax.imageSize.widthMm).toBeGreaterThanOrEqual(10);
  });

  it("formats millimetres cleanly", () => {
    expect(formatMm(35)).toBe("35");
    expect(formatMm(27.6)).toBe("27.6");
    expect(formatMm(35.5, 1)).toBe("35.5");
    expect(formatMm(100)).toBe("100");
    expect(formatMm(150, 1)).toBe("150");
    expect(formatMm(35.485714, 2)).toBe("35.49");
    expect(formatMm(0.5, 2)).toBe("0.5");
    expect(formatMm(Number.NaN)).toBe("0");
  });
});

describe("passportSheetLayout — audit boundaries & Manual Size", () => {
  it("derives the exact A6 Standard 8-up maximum (0.5 mm) and rejects 0.51 mm / generic 5 mm", () => {
    const limits = getSafeCutMarginLimits({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      gapMm: 2,
      a6Mode: "standard8",
    });
    expect(limits.supported).toBe(true);
    expect(limits.minMm).toBe(0.25);
    expect(limits.maxMm).toBe(0.5);
    expect(limits.defaultMm).toBe(0.5);

    const atMax = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: limits.maxMm,
      gapMm: 2,
      requestedCount: 8,
      a6Mode: "standard8",
    });
    expect(atMax.fits).toBe(true);
    expect(atMax.cols).toBe(4);
    expect(atMax.rows).toBe(2);
    expect(atMax.maxAllowedPhotos).toBe(8);
    expect(atMax.gridWidthMm).toBeLessThanOrEqual(148 - 2 * atMax.pageMarginMm + 1e-6);
    expect(atMax.gridHeightMm).toBeLessThanOrEqual(105 - 2 * atMax.pageMarginMm + 1e-6);
    expect(atMax.offsetXMm).toBeGreaterThanOrEqual(atMax.pageMarginMm - 1e-6);
    expect(atMax.offsetYMm).toBeGreaterThanOrEqual(atMax.pageMarginMm - 1e-6);
    assertCellsDoNotOverlap(atMax.cells);
    assertCellsInsidePaper(atMax.cells, 148, 105);

    const over = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.51,
      gapMm: 2,
      requestedCount: 8,
      a6Mode: "standard8",
    });
    expect(over.fits).toBe(false);
    expect(over.maxAllowedPhotos).toBeLessThan(8);

    const excessive = validateSafeCutMarginInput(5, limits, "A6 Standard 8-up");
    expect(excessive.value).toBe(0.5);
    expect(excessive.clamped).toBe(true);
    expect(excessive.error).toMatch(/exceeds the maximum Safe Cut Margin of 0\.5 mm/);

    const below = validateSafeCutMarginInput(0.1, limits, "A6 Standard 8-up");
    expect(below.value).toBe(0.25);
    expect(below.clamped).toBe(true);
    expect(below.error).toMatch(/below the minimum Safe Cut Margin of 0\.25 mm/);

    const valid = validateSafeCutMarginInput(0.4, limits, "A6 Standard 8-up");
    expect(valid).toEqual({ value: 0.4, error: null, clamped: false });

    const invalid = validateSafeCutMarginInput(Number.NaN, limits, "A6 Standard 8-up");
    expect(invalid.error).toMatch(/valid Safe Cut Margin number/);
  });

  it("reports unsupported Standard layouts instead of pretending a margin fits", () => {
    const limits = getSafeCutMarginLimits({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 200,
      imageHeightMm: 200,
      gapMm: 2,
      a6Mode: "standard8",
    });
    expect(limits.supported).toBe(false);
    expect(limits.reason).toBeTruthy();
    const result = validateSafeCutMarginInput(0.5, limits);
    expect(result.error).toBe(limits.reason);
  });

  it("deduplicates shared cut lines and explains the cutting guide", () => {
    const standard = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 8,
      a6Mode: "standard8",
    });
    expect(standard.cutGapMm).toBeCloseTo(1, 6);
    const standardSegments = getUniqueCutLineSegments(standard);
    expect(standardSegments).toHaveLength(32);
    expect(
      new Set(standardSegments.map((s) => `${s.x1},${s.y1},${s.x2},${s.y2}`)).size
    ).toBe(32);
    expect(getCutLineGuideText(standard)).toContain("single centered dotted line");
    expect(getCutLineGuideText(standard)).toContain("1 mm outside each adjacent image");
    expect(getCutLineGuideText(standard)).toContain("0.5 mm outside edge photos");
    // Centered cut-line grid merges parallel inner lines into one shared line:
    // 4 cols × 3 row edges (12) + 5 col edges × 2 rows (10) = 22 unique segments.
    const centeredStandard = getCenteredCutLineSegments(standard);
    expect(centeredStandard).toHaveLength(22);
    const vInnerXs = Array.from(
      new Set(
        centeredStandard
          .filter((s) => Math.abs(s.x1 - s.x2) < 1e-6)
          .map((s) => Math.round(s.x1 * 1000) / 1000)
      )
    ).sort((a, b) => a - b);
    expect(vInnerXs).toEqual([0.5, 37, 74, 111, 147.5]);
    const hInnerYs = Array.from(
      new Set(
        centeredStandard
          .filter((s) => Math.abs(s.y1 - s.y2) < 1e-6)
          .map((s) => Math.round(s.y1 * 1000) / 1000)
      )
    ).sort((a, b) => a - b);
    expect(hInnerYs).toEqual([6, 52.5, 99]);

    const compact = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 1.5,
      gapMm: 2,
      requestedCount: 10,
      a6Mode: "compact10",
    });
    expect(compact.cutGapMm).toBeCloseTo(0, 6);
    const compactSegments = getUniqueCutLineSegments(compact);
    // 5 columns -> 6 vertical lines × 2 rows + 5 top edges × 3 row boundaries = 27
    expect(compactSegments).toHaveLength(27);
    expect(
      new Set(compactSegments.map((s) => `${s.x1},${s.y1},${s.x2},${s.y2}`)).size
    ).toBe(27);
    for (const seg of compactSegments) {
      const onSomeCutEdge = compact.cells.some((cell) => {
        const { cutX: l, cutY: t, cutW: w, cutH: h } = cell;
        const r = l + w;
        const b = t + h;
        const isHorizontal = Math.abs(seg.y1 - seg.y2) < 1e-6;
        const isVertical = Math.abs(seg.x1 - seg.x2) < 1e-6;
        if (isHorizontal) {
          const y = seg.y1;
          return (
            (Math.abs(y - t) < 1e-6 || Math.abs(y - b) < 1e-6) &&
            seg.x1 >= l - 1e-6 &&
            seg.x2 <= r + 1e-6
          );
        }
        if (isVertical) {
          const x = seg.x1;
          return (
            (Math.abs(x - l) < 1e-6 || Math.abs(x - r) < 1e-6) &&
            seg.y1 >= t - 1e-6 &&
            seg.y2 <= b + 1e-6
          );
        }
        return false;
      });
      expect(onSomeCutEdge).toBe(true);
    }
    for (const cell of compact.cells) {
      expect(cell.imageX - cell.cutX).toBeCloseTo(1.5, 6);
      expect(cell.cutX + cell.cutW - (cell.imageX + cell.imageW)).toBeCloseTo(1.5, 6);
      expect(cell.imageY - cell.cutY).toBeCloseTo(1.5, 6);
      expect(cell.cutY + cell.cutH - (cell.imageY + cell.imageH)).toBeCloseTo(1.5, 6);
    }
    expect(getCutLineGuideText(compact)).toContain("1.5 mm outside the visible image");
    expect(getCutLineGuideText(compact)).toContain("shared");
    expect(getCutLineGuideText(compact)).toContain("photo border is never cut");
    expect(getCenteredCutLineSegments(compact)).toHaveLength(27);

    // Partial grid (5 photos -> balanced 3×2 grid with 5 rendered cells:
    // 10 segments on row 0 + 5 new segments on row 1 = 15 unique segments).
    const partial = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 5,
      a6Mode: "standard8",
    });
    expect(partial.cols).toBe(3);
    expect(partial.rows).toBe(2);
    const partialCentered = getCenteredCutLineSegments(partial);
    expect(partialCentered).toHaveLength(15);
    expect(
      new Set(partialCentered.map((s) => `${s.x1},${s.y1},${s.x2},${s.y2}`)).size
    ).toBe(15);

    // Single photo keeps its exact outer cut-area rectangle.
    const single = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 1,
      a6Mode: "standard8",
    });
    expect(getCenteredCutLineSegments(single)).toHaveLength(4);

    // Wide gap (>= 2.5 mm between cut areas) keeps 2 separate dotted lines per gap.
    const wideGap = computeSheetLayout({
      paperWidthMm: 210,
      paperHeightMm: 297,
      sheetId: "a4",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 5,
      requestedCount: 8,
    });
    expect(wideGap.cutGapMm).toBeCloseTo(4, 6);
    expect(getCenteredCutLineSegments(wideGap)).toHaveLength(32);
    expect(getCutLineGuideText(wideGap)).toContain("separate dotted outer line");
    expect(getCutLineGuideText(wideGap)).toContain("4 mm strip");

    // Threshold boundary: 2.49 mm merges to 1 centered line, 2.5 mm keeps 2 separate lines.
    const justBelow = computeSheetLayout({
      paperWidthMm: 210,
      paperHeightMm: 297,
      sheetId: "a4",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 3.49,
      requestedCount: 8,
    });
    expect(justBelow.cutGapMm).toBeCloseTo(2.49, 6);
    expect(getCenteredCutLineSegments(justBelow)).toHaveLength(22);

    const atThreshold = computeSheetLayout({
      paperWidthMm: 210,
      paperHeightMm: 297,
      sheetId: "a4",
      imageWidthMm: 35,
      imageHeightMm: 45,
      safeCutMarginMm: 0.5,
      gapMm: 3.5,
      requestedCount: 8,
    });
    expect(atThreshold.cutGapMm).toBeCloseTo(2.5, 6);
    expect(getCenteredCutLineSegments(atThreshold)).toHaveLength(32);

    // Custom 27×40 mm on A6: centered 5×2 grid with equal 11 mm top/bottom
    // margins and 1 single centered dotted line between adjacent photos.
    const custom27x40 = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 27,
      imageHeightMm: 40,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 10,
      a6Mode: "standard8",
    });
    expect(custom27x40.cols).toBe(5);
    expect(custom27x40.rows).toBe(2);
    expect(custom27x40.offsetXMm).toBeCloseTo(2, 6);
    expect(custom27x40.offsetYMm).toBeCloseTo(11, 6);
    expect(getCenteredCutLineSegments(custom27x40)).toHaveLength(27);
  });

  it("defines Manual Photo Size behavior across A6 Standard and Compact transitions", () => {
    const std50x70 = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 50,
      imageHeightMm: 70,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 9999,
      a6Mode: "standard8",
    });
    expect(std50x70.fits).toBe(true);
    expect(std50x70.imageSize).toEqual({ widthMm: 50, heightMm: 70 });
    expect(std50x70.cols).toBe(2);
    expect(std50x70.rows).toBe(1);
    expect(std50x70.maxAllowedPhotos).toBe(2);

    const compact50x70 = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 50,
      imageHeightMm: 70,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 10,
      a6Mode: "compact10",
    });
    expect(compact50x70.fits).toBe(true);
    expect(compact50x70.maxAllowedPhotos).toBe(10);
    expect(compact50x70.imageSize.widthMm / compact50x70.imageSize.heightMm).toBeCloseTo(
      50 / 70,
      6
    );
    expect(
      adaptCopiesToCapacity([{ id: "a", copies: 2 }], std50x70.maxAllowedPhotos, compact50x70.maxAllowedPhotos)[0]
        .copies
    ).toBe(10);

    // Extreme aspect: Standard 8-up keeps the explicit 15×80 mm image and fits
    // 8 cells, while Compact 10-up would shrink a side below 10 mm.
    const std15x80 = computeSheetLayout({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 15,
      imageHeightMm: 80,
      safeCutMarginMm: 0.5,
      gapMm: 2,
      requestedCount: 9999,
      a6Mode: "standard8",
    });
    expect(std15x80.fits).toBe(true);
    expect(std15x80.imageSize).toEqual({ widthMm: 15, heightMm: 80 });
    expect(std15x80.maxAllowedPhotos).toBe(8);

    const compactSupport = getA6CompactSupport({
      ...A6,
      sheetId: "a6",
      imageWidthMm: 15,
      imageHeightMm: 80,
      gapMm: 2,
    });
    expect(compactSupport.supported).toBe(false);
    expect(compactSupport.reason).toMatch(/10 Photos unavailable for 15 × 80 mm/);
    expect(
      getA6CompactSupport({
        ...A6,
        sheetId: "a6",
        imageWidthMm: 35,
        imageHeightMm: 45,
        gapMm: 2,
      }).supported
    ).toBe(true);
    expect(
      getA6CompactSupport({
        paperWidthMm: 210,
        paperHeightMm: 297,
        sheetId: "a4",
        imageWidthMm: 15,
        imageHeightMm: 80,
        gapMm: 2,
      }).supported
    ).toBe(true);

    // Auto-fallback from compact 10 capacity to Standard's recalculated 8.
    expect(
      adaptCopiesToCapacity([{ id: "a", copies: 10 }], 10, std15x80.maxAllowedPhotos)[0]
        .copies
    ).toBe(8);
  });
});

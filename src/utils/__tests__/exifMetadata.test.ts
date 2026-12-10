import { describe, expect, it } from "vitest";
import { evaluatePrintQuality, formatFileSize, GENERAL_PRINT_PRESETS } from "../exifMetadata";

const PASSPORT_35x45 = { widthMm: 35, heightMm: 45 };

describe("evaluatePrintQuality", () => {
  it("scores a 300 DPI source as high quality", () => {
    // 35 mm at 300 DPI = 413 px, 45 mm at 300 DPI = 531 px
    const result = evaluatePrintQuality({ width: 413, height: 531 }, 35, 45);
    expect(result.level).toBe("high");
    expect(result.label).toBe("High");
    expect(result.effectiveDpi).toBeGreaterThanOrEqual(290);
  });

  it("scores a mid-resolution source as medium", () => {
    // ~180 DPI at 35x45 mm
    const result = evaluatePrintQuality({ width: 248, height: 319 }, 35, 45);
    expect(result.effectiveDpi).toBeGreaterThanOrEqual(150);
    expect(result.effectiveDpi).toBeLessThan(250);
    expect(result.level).toBe("medium");
  });

  it("scores a low-resolution source as low and warns", () => {
    const result = evaluatePrintQuality({ width: 100, height: 125 }, 35, 45);
    expect(result.level).toBe("low");
    expect(result.warningMessage).toBeTruthy();
  });

  it("lowers effective DPI when the crop is zoomed in", () => {
    const base = evaluatePrintQuality({ width: 413, height: 531 }, 35, 45, 100);
    const zoomed = evaluatePrintQuality({ width: 413, height: 531 }, 35, 45, 200);
    expect(zoomed.effectiveDpi).toBeLessThan(base.effectiveDpi);
    expect(zoomed.effectivePxW).toBeLessThan(base.effectivePxW);
  });

  it("survives invalid dimensions and keeps sane defaults", () => {
    const result = evaluatePrintQuality({ width: 0, height: Number.NaN }, 0, -5);
    expect(Number.isFinite(result.effectiveDpi)).toBe(true);
    expect(result.intendedWidthMm).toBe(PASSPORT_35x45.widthMm);
    expect(result.intendedHeightMm).toBe(PASSPORT_35x45.heightMm);
    expect(result.optimal300WidthMm).toBeGreaterThanOrEqual(10);
  });

  it("never recommends a print size larger than the source allows", () => {
    const result = evaluatePrintQuality({ width: 2000, height: 2500 }, 35, 45);
    expect(result.optimal300WidthMm).toBeLessThanOrEqual(2000);
    expect(result.optimal200WidthMm).toBeGreaterThanOrEqual(result.optimal300WidthMm);
    expect(result.effectivePxW).toBeLessThanOrEqual(2000);
  });
});

describe("formatFileSize", () => {
  it("formats bytes, kilobytes and megabytes", () => {
    expect(formatFileSize(0)).toBe("0 B");
    expect(formatFileSize(-5)).toBe("0 B");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(2 * 1024 * 1024)).toBe("2.00 MB");
  });
});

describe("GENERAL_PRINT_PRESETS", () => {
  it("exposes unique ids with positive physical dimensions", () => {
    const ids = GENERAL_PRINT_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preset of GENERAL_PRINT_PRESETS) {
      expect(preset.widthMm).toBeGreaterThan(0);
      expect(preset.heightMm).toBeGreaterThan(0);
    }
  });

  it("contains the standard passport 35x45 preset", () => {
    const passport = GENERAL_PRINT_PRESETS.find((p) => p.id === "passport-35x45");
    expect(passport?.widthMm).toBe(35);
    expect(passport?.heightMm).toBe(45);
  });
});

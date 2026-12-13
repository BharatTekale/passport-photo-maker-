import { describe, expect, it } from "vitest";
import {
  detectDressContrastFromPixels,
  getStudioBgDisplayName,
  rgbToHsl,
  selectStudioBgFromHsl,
} from "../dressColor";
import { SMART_AUTO_BLUE_COLOR, SMART_AUTO_RED_COLOR } from "../../constants/passportStudio";

function makeSolidRegionRgba(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number]
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = fill(x, y);
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = a;
    }
  }
  return buf;
}

describe("Smart Dress-Aware Auto Background Color", () => {
  it("converts RGB to HSL accurately across primary and neutral colours", () => {
    expect(rgbToHsl(255, 0, 0)).toEqual({ h: 0, s: 100, l: 50 });
    expect(rgbToHsl(25, 118, 210).h).toBeCloseTo(209.8, 0);
    expect(rgbToHsl(255, 255, 255)).toEqual({ h: 0, s: 0, l: 100 });
    expect(rgbToHsl(0, 0, 0)).toEqual({ h: 0, s: 0, l: 0 });
  });

  it("picks Studio Blue for Red / Maroon / Orange / Pink outfits", () => {
    // Red
    expect(selectStudioBgFromHsl(rgbToHsl(205, 32, 32)).color).toBe(SMART_AUTO_BLUE_COLOR);
    // Maroon
    expect(selectStudioBgFromHsl(rgbToHsl(128, 18, 28)).color).toBe(SMART_AUTO_BLUE_COLOR);
    // Pink (H ~ 340, S >= 25)
    expect(selectStudioBgFromHsl(rgbToHsl(235, 80, 140)).color).toBe(SMART_AUTO_BLUE_COLOR);
    // Orange (H <= 35, S >= 25)
    expect(selectStudioBgFromHsl(rgbToHsl(235, 120, 20)).color).toBe(SMART_AUTO_BLUE_COLOR);
  });

  it("picks Studio Red for White / Very Light, Blue / Navy, and dark / other outfits", () => {
    // White / Very Light (L >= 80 & S <= 20)
    expect(selectStudioBgFromHsl(rgbToHsl(245, 245, 245)).color).toBe(SMART_AUTO_RED_COLOR);
    // Blue / Navy / Cyan (S >= 25 & 180 <= H <= 260)
    expect(selectStudioBgFromHsl(rgbToHsl(22, 48, 105)).color).toBe(SMART_AUTO_RED_COLOR);
    expect(selectStudioBgFromHsl(rgbToHsl(25, 165, 210)).color).toBe(SMART_AUTO_RED_COLOR);
    // Black / Dark Grey / Green / Yellow / Muted Brown fallback
    expect(selectStudioBgFromHsl(rgbToHsl(28, 28, 32)).color).toBe(SMART_AUTO_RED_COLOR);
    expect(selectStudioBgFromHsl(rgbToHsl(80, 82, 85)).color).toBe(SMART_AUTO_RED_COLOR);
    expect(selectStudioBgFromHsl(rgbToHsl(36, 110, 56)).color).toBe(SMART_AUTO_RED_COLOR);
    expect(selectStudioBgFromHsl(rgbToHsl(210, 185, 40)).color).toBe(SMART_AUTO_RED_COLOR);
    expect(selectStudioBgFromHsl(rgbToHsl(92, 78, 66)).color).toBe(SMART_AUTO_RED_COLOR);
  });

  it("samples only the lower-center torso box (X: 25%–75%, Y: 72%–96%) and ignores alpha < 128", () => {
    const width = 100;
    const height = 100;
    const rgba = makeSolidRegionRgba(width, height, (x, y) => {
      const inRoi = x >= 25 && x < 75 && y >= 72 && y < 96;
      if (!inRoi) {
        // Put bright blue outside ROI — must be ignored
        return [20, 80, 240, 255];
      }
      // Make upper half of ROI transparent red-killer white (alpha 80 < 128) — must be ignored
      if (y < 84) {
        return [255, 255, 255, 80];
      }
      // Actual torso dress in lower half of ROI: vibrant Red saree/blouse
      return [210, 28, 28, 255];
    });

    const result = detectDressContrastFromPixels(rgba, width, height);
    expect(result.color).toBe(SMART_AUTO_BLUE_COLOR);
    expect(result.label).toBe("Blue");
    expect(result.sampledPixels).toBe(50 * 12);
  });

  it("falls back safely to Studio Red when no opaque torso pixels exist", () => {
    const empty = new Uint8ClampedArray(20 * 20 * 4);
    const result = detectDressContrastFromPixels(empty, 20, 20);
    expect(result.color).toBe(SMART_AUTO_RED_COLOR);
    expect(result.label).toBe("Red");
    expect(result.sampledPixels).toBe(0);
  });

  it("formats human-readable background display names", () => {
    expect(getStudioBgDisplayName(SMART_AUTO_BLUE_COLOR)).toBe("Blue");
    expect(getStudioBgDisplayName(SMART_AUTO_RED_COLOR)).toBe("Red");
    expect(getStudioBgDisplayName("#ffffff")).toBe("White");
  });
});

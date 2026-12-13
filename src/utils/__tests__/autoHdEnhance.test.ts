import { describe, expect, it } from "vitest";
import {
  applyAdaptiveHdToPixels,
  classifyAutoHdTier,
  computeTargetPrintDimensions,
  MIN_PRINT_PHOTO_HEIGHT,
  MIN_PRINT_PHOTO_WIDTH,
} from "../autoHdEnhance";

describe("Quality-Aware Auto-HD Enhancement", () => {
  it("computes minimum 600x771 px dimensions for standard 35x45 mm passports", () => {
    const dims = computeTargetPrintDimensions(35, 45);
    expect(dims.width).toBeGreaterThanOrEqual(MIN_PRINT_PHOTO_WIDTH);
    expect(dims.height).toBeGreaterThanOrEqual(MIN_PRINT_PHOTO_HEIGHT);
    expect(dims).toEqual({ width: 600, height: 771 });

    // Large US 2x2 inch (51x51mm) exceeds 600px at 300 DPI naturally while keeping 1:1 square ratio
    const usDims = computeTargetPrintDimensions(51, 51);
    expect(usDims.width).toBeGreaterThanOrEqual(600);
    expect(usDims.height).toBe(usDims.width);
  });

  it("classifies source crop pixel width into Tier 1 (low), Tier 2 (medium), and Tier 3 (high)", () => {
    expect(classifyAutoHdTier(138)).toBe("low");
    expect(classifyAutoHdTier(449)).toBe("low");
    expect(classifyAutoHdTier(450)).toBe("medium");
    expect(classifyAutoHdTier(699)).toBe("medium");
    expect(classifyAutoHdTier(700)).toBe("high");
    expect(classifyAutoHdTier(1200)).toBe("high");
  });

  it("sharpens crisp edges more strongly in Tier 1 than Tier 3 while keeping flat skin clean", () => {
    const w = 32;
    const h = 32;
    const makeEdgeImage = () => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          // Left half dark jacket/eye edge (90), right half cheek/shirt (165)
          const v = x < 16 ? 90 : 165;
          buf[i] = v;
          buf[i + 1] = v;
          buf[i + 2] = v;
          buf[i + 3] = 255;
        }
      }
      return buf;
    };

    const lowBuf = makeEdgeImage();
    const medBuf = makeEdgeImage();
    const highBuf = makeEdgeImage();

    applyAdaptiveHdToPixels(lowBuf, w, h, "low");
    applyAdaptiveHdToPixels(medBuf, w, h, "medium");
    applyAdaptiveHdToPixels(highBuf, w, h, "high");

    // Measure contrast step right at the edge (x=15 vs x=16, middle row y=16)
    const idxLeft = (16 * w + 15) * 4;
    const idxRight = (16 * w + 16) * 4;
    const lowContrast = lowBuf[idxRight] - lowBuf[idxLeft];
    const medContrast = medBuf[idxRight] - medBuf[idxLeft];
    const highContrast = highBuf[idxRight] - highBuf[idxLeft];

    expect(lowContrast).toBeGreaterThan(75);
    expect(lowContrast).toBeGreaterThan(medContrast);
    expect(medContrast).toBeGreaterThan(highContrast);

    // Uniform region far from the edge (x=4, y=16) stays completely artifact-free
    const flatIdx = (16 * w + 4) * 4;
    expect(lowBuf[flatIdx]).toBe(90);
    expect(medBuf[flatIdx]).toBe(90);
    expect(highBuf[flatIdx]).toBe(90);
  });

  it("ignores fully transparent pixels so cutout backgrounds stay untouched", () => {
    const w = 16;
    const h = 16;
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      buf[i * 4] = 200;
      buf[i * 4 + 1] = 100;
      buf[i * 4 + 2] = 50;
      buf[i * 4 + 3] = 0;
    }
    applyAdaptiveHdToPixels(buf, w, h, "low");
    expect(buf[0]).toBe(200);
    expect(buf[3]).toBe(0);
  });

  it("applies highlight roll-off above L > 92% so white shirts never clip to flat white", () => {
    const w = 16;
    const h = 16;
    const makeHighlightFold = () => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          // Center highlight stripe at 240 (L=94.1% > 92%) surrounded by 215 collar fold
          const v = x === 8 ? 240 : 215;
          buf[i] = v;
          buf[i + 1] = v;
          buf[i + 2] = v;
          buf[i + 3] = 255;
        }
      }
      return buf;
    };

    const lowBuf = makeHighlightFold();
    const medBuf = makeHighlightFold();
    applyAdaptiveHdToPixels(lowBuf, w, h, "low");
    applyAdaptiveHdToPixels(medBuf, w, h, "medium");
    const peakIdx = (8 * w + 8) * 4;
    expect(lowBuf[peakIdx]).toBeLessThanOrEqual(240);
    expect(lowBuf[peakIdx]).toBeGreaterThan(225);
    expect(medBuf[peakIdx]).toBe(240);
  });

  it("executes Tier 1 denoise + USM + clarity on a 600x771 portrait in under 250ms", () => {
    const w = MIN_PRINT_PHOTO_WIDTH;
    const h = MIN_PRINT_PHOTO_HEIGHT;
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      buf[i * 4] = 180;
      buf[i * 4 + 1] = 140;
      buf[i * 4 + 2] = 120;
      buf[i * 4 + 3] = 255;
    }
    const t0 = performance.now();
    applyAdaptiveHdToPixels(buf, w, h, "low");
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(250);
  });
});

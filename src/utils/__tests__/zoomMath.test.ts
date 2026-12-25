import { describe, it, expect } from "vitest";
import {
  clampZoom,
  computePinchZoom,
  computeRenderPixelRatio,
  computeWheelZoom,
} from "../zoomMath";

describe("clampZoom", () => {
  it("clamps values to the provided range and handles invalid input", () => {
    expect(clampZoom(0.2, 0.5, 3)).toBe(0.5);
    expect(clampZoom(4, 0.5, 3)).toBe(3);
    expect(clampZoom(1.4, 0.6, 2)).toBe(1.4);
    expect(clampZoom(Number.NaN, 0.5, 3)).toBe(0.5);
    expect(clampZoom(2, 0.5, Number.NaN)).toBe(2);
    // Inverted bounds are normalised instead of producing NaN
    expect(clampZoom(2, 3, 1)).toBe(3);
  });
});

describe("computeWheelZoom", () => {
  it("zooms in on negative deltaY and out on positive deltaY", () => {
    const up = computeWheelZoom(1, -100, 0.5, 3);
    const down = computeWheelZoom(1, 100, 0.5, 3);
    expect(up).toBeGreaterThan(1);
    expect(down).toBeLessThan(1);
    // Round-trip up/down by identical deltas returns to ~1
    expect(computeWheelZoom(up, 100, 0.5, 3)).toBeCloseTo(1, 5);
  });

  it("clamps at min/max and ignores zero or invalid deltas", () => {
    expect(computeWheelZoom(2.95, -600, 0.5, 3)).toBe(3);
    expect(computeWheelZoom(0.55, 600, 0.5, 3)).toBe(0.5);
    expect(computeWheelZoom(1.25, 0, 0.5, 3)).toBe(1.25);
    expect(computeWheelZoom(1.25, Number.NaN, 0.5, 3)).toBe(1.25);
    expect(computeWheelZoom(1, 100, 0.5, 3, -1)).toBeLessThan(1);
  });

  it("limits a single aggressive wheel notch so it cannot jump min to max", () => {
    const next = computeWheelZoom(0.5, -100000, 0.5, 3);
    expect(next).toBeLessThan(3);
    expect(next).toBeGreaterThan(0.5);
  });
});

describe("computePinchZoom", () => {
  it("scales proportionally to finger-distance ratio and clamps", () => {
    expect(computePinchZoom(1, 100, 150, 0.5, 3)).toBeCloseTo(1.5, 6);
    expect(computePinchZoom(2, 100, 50, 0.5, 3)).toBeCloseTo(1, 6);
    expect(computePinchZoom(1, 100, 1000, 0.5, 3)).toBe(3);
    expect(computePinchZoom(1, 100, 1, 0.5, 3)).toBe(0.5);
  });

  it("returns the clamped base zoom for degenerate gesture data", () => {
    expect(computePinchZoom(1.5, 0, 150, 0.5, 3)).toBe(1.5);
    expect(computePinchZoom(1.5, 100, 0, 0.5, 3)).toBe(1.5);
    expect(computePinchZoom(Number.NaN, 100, 120, 0.5, 3)).toBe(0.5);
  });
});

describe("computeRenderPixelRatio", () => {
  it("keeps full DPR when the backing store stays within the pixel budget", () => {
    expect(computeRenderPixelRatio(800, 1100, 1)).toBe(1);
    expect(computeRenderPixelRatio(800, 1100, 2)).toBe(2);
    expect(computeRenderPixelRatio(800, 1100, 3)).toBe(3);
  });

  it("reduces DPR for very large canvases instead of allocating unbounded memory", () => {
    const ratio = computeRenderPixelRatio(3000, 4000, 2, 16_000_000);
    expect(ratio).toBeLessThan(2);
    expect(ratio).toBeGreaterThan(1);
    expect(3000 * ratio * (4000 * ratio)).toBeLessThanOrEqual(16_000_000 + 1);
  });

  it("falls back safely for invalid dimensions or DPR", () => {
    expect(computeRenderPixelRatio(0, 100, 2)).toBe(1);
    expect(computeRenderPixelRatio(100, Number.NaN, 2)).toBe(1);
    expect(computeRenderPixelRatio(500, 500, -2)).toBe(1);
    const ratio = computeRenderPixelRatio(100000, 100000, 2, 1000);
    expect(ratio).toBe(0.25);
  });
});

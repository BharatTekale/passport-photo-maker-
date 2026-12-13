import { describe, expect, it } from "vitest";
import { protectTorsoInSegmentationMask } from "../autoBackground";
import { snapFrameEdgesAndProtectLowerBounds } from "../edgeMatting";

describe("White Shirt Torso Protection & Frame-Edge Sliver Prevention", () => {
  it("heals eroded white-shirt regions inside X:15%-85%, Y:70%-100% without filling outer background", () => {
    const w = 100;
    const h = 100;
    const mask = new Uint8ClampedArray(w * h * 4);
    const img = new Uint8ClampedArray(w * h * 4);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i4 = (y * w + x) * 4;
        // Upper dark hair/head (Y: 20..70, X: 30..70)
        const inUpperTorso = y >= 45 && y < 70 && x >= 30 && x < 70;
        // Outer white/light wall
        img[i4] = 232;
        img[i4 + 1] = 232;
        img[i4 + 2] = 232;
        img[i4 + 3] = 255;

        if (inUpperTorso) {
          mask[i4 + 3] = 255;
          img[i4] = 210;
          img[i4 + 1] = 210;
          img[i4 + 2] = 210;
        }
        // Left shoulder present below Y=70, right half eroded away (hole at X: 50..68, Y: 70..95)
        if (y >= 70 && x >= 30 && x < 50) {
          mask[i4 + 3] = 255;
        }
      }
    }

    protectTorsoInSegmentationMask(mask, img, w, h);

    // Eroded white shirt column directly beneath upper torso (x=60, y=85) is restored to solid 255
    expect(mask[(85 * w + 60) * 4 + 3]).toBe(255);
    // Outer upper background outside torso envelope (x=8, y=85) stays background 0
    expect(mask[(85 * w + 8) * 4 + 3]).toBe(0);
  });

  it("snaps opaque shirt pixels within 3px of left, right, and bottom edges flush to alpha=255", () => {
    const w = 40;
    const h = 40;
    const alpha = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Shirt occupies X: 2..37 in Y >= 32 (leaving 2px transparent gap at x=0,1 and x=38,39 and bottom y=38,39)
        if (y >= 32 && y <= 37 && x >= 2 && x <= 37) {
          alpha[y * w + x] = 255;
        }
      }
    }

    const res = snapFrameEdgesAndProtectLowerBounds(alpha, w, h);

    expect(res.leftEdgeTouched[34]).toBe(1);
    expect(res.rightEdgeTouched[34]).toBe(1);
    expect(res.bottomEdgeTouched[20]).toBe(1);

    // Edges at x=0, x=39, and y=39 are clamped flush solid (255)
    expect(alpha[34 * w + 0]).toBe(255);
    expect(alpha[34 * w + 39]).toBe(255);
    expect(alpha[39 * w + 20]).toBe(255);
  });
});

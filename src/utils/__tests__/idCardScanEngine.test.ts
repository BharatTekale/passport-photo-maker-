import { describe, expect, it } from "vitest";
import {
  autoCorrectCardPixels,
  classifyCardPairFromPixels,
  detectCardRegionsFromPixels,
} from "../idCardScanEngine";

function createImage(
  width: number,
  height: number,
  fill: [number, number, number] = [28, 30, 32]
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    data[p] = fill[0];
    data[p + 1] = fill[1];
    data[p + 2] = fill[2];
    data[p + 3] = 255;
  }
  return data;
}

function rect(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  w: number,
  h: number,
  color: [number, number, number]
) {
  for (let yy = Math.max(0, y); yy < y + h; yy++) {
    for (let xx = Math.max(0, x); xx < x + w; xx++) {
      const p = (yy * width + xx) * 4;
      data[p] = color[0];
      data[p + 1] = color[1];
      data[p + 2] = color[2];
      data[p + 3] = 255;
    }
  }
}

function addCardTexture(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  w: number,
  h: number
) {
  // A few dark ink lines plus a photo-like rectangle inside the white card.
  rect(data, width, x + Math.round(w * 0.08), y + Math.round(h * 0.56), Math.round(w * 0.45), 4, [40, 52, 68]);
  rect(data, width, x + Math.round(w * 0.08), y + Math.round(h * 0.7), Math.round(w * 0.32), 3, [60, 68, 82]);
  rect(data, width, x + Math.round(w * 0.7), y + Math.round(h * 0.2), Math.round(w * 0.16), Math.round(h * 0.4), [170, 130, 110]);
}

describe("detectCardRegionsFromPixels", () => {
  it("finds two side-by-side CR80 cards on a dark desk", () => {
    const width = 520;
    const height = 340;
    const data = createImage(width, height);
    rect(data, width, 40, 100, 205, 129, [242, 244, 246]);
    rect(data, width, 275, 100, 205, 129, [242, 244, 246]);
    addCardTexture(data, width, 40, 100, 205, 129);
    addCardTexture(data, width, 275, 100, 205, 129);

    const result = detectCardRegionsFromPixels(data, width, height);
    expect(result.mode).toBe("two");
    expect(result.regions).toHaveLength(2);
    expect(result.regions[0].box.x).toBeLessThan(result.regions[1].box.x);
    for (const region of result.regions) {
      expect(region.aspect).toBeGreaterThan(1.4);
      expect(region.aspect).toBeLessThan(1.8);
    }
  });

  it("finds two stacked cards", () => {
    const width = 360;
    const height = 560;
    const data = createImage(width, height);
    rect(data, width, 55, 40, 250, 158, [244, 245, 247]);
    rect(data, width, 55, 330, 250, 158, [244, 245, 247]);
    addCardTexture(data, width, 55, 40, 250, 158);
    addCardTexture(data, width, 55, 330, 250, 158);

    const result = detectCardRegionsFromPixels(data, width, height);
    expect(result.mode).toBe("two");
    expect(result.regions).toHaveLength(2);
    expect(result.regions[0].box.y).toBeLessThan(result.regions[1].box.y);
  });

  it("splits a touching side-by-side pair with no visible gap", () => {
    const width = 500;
    const height = 220;
    const data = createImage(width, height);
    rect(data, width, 20, 34, 460, 146, [241, 243, 245]);
    // A tiny visual gap that the mask cannot separate into components.
    rect(data, width, 245, 34, 10, 146, [241, 243, 245]);

    const result = detectCardRegionsFromPixels(data, width, height);
    expect(result.mode).toBe("two");
    expect(result.regions).toHaveLength(2);
    for (const region of result.regions) {
      expect(region.aspect).toBeGreaterThan(1.1);
      expect(region.aspect).toBeLessThan(2.3);
    }
  });

  it("keeps a single tightly-cropped card as one region", () => {
    const width = 420;
    const height = 300;
    const data = createImage(width, height);
    rect(data, width, 80, 70, 260, 164, [243, 245, 247]);
    addCardTexture(data, width, 80, 70, 260, 164);

    const result = detectCardRegionsFromPixels(data, width, height);
    expect(result.mode).toBe("single");
    expect(result.regions).toHaveLength(1);
  });

  it("splits two cards printed on a mostly blank A4 page with a dark screenshot frame", () => {
    const width = 472;
    const height = 651;
    const data = createImage(width, height, [255, 255, 255]);
    // Dark frame at the extreme edge. This used to fool the background estimator
    // into treating the whole white page as foreground, so the page got split
    // into a bogus top half (both cards) and a blank bottom half.
    rect(data, width, 0, 0, width, 2, [0, 0, 0]);
    rect(data, width, 0, height - 2, width, 2, [0, 0, 0]);
    rect(data, width, 0, 0, 2, height, [0, 0, 0]);
    rect(data, width, width - 2, 0, 2, height, [0, 0, 0]);

    const outline = (x: number, y: number, w: number, h: number) => {
      rect(data, width, x, y, w, 2, [176, 182, 188]);
      rect(data, width, x, y + h - 2, w, 2, [176, 182, 188]);
      rect(data, width, x, y, 2, h, [176, 182, 188]);
      rect(data, width, x + w - 2, y, 2, h, [176, 182, 188]);
    };
    const drawCard = (x: number) => {
      rect(data, width, x, 50, 212, 134, [255, 255, 255]);
      outline(x, 50, 212, 134);
      rect(data, width, x + 8, 58, Math.round(212 * 0.3), 18, [222, 122, 38]);
      rect(data, width, x + Math.round(212 * 0.65), 58, Math.round(212 * 0.3), 18, [36, 126, 60]);
      addCardTexture(data, width, x, 50, 212, 134);
    };
    drawCard(20);
    drawCard(245);

    const result = detectCardRegionsFromPixels(data, width, height);
    expect(result.mode).toBe("two");
    expect(result.regions).toHaveLength(2);
    const [left, right] = result.regions;

    // The cards must stay in the top band, not become the top/bottom halves of
    // the page.
    expect(left.box.y).toBeGreaterThan(0.04);
    expect(left.box.h).toBeLessThan(0.3);
    expect(left.box.y + left.box.h).toBeLessThan(0.4);
    expect(right.box.y).toBeCloseTo(left.box.y, 1);
    expect(right.box.x).toBeGreaterThan(0.45);
    expect(left.box.x).toBeLessThan(0.15);

    for (const region of result.regions) {
      expect(region.aspect).toBeGreaterThan(1.35);
      expect(region.aspect).toBeLessThan(1.85);
    }
  });

  it("keeps one card on a blank A4 page as a single region", () => {
    const width = 472;
    const height = 651;
    const data = createImage(width, height, [255, 255, 255]);
    rect(data, width, 0, 0, width, 2, [0, 0, 0]);
    rect(data, width, 0, height - 2, width, 2, [0, 0, 0]);
    rect(data, width, 0, 0, 2, height, [0, 0, 0]);
    rect(data, width, width - 2, 0, 2, height, [0, 0, 0]);

    rect(data, width, 30, 50, 212, 134, [255, 255, 255]);
    rect(data, width, 30, 50, 212, 2, [176, 182, 188]);
    rect(data, width, 30, 182, 212, 2, [176, 182, 188]);
    rect(data, width, 30, 50, 2, 134, [176, 182, 188]);
    rect(data, width, 240, 50, 2, 134, [176, 182, 188]);
    addCardTexture(data, width, 30, 50, 212, 134);

    const result = detectCardRegionsFromPixels(data, width, height);
    expect(result.mode).toBe("single");
    expect(result.regions).toHaveLength(1);
    expect(result.regions[0].box.h).toBeLessThan(0.35);
  });

  it("splits two stacked white cards on a white page", () => {
    const width = 360;
    const height = 560;
    const data = createImage(width, height, [255, 255, 255]);
    const drawStacked = (y: number) => {
      rect(data, width, 55, y, 250, 158, [255, 255, 255]);
      rect(data, width, 55, y, 250, 2, [176, 182, 188]);
      rect(data, width, 55, y + 156, 250, 2, [176, 182, 188]);
      rect(data, width, 55, y, 2, 158, [176, 182, 188]);
      rect(data, width, 303, y, 2, 158, [176, 182, 188]);
      addCardTexture(data, width, 55, y, 250, 158);
    };
    drawStacked(40);
    drawStacked(330);

    const result = detectCardRegionsFromPixels(data, width, height);
    expect(result.mode).toBe("two");
    expect(result.regions).toHaveLength(2);
    expect(result.regions[0].box.y).toBeLessThan(result.regions[1].box.y);
    for (const region of result.regions) {
      expect(region.aspect).toBeGreaterThan(1.2);
      expect(region.aspect).toBeLessThan(2.0);
    }
  });
});

function syntheticFront(width = 360, height = 227): Uint8ClampedArray {
  const data = createImage(width, height, [248, 248, 246]);
  // Tricolour/header band.
  rect(data, width, 0, 8, Math.round(width * 0.35), 28, [222, 122, 38]);
  rect(data, width, Math.round(width * 0.65), 8, Math.round(width * 0.35), 28, [36, 126, 60]);
  rect(data, width, Math.round(width * 0.35), 8, Math.round(width * 0.3), 28, [252, 252, 252]);
  // Portrait box with skin tones.
  rect(data, width, 24, 54, 96, 128, [206, 158, 124]);
  rect(data, width, 38, 66, 66, 76, [214, 168, 138]);
  // Shirt under the portrait.
  rect(data, width, 28, 150, 88, 32, [28, 54, 92]);
  // Sparse front text lines.
  rect(data, width, 148, 78, 156, 5, [46, 52, 62]);
  rect(data, width, 148, 98, 132, 4, [52, 58, 68]);
  rect(data, width, 148, 118, 148, 4, [52, 58, 68]);
  return data;
}

function syntheticBack(width = 360, height = 227): Uint8ClampedArray {
  const data = createImage(width, height, [247, 247, 245]);
  // QR-like checkerboard block.
  const qrX = 236;
  const qrY = 56;
  const module = 4;
  for (let y = 0; y < 14; y++) {
    for (let x = 0; x < 14; x++) {
      const dark = (x + y) % 2 === 0 || (x >= 4 && x <= 8 && y >= 4 && y <= 8);
      rect(data, width, qrX + x * module, qrY + y * module, module, module, dark ? [12, 12, 12] : [255, 255, 255]);
    }
  }
  // Dense address text lines.
  for (let i = 0; i < 10; i++) {
    rect(data, width, 24, 58 + i * 13, 170 - (i % 3) * 18, 4, [36, 40, 44]);
  }
  // Aadhaar-style header strip.
  rect(data, width, 0, 10, Math.round(width * 0.3), 22, [218, 118, 36]);
  rect(data, width, Math.round(width * 0.7), 10, Math.round(width * 0.3), 22, [34, 124, 58]);
  return data;
}

describe("classifyCardPairFromPixels", () => {
  it("assigns a portrait + header card to Front and a QR + text card to Back", () => {
    const front = syntheticFront();
    const back = syntheticBack();
    const result = classifyCardPairFromPixels(
      { data: front, width: 360, height: 227 },
      { data: back, width: 360, height: 227 }
    );
    expect(result.frontIndex).toBe(0);
    expect(result.scores[0].skin).toBeGreaterThan(result.scores[1].skin);
    expect(result.scores[1].qr).toBeGreaterThan(result.scores[0].qr);
  });

  it("keeps detection correct when the cards are uploaded in reverse order", () => {
    const front = syntheticFront();
    const back = syntheticBack();
    const result = classifyCardPairFromPixels(
      { data: back, width: 360, height: 227 },
      { data: front, width: 360, height: 227 }
    );
    expect(result.frontIndex).toBe(1);
  });
});

describe("autoCorrectCardPixels", () => {
  it("lifts shadows and neutralises a warm cast without destroying colour", () => {
    const width = 160;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4;
        const shadowed = x < width / 2;
        data[p] = shadowed ? 128 : 234;
        data[p + 1] = shadowed ? 120 : 224;
        data[p + 2] = shadowed ? 108 : 205;
        data[p + 3] = 255;
      }
    }
    const lum = (p: number) => data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
    const leftBefore = lum((20 * width + 30) * 4);
    const rightBefore = lum((20 * width + 130) * 4);
    const castBefore = data[(20 * width + 130) * 4] - data[(20 * width + 130) * 4 + 2];

    autoCorrectCardPixels(data, width, height, { autoCorrect: true });

    const leftAfter = lum((20 * width + 30) * 4);
    const rightAfter = lum((20 * width + 130) * 4);
    const castAfter = data[(20 * width + 130) * 4] - data[(20 * width + 130) * 4 + 2];
    expect(leftAfter).toBeGreaterThan(leftBefore + 8);
    expect(rightAfter - leftAfter).toBeLessThan(rightBefore - leftBefore);
    expect(castAfter).toBeLessThanOrEqual(castBefore);
    expect(data[(20 * width + 30) * 4 + 3]).toBe(255);
  });

  it("is a no-op when auto-correct and both manual sliders are zero", () => {
    const width = 40;
    const height = 30;
    const data = createImage(width, height, [91, 113, 137]);
    const before = Array.from(data);
    autoCorrectCardPixels(data, width, height, { autoCorrect: false, colorBoost: 0, sharpness: 0 });
    expect(Array.from(data)).toEqual(before);
  });
});

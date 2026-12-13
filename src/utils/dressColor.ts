import {
  PRINT_BG_COLORS,
  SMART_AUTO_BLUE_COLOR,
  SMART_AUTO_RED_COLOR,
} from "../constants/passportStudio";

export interface HslColor {
  h: number; // 0..360
  s: number; // 0..100
  l: number; // 0..100
}

export interface DressBgRecommendation {
  color: string;
  label: "Blue" | "Red";
  hsl: HslColor;
  sampledPixels: number;
}

/** Convert sRGB (0..255) to HSL (h: 0..360, s: 0..100, l: 0..100). */
export function rgbToHsl(r: number, g: number, b: number): HslColor {
  const rn = Math.min(1, Math.max(0, r / 255));
  const gn = Math.min(1, Math.max(0, g / 255));
  const bn = Math.min(1, Math.max(0, b / 255));

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return { h: 0, s: 0, l: Math.round(l * 1000) / 10 };
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h *= 60;

  return {
    h: Math.round(h * 10) / 10,
    s: Math.round(s * 1000) / 10,
    l: Math.round(l * 1000) / 10,
  };
}

/**
 * Pick the highest-contrast studio backdrop colour for a detected shirt/dress HSL.
 *
 * Rules:
 * 1. Red / Maroon / Pink / Orange dress (S >= 25% & (H <= 35 || H >= 325)) -> Studio Blue (#1976D2)
 * 2. White / Very Light dress (L >= 80% & S <= 20%) -> Studio Red (#D32F2F)
 * 3. Blue / Navy / Cyan dress (S >= 25% & 180 <= H <= 260) -> Studio Red (#D32F2F)
 * 4. All other colours -> Studio Red (#D32F2F)
 */
export function selectStudioBgFromHsl(hsl: HslColor): {
  color: string;
  label: "Blue" | "Red";
} {
  const { h, s, l } = hsl;

  if (s >= 25 && (h <= 35 || h >= 325)) {
    return { color: SMART_AUTO_BLUE_COLOR, label: "Blue" };
  }
  if (l >= 80 && s <= 20) {
    return { color: SMART_AUTO_RED_COLOR, label: "Red" };
  }
  if (s >= 25 && h >= 180 && h <= 260) {
    return { color: SMART_AUTO_RED_COLOR, label: "Red" };
  }
  return { color: SMART_AUTO_RED_COLOR, label: "Red" };
}

/**
 * Sample the lower-center torso/shoulder box (X: 25%–75%, Y: 72%–96%) of an
 * RGBA cutout buffer, ignoring transparent pixels (alpha < 128), and pick the
 * contrasting studio backdrop colour.
 */
export function detectDressContrastFromPixels(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): DressBgRecommendation {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return {
      color: SMART_AUTO_RED_COLOR,
      label: "Red",
      hsl: { h: 0, s: 0, l: 0 },
      sampledPixels: 0,
    };
  }

  const xStart = Math.max(0, Math.floor(width * 0.25));
  const xEnd = Math.min(width, Math.ceil(width * 0.75));
  const yStart = Math.max(0, Math.floor(height * 0.72));
  const yEnd = Math.min(height, Math.ceil(height * 0.96));

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  for (let y = yStart; y < yEnd; y++) {
    const rowBase = y * width;
    for (let x = xStart; x < xEnd; x++) {
      const idx = (rowBase + x) * 4;
      if (data[idx + 3] < 128) continue;
      sumR += data[idx];
      sumG += data[idx + 1];
      sumB += data[idx + 2];
      count++;
    }
  }

  if (count === 0) {
    return {
      color: SMART_AUTO_RED_COLOR,
      label: "Red",
      hsl: { h: 0, s: 0, l: 0 },
      sampledPixels: 0,
    };
  }

  const avgR = sumR / count;
  const avgG = sumG / count;
  const avgB = sumB / count;
  const hsl = rgbToHsl(avgR, avgG, avgB);
  const picked = selectStudioBgFromHsl(hsl);

  return {
    color: picked.color,
    label: picked.label,
    hsl,
    sampledPixels: count,
  };
}

/** Human-readable colour label for the Smart Auto badge (e.g. "Blue", "Red"). */
export function getStudioBgDisplayName(hex?: string | null): string {
  if (!hex) return "Red";
  const lower = hex.toLowerCase();
  if (lower === SMART_AUTO_BLUE_COLOR.toLowerCase()) return "Blue";
  if (lower === SMART_AUTO_RED_COLOR.toLowerCase()) return "Red";
  const preset = PRINT_BG_COLORS.find((c) => c.val.toLowerCase() === lower);
  return preset ? preset.label : hex.toUpperCase();
}

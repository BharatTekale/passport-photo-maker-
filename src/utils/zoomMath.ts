/**
 * Pure zoom helpers shared by preview surfaces (PDF, image, ID sheet, print).
 * Kept framework-free so they are easy to unit test in Node.
 */

export const DEFAULT_ZOOM_MIN = 0.5;
export const DEFAULT_ZOOM_MAX = 3;
export const DEFAULT_WHEEL_ZOOM_SENSITIVITY = 0.0015;

/** Clamp a zoom factor to finite bounds; invalid input falls back to the minimum. */
export function clampZoom(value: number, min: number, max: number): number {
  const safeMin = Number.isFinite(min) ? min : DEFAULT_ZOOM_MIN;
  const safeMax = Number.isFinite(max) ? Math.max(safeMin, max) : Math.max(safeMin, DEFAULT_ZOOM_MAX);
  if (!Number.isFinite(value)) return safeMin;
  return Math.max(safeMin, Math.min(safeMax, value));
}

/**
 * Convert a Ctrl/Cmd+wheel event's deltaY into the next zoom factor.
 * Negative deltaY (wheel up / pinch-out) zooms in. Deltas are clamped so an
 * aggressive mouse wheel notch cannot jump straight from min to max.
 */
export function computeWheelZoom(
  current: number,
  deltaY: number,
  min: number,
  max: number,
  sensitivity: number = DEFAULT_WHEEL_ZOOM_SENSITIVITY
): number {
  if (!Number.isFinite(current)) return clampZoom(1, min, max);
  if (!Number.isFinite(deltaY) || deltaY === 0) return clampZoom(current, min, max);
  const safeSensitivity =
    Number.isFinite(sensitivity) && sensitivity > 0
      ? sensitivity
      : DEFAULT_WHEEL_ZOOM_SENSITIVITY;
  const delta = Math.max(-600, Math.min(600, deltaY));
  return clampZoom(current * Math.exp(-delta * safeSensitivity), min, max);
}

/** Scale from the gesture's starting zoom by the ratio of current/start finger distance. */
export function computePinchZoom(
  baseZoom: number,
  startDistance: number,
  currentDistance: number,
  min: number,
  max: number
): number {
  if (
    !Number.isFinite(baseZoom) ||
    !Number.isFinite(startDistance) ||
    !Number.isFinite(currentDistance) ||
    startDistance <= 0 ||
    currentDistance <= 0
  ) {
    return clampZoom(baseZoom, min, max);
  }
  return clampZoom(baseZoom * (currentDistance / startDistance), min, max);
}

/**
 * Pick the backing-store pixel ratio for a canvas preview.
 * Preserves sharp HiDPI output when possible, but caps total backing pixels so
 * high zoom on a large page or a 3x DPR phone cannot allocate an unsafe canvas.
 */
export function computeRenderPixelRatio(
  logicalWidth: number,
  logicalHeight: number,
  preferredDpr: number = 1,
  maxPixels: number = 16_000_000
): number {
  const dpr = Number.isFinite(preferredDpr) && preferredDpr > 0 ? preferredDpr : 1;
  if (
    !Number.isFinite(logicalWidth) ||
    !Number.isFinite(logicalHeight) ||
    logicalWidth <= 0 ||
    logicalHeight <= 0
  ) {
    return 1;
  }
  const cap = Number.isFinite(maxPixels) && maxPixels > 0 ? maxPixels : 16_000_000;
  const area = logicalWidth * logicalHeight;
  if (!(area > 0)) return 1;
  const maxRatio = Math.sqrt(cap / area);
  return Math.max(0.25, Math.min(dpr, maxRatio));
}

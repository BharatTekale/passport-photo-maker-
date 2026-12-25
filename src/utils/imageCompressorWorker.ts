/**
 * Off-Main-Thread Image Compression Web Worker
 *
 * Performs progressive OffscreenCanvas downsampling, WebP/JPEG/AVIF encoding,
 * UPNG 8-bit indexed palette quantization, and Target-KB binary search completely
 * off the UI thread so dragging sliders stays 60 FPS even on 12MP–24MP images.
 */

import UPNG from "upng-js";
import type { CompressFormat, CompressOptions } from "./imageCompressorEngine";

interface WorkerCompressRequest {
  jobId: number;
  blob: Blob;
  options: CompressOptions;
}

interface WorkerCompressResponse {
  jobId: number;
  ok: boolean;
  blob?: Blob;
  width?: number;
  height?: number;
  usedQuality?: number;
  usedColors?: number;
  mimeType?: string;
  extension?: string;
  elapsedMs?: number;
  hitTargetKb?: boolean;
  error?: string;
}

function getFormatMeta(format: CompressFormat): { mime: string; ext: string } {
  switch (format) {
    case "webp":
      return { mime: "image/webp", ext: "webp" };
    case "jpeg":
      return { mime: "image/jpeg", ext: "jpg" };
    case "png":
      return { mime: "image/png", ext: "png" };
    case "avif":
      return { mime: "image/avif", ext: "avif" };
  }
}

function renderResizedOffscreen(
  bitmap: ImageBitmap,
  targetW: number,
  targetH: number,
  flattenWhite: boolean
): OffscreenCanvas {
  const srcW = bitmap.width;
  const srcH = bitmap.height;
  const dstW = Math.max(16, Math.round(targetW));
  const dstH = Math.max(16, Math.round(targetH));

  let curW = srcW;
  let curH = srcH;

  if (curW > dstW * 2 || curH > dstH * 2) {
    let current = new OffscreenCanvas(curW, curH);
    const initCtx = current.getContext("2d");
    if (initCtx) {
      initCtx.drawImage(bitmap, 0, 0, curW, curH);
    }

    while (curW * 0.5 > dstW && curH * 0.5 > dstH) {
      const nextW = Math.max(dstW, Math.round(curW * 0.5));
      const nextH = Math.max(dstH, Math.round(curH * 0.5));
      const step = new OffscreenCanvas(nextW, nextH);
      const stepCtx = step.getContext("2d");
      if (!stepCtx) break;
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = "high";
      stepCtx.drawImage(current, 0, 0, curW, curH, 0, 0, nextW, nextH);
      current = step;
      curW = nextW;
      curH = nextH;
    }

    const finalCanvas = new OffscreenCanvas(dstW, dstH);
    const fCtx = finalCanvas.getContext("2d");
    if (fCtx) {
      if (flattenWhite) {
        fCtx.fillStyle = "#ffffff";
        fCtx.fillRect(0, 0, dstW, dstH);
      }
      fCtx.imageSmoothingEnabled = true;
      fCtx.imageSmoothingQuality = "high";
      fCtx.drawImage(current, 0, 0, curW, curH, 0, 0, dstW, dstH);
    }
    return finalCanvas;
  }

  const canvas = new OffscreenCanvas(dstW, dstH);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    if (flattenWhite) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, dstW, dstH);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, dstW, dstH);
  }
  return canvas;
}

async function encodeOffscreenLossy(
  canvas: OffscreenCanvas,
  mime: string,
  quality01: number
): Promise<Blob> {
  return canvas.convertToBlob({
    type: mime,
    quality: Math.max(0.05, Math.min(1, quality01)),
  });
}

function encodeOffscreenSmartPng(canvas: OffscreenCanvas, colors: number): Blob {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const rgbaCopy = new Uint8Array(imgData.data).buffer;
  const cnum = colors <= 0 ? 0 : Math.max(4, Math.min(256, Math.round(colors)));
  const pngBuffer = UPNG.encode([rgbaCopy], canvas.width, canvas.height, cnum);
  return new Blob([pngBuffer], { type: "image/png" });
}

async function binarySearchOffscreenLossy(
  canvas: OffscreenCanvas,
  mime: string,
  maxBytes: number
): Promise<{ blob: Blob; quality: number; fits: boolean }> {
  const highCheck = await encodeOffscreenLossy(canvas, mime, 0.94);
  if (highCheck.size <= maxBytes) {
    return { blob: highCheck, quality: 94, fits: true };
  }

  let low = 0.14;
  let high = 0.94;
  let bestBlob: Blob | null = null;
  let bestQ = low;

  for (let iter = 0; iter < 8; iter++) {
    const mid = (low + high) * 0.5;
    const candidate = await encodeOffscreenLossy(canvas, mime, mid);
    if (candidate.size <= maxBytes) {
      bestBlob = candidate;
      bestQ = mid;
      low = mid;
    } else {
      high = mid;
    }
  }

  if (bestBlob) {
    return { blob: bestBlob, quality: Math.round(bestQ * 100), fits: true };
  }

  const floorBlob = await encodeOffscreenLossy(canvas, mime, 0.14);
  return { blob: floorBlob, quality: 14, fits: floorBlob.size <= maxBytes };
}

function searchOffscreenPngPalette(
  canvas: OffscreenCanvas,
  maxBytes: number
): { blob: Blob; colors: number; fits: boolean } {
  const paletteSteps = [256, 192, 128, 96, 64, 48, 32, 24, 16];
  let smallestBlob: Blob | null = null;
  let smallestColors = 16;

  for (const colors of paletteSteps) {
    const candidate = encodeOffscreenSmartPng(canvas, colors);
    smallestBlob = candidate;
    smallestColors = colors;
    if (candidate.size <= maxBytes) {
      return { blob: candidate, colors, fits: true };
    }
  }

  return {
    blob: smallestBlob!,
    colors: smallestColors,
    fits: smallestBlob!.size <= maxBytes,
  };
}

self.onmessage = async (event: MessageEvent<WorkerCompressRequest>) => {
  const { jobId, blob, options } = event.data;
  const startedAt = performance.now();
  let bitmap: ImageBitmap | null = null;

  try {
    bitmap = await createImageBitmap(blob);
    const meta = getFormatMeta(options.format);
    const flattenWhite = options.format === "jpeg";

    const srcW = bitmap.width;
    const srcH = bitmap.height;
    const initialW = options.resizeEnabled
      ? Math.max(16, Math.min(8000, Math.round(options.targetWidth || srcW)))
      : srcW;
    const initialH = options.resizeEnabled
      ? Math.max(16, Math.min(8000, Math.round(options.targetHeight || srcH)))
      : srcH;

    if (options.mode === "quality") {
      const canvas = renderResizedOffscreen(bitmap, initialW, initialH, flattenWhite);

      if (options.format === "png") {
        const cnum = options.pngReducePalette ? options.pngColors : 0;
        const outBlob = encodeOffscreenSmartPng(canvas, cnum);
        const resp: WorkerCompressResponse = {
          jobId,
          ok: true,
          blob: outBlob,
          width: canvas.width,
          height: canvas.height,
          usedQuality: 100,
          usedColors: cnum,
          mimeType: meta.mime,
          extension: meta.ext,
          elapsedMs: Math.round(performance.now() - startedAt),
          hitTargetKb: true,
        };
        self.postMessage(resp);
        return;
      }

      const rawQ = Number.isFinite(options.quality) ? options.quality : 80;
      const q = Math.max(5, Math.min(100, rawQ));
      const outBlob = await encodeOffscreenLossy(canvas, meta.mime, q / 100);
      const resp: WorkerCompressResponse = {
        jobId,
        ok: true,
        blob: outBlob,
        width: canvas.width,
        height: canvas.height,
        usedQuality: q,
        mimeType: meta.mime,
        extension: meta.ext,
        elapsedMs: Math.round(performance.now() - startedAt),
        hitTargetKb: true,
      };
      self.postMessage(resp);
      return;
    }

    // Target KB Mode
    const safeTargetKb = Number.isFinite(options.targetKb) && options.targetKb > 0 ? options.targetKb : 200;
    const maxBytes = Math.max(5, safeTargetKb) * 1024;
    let curW = initialW;
    let curH = initialH;
    const maxScaleSteps = options.autoResizeForTarget ? 7 : 1;

    let bestResult: {
      blob: Blob;
      width: number;
      height: number;
      quality: number;
      colors?: number;
      fits: boolean;
    } | null = null;

    const considerBest = (candidate: NonNullable<typeof bestResult>) => {
      if (!bestResult || (candidate.fits && !bestResult.fits)) {
        bestResult = candidate;
        return;
      }
      if (candidate.fits && bestResult.fits) {
        // Both fit under the target KB budget: maximize visual fidelity
        // (quality / palette richness first, then pixel area, then size closer to ceiling).
        const candRichness = candidate.colors ?? candidate.quality;
        const bestRichness = bestResult.colors ?? bestResult.quality;
        const candArea = candidate.width * candidate.height;
        const bestArea = bestResult.width * bestResult.height;
        if (
          candRichness > bestRichness ||
          (candRichness === bestRichness && candArea > bestArea) ||
          (candRichness === bestRichness && candArea === bestArea && candidate.blob.size > bestResult.blob.size)
        ) {
          bestResult = candidate;
        }
        return;
      }
      // Neither fits yet: keep whichever gets closest to the target ceiling.
      if (!candidate.fits && !bestResult.fits && candidate.blob.size < bestResult.blob.size) {
        bestResult = candidate;
      }
    };

    for (let step = 0; step < maxScaleSteps; step++) {
      const canvas = renderResizedOffscreen(bitmap, curW, curH, flattenWhite);

      if (options.format === "png") {
        const attempt = searchOffscreenPngPalette(canvas, maxBytes);
        considerBest({
          blob: attempt.blob,
          width: canvas.width,
          height: canvas.height,
          quality: 100,
          colors: attempt.colors,
          fits: attempt.fits,
        });
        if (attempt.fits) break;
      } else {
        const attempt = await binarySearchOffscreenLossy(canvas, meta.mime, maxBytes);
        considerBest({
          blob: attempt.blob,
          width: canvas.width,
          height: canvas.height,
          quality: attempt.quality,
          fits: attempt.fits,
        });
        if (attempt.fits && curW <= 1400) {
          break;
        }
        if (attempt.fits && (attempt.quality >= 48 || !options.autoResizeForTarget)) {
          break;
        }
      }

      if (Math.min(curW, curH) <= 160) break;
      const scaleFactor = Math.max(0.74, 160 / Math.min(curW, curH));
      const nextW = Math.round(curW * scaleFactor);
      const nextH = Math.round(curH * scaleFactor);
      if (nextW >= curW || nextH >= curH) break;
      curW = nextW;
      curH = nextH;
    }

    const finalRes = bestResult!;
    const resp: WorkerCompressResponse = {
      jobId,
      ok: true,
      blob: finalRes.blob,
      width: finalRes.width,
      height: finalRes.height,
      usedQuality: finalRes.quality,
      usedColors: finalRes.colors,
      mimeType: meta.mime,
      extension: meta.ext,
      elapsedMs: Math.round(performance.now() - startedAt),
      hitTargetKb: finalRes.fits,
    };
    self.postMessage(resp);
  } catch (err: any) {
    const resp: WorkerCompressResponse = {
      jobId,
      ok: false,
      error: err?.message || "Worker compression failed",
    };
    self.postMessage(resp);
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // already closed
      }
    }
  }
};

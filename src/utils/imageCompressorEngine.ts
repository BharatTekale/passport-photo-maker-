/**
 * Client-Side Squoosh-Style Image Compression Engine + Background Worker Coordinator
 *
 * Offloads heavy progressive resizing, WebP/JPEG/AVIF encoding, UPNG indexed PNG
 * quantization, and Target-KB binary search into a dedicated Web Worker with
 * automatic main-thread fallback, plus PDF bundling for cross-studio handoff.
 */

import UPNG from "upng-js";
import { PDFDocument } from "@cantoo/pdf-lib";

export type CompressFormat = "webp" | "jpeg" | "png" | "avif";
export type CompressMode = "quality" | "target-kb";

export interface CompressOptions {
  format: CompressFormat;
  mode: CompressMode;
  /** 1..100 for lossy formats (webp, jpeg, avif) */
  quality: number;
  /** Target size ceiling in KB when mode === "target-kb" */
  targetKb: number;
  /** Allow smart gentle resolution downscaling if needed to reach targetKb cleanly */
  autoResizeForTarget: boolean;
  /** Optional explicit user resize */
  resizeEnabled: boolean;
  targetWidth: number;
  targetHeight: number;
  /** PNG palette reduction (Squoosh "Reduce palette") */
  pngReducePalette: boolean;
  /** 16..256 colors when pngReducePalette is true (0 = lossless full RGBA) */
  pngColors: number;
}

export interface CompressResult {
  blob: Blob;
  objectUrl: string;
  bytes: number;
  width: number;
  height: number;
  usedQuality: number;
  usedColors?: number;
  mimeType: string;
  extension: string;
  elapsedMs: number;
  hitTargetKb: boolean;
}

let cachedAvifSupport: boolean | null = null;

/**
 * Probes whether the user's browser supports native canvas AVIF encoding.
 */
export async function detectAvifEncodeSupport(): Promise<boolean> {
  if (cachedAvifSupport !== null) return cachedAvifSupport;
  try {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 4;
    const ctx = c.getContext("2d");
    if (!ctx) {
      cachedAvifSupport = false;
      return false;
    }
    ctx.fillStyle = "#d97706";
    ctx.fillRect(0, 0, 4, 4);
    const blob = await new Promise<Blob | null>((resolve) =>
      c.toBlob((b) => resolve(b), "image/avif", 0.7)
    );
    cachedAvifSupport = Boolean(blob && blob.type === "image/avif" && blob.size > 0);
  } catch {
    cachedAvifSupport = false;
  }
  return cachedAvifSupport;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb < 100 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function getFormatMeta(format: CompressFormat): { mime: string; ext: string; label: string } {
  switch (format) {
    case "webp":
      return { mime: "image/webp", ext: "webp", label: "WebP" };
    case "jpeg":
      return { mime: "image/jpeg", ext: "jpg", label: "JPEG" };
    case "png":
      return { mime: "image/png", ext: "png", label: "PNG" };
    case "avif":
      return { mime: "image/avif", ext: "avif", label: "AVIF" };
  }
}

/**
 * High-quality multi-step progressive downsampling (main-thread fallback).
 */
function renderResizedCanvas(
  sourceImg: HTMLImageElement,
  targetW: number,
  targetH: number,
  flattenWhite: boolean
): HTMLCanvasElement {
  const srcW = sourceImg.naturalWidth || sourceImg.width;
  const srcH = sourceImg.naturalHeight || sourceImg.height;
  const dstW = Math.max(16, Math.round(targetW));
  const dstH = Math.max(16, Math.round(targetH));

  let currentCanvas = document.createElement("canvas");
  let curW = srcW;
  let curH = srcH;

  if (curW > dstW * 2 || curH > dstH * 2) {
    currentCanvas.width = curW;
    currentCanvas.height = curH;
    const initCtx = currentCanvas.getContext("2d");
    if (initCtx) {
      initCtx.drawImage(sourceImg, 0, 0, curW, curH);
    }

    while (curW * 0.5 > dstW && curH * 0.5 > dstH) {
      const nextW = Math.max(dstW, Math.round(curW * 0.5));
      const nextH = Math.max(dstH, Math.round(curH * 0.5));
      const stepCanvas = document.createElement("canvas");
      stepCanvas.width = nextW;
      stepCanvas.height = nextH;
      const stepCtx = stepCanvas.getContext("2d");
      if (!stepCtx) break;
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = "high";
      stepCtx.drawImage(currentCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH);
      currentCanvas = stepCanvas;
      curW = nextW;
      curH = nextH;
    }

    const finalCanvas = document.createElement("canvas");
    finalCanvas.width = dstW;
    finalCanvas.height = dstH;
    const fCtx = finalCanvas.getContext("2d");
    if (fCtx) {
      if (flattenWhite) {
        fCtx.fillStyle = "#ffffff";
        fCtx.fillRect(0, 0, dstW, dstH);
      }
      fCtx.imageSmoothingEnabled = true;
      fCtx.imageSmoothingQuality = "high";
      fCtx.drawImage(currentCanvas, 0, 0, curW, curH, 0, 0, dstW, dstH);
    }
    return finalCanvas;
  }

  currentCanvas.width = dstW;
  currentCanvas.height = dstH;
  const ctx = currentCanvas.getContext("2d");
  if (ctx) {
    if (flattenWhite) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, dstW, dstH);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(sourceImg, 0, 0, dstW, dstH);
  }
  return currentCanvas;
}

function encodeCanvasLossy(
  canvas: HTMLCanvasElement,
  mime: string,
  quality01: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Browser failed to encode ${mime}`));
          return;
        }
        resolve(blob);
      },
      mime,
      Math.max(0.05, Math.min(1, quality01))
    );
  });
}

function encodeCanvasSmartPng(canvas: HTMLCanvasElement, colors: number): Blob {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const rgbaCopy = new Uint8Array(imgData.data).buffer;
  const cnum = colors <= 0 ? 0 : Math.max(4, Math.min(256, Math.round(colors)));
  const pngBuffer = UPNG.encode([rgbaCopy], canvas.width, canvas.height, cnum);
  return new Blob([pngBuffer], { type: "image/png" });
}

async function binarySearchLossyQuality(
  canvas: HTMLCanvasElement,
  mime: string,
  maxBytes: number
): Promise<{ blob: Blob; quality: number; fits: boolean }> {
  const highCheck = await encodeCanvasLossy(canvas, mime, 0.94);
  if (highCheck.size <= maxBytes) {
    return { blob: highCheck, quality: 94, fits: true };
  }

  let low = 0.14;
  let high = 0.94;
  let bestBlob: Blob | null = null;
  let bestQ = low;

  for (let iter = 0; iter < 8; iter++) {
    const mid = (low + high) * 0.5;
    const candidate = await encodeCanvasLossy(canvas, mime, mid);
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

  const floorBlob = await encodeCanvasLossy(canvas, mime, 0.14);
  return { blob: floorBlob, quality: 14, fits: floorBlob.size <= maxBytes };
}

function searchPngPaletteForTarget(
  canvas: HTMLCanvasElement,
  maxBytes: number
): { blob: Blob; colors: number; fits: boolean } {
  const paletteSteps = [256, 192, 128, 96, 64, 48, 32, 24, 16];
  let smallestBlob: Blob | null = null;
  let smallestColors = 16;

  for (const colors of paletteSteps) {
    const candidate = encodeCanvasSmartPng(canvas, colors);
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

/**
 * Main-thread fallback compression engine (used automatically if OffscreenCanvas Worker is unavailable).
 */
export async function compressImageStudio(
  sourceImg: HTMLImageElement,
  options: CompressOptions
): Promise<CompressResult> {
  const startedAt = performance.now();
  const meta = getFormatMeta(options.format);
  const flattenWhite = options.format === "jpeg";

  const srcW = sourceImg.naturalWidth || sourceImg.width;
  const srcH = sourceImg.naturalHeight || sourceImg.height;
  const initialW = options.resizeEnabled
    ? Math.max(16, Math.min(8000, Math.round(options.targetWidth || srcW)))
    : srcW;
  const initialH = options.resizeEnabled
    ? Math.max(16, Math.min(8000, Math.round(options.targetHeight || srcH)))
    : srcH;

  if (options.mode === "quality") {
    const canvas = renderResizedCanvas(sourceImg, initialW, initialH, flattenWhite);

    if (options.format === "png") {
      const cnum = options.pngReducePalette ? options.pngColors : 0;
      const blob = encodeCanvasSmartPng(canvas, cnum);
      return {
        blob,
        objectUrl: URL.createObjectURL(blob),
        bytes: blob.size,
        width: canvas.width,
        height: canvas.height,
        usedQuality: 100,
        usedColors: cnum,
        mimeType: meta.mime,
        extension: meta.ext,
        elapsedMs: Math.round(performance.now() - startedAt),
        hitTargetKb: true,
      };
    }

    const rawQ = Number.isFinite(options.quality) ? options.quality : 80;
    const q = Math.max(5, Math.min(100, rawQ));
    const blob = await encodeCanvasLossy(canvas, meta.mime, q / 100);
    return {
      blob,
      objectUrl: URL.createObjectURL(blob),
      bytes: blob.size,
      width: canvas.width,
      height: canvas.height,
      usedQuality: q,
      mimeType: meta.mime,
      extension: meta.ext,
      elapsedMs: Math.round(performance.now() - startedAt),
      hitTargetKb: true,
    };
  }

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
    const canvas = renderResizedCanvas(sourceImg, curW, curH, flattenWhite);

    if (options.format === "png") {
      const attempt = searchPngPaletteForTarget(canvas, maxBytes);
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
      const attempt = await binarySearchLossyQuality(canvas, meta.mime, maxBytes);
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
  return {
    blob: finalRes.blob,
    objectUrl: URL.createObjectURL(finalRes.blob),
    bytes: finalRes.blob.size,
    width: finalRes.width,
    height: finalRes.height,
    usedQuality: finalRes.quality,
    usedColors: finalRes.colors,
    mimeType: meta.mime,
    extension: meta.ext,
    elapsedMs: Math.round(performance.now() - startedAt),
    hitTargetKb: finalRes.fits,
  };
}

// =========================================================================
// Background Web Worker Coordinator (zero UI lag during heavy encodes)
// =========================================================================
let sharedWorker: Worker | null = null;
let workerFailed = false;
let nextWorkerJobId = 1;
const pendingWorkerJobs = new Map<
  number,
  {
    resolve: (res: CompressResult) => void;
    reject: (err: Error) => void;
  }
>();

function getOrCreateWorker(): Worker | null {
  if (workerFailed) return null;
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") {
    workerFailed = true;
    return null;
  }
  if (sharedWorker) return sharedWorker;

  try {
    const worker = new Worker(new URL("./imageCompressorWorker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (event: MessageEvent<any>) => {
      const data = event.data;
      const entry = pendingWorkerJobs.get(data.jobId);
      if (!entry) return;
      pendingWorkerJobs.delete(data.jobId);

      if (data.ok && data.blob) {
        entry.resolve({
          blob: data.blob,
          objectUrl: URL.createObjectURL(data.blob),
          bytes: data.blob.size,
          width: data.width,
          height: data.height,
          usedQuality: data.usedQuality,
          usedColors: data.usedColors,
          mimeType: data.mimeType,
          extension: data.extension,
          elapsedMs: data.elapsedMs,
          hitTargetKb: data.hitTargetKb,
        });
      } else {
        entry.reject(new Error(data.error || "Worker failed to encode image"));
      }
    };
    worker.onerror = () => {
      workerFailed = true;
      try {
        worker.terminate();
      } catch {
        // ignore
      }
      if (sharedWorker === worker) {
        sharedWorker = null;
      }
      for (const [, pending] of pendingWorkerJobs) {
        pending.reject(new Error("Compression worker error"));
      }
      pendingWorkerJobs.clear();
    };
    sharedWorker = worker;
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

export function disposeCompressionWorker(): void {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
  for (const [, pending] of pendingWorkerJobs) {
    pending.reject(new Error("Worker disposed"));
  }
  pendingWorkerJobs.clear();
}

function decodeBlobToImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to decode image blob"));
    };
    img.src = url;
  });
}

/**
 * Compresses any image Blob using the background Web Worker, seamlessly falling
 * back to the main-thread canvas engine if OffscreenCanvas/Worker fails.
 */
export async function compressImageBlob(
  sourceBlob: Blob,
  options: CompressOptions
): Promise<CompressResult> {
  const worker = getOrCreateWorker();
  if (worker) {
    try {
      const jobId = nextWorkerJobId++;
      return await new Promise<CompressResult>((resolve, reject) => {
        const timeoutId = globalThis.setTimeout(() => {
          if (pendingWorkerJobs.delete(jobId)) {
            if (sharedWorker === worker) {
              try {
                sharedWorker.terminate();
              } catch {
                // ignore
              }
              sharedWorker = null;
            }
            reject(new Error("Compression worker timed out"));
          }
        }, 30_000);
        pendingWorkerJobs.set(jobId, {
          resolve: (res) => {
            globalThis.clearTimeout(timeoutId);
            resolve(res);
          },
          reject: (err) => {
            globalThis.clearTimeout(timeoutId);
            reject(err);
          },
        });
        worker.postMessage({ jobId, blob: sourceBlob, options });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/disposed|timed out/i.test(msg)) {
        throw err instanceof Error ? err : new Error(msg);
      }
      // Fallback transparently to main-thread canvas engine for worker init/runtime issues
    }
  }

  const img = await decodeBlobToImage(sourceBlob);
  return compressImageStudio(img, options);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read compressed image"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Converts one or more compressed image Blobs into a crisp print-ready PDF File
 * so it can open immediately inside Secure PDF Studio.
 */
export async function buildPdfFileFromImages(
  items: Array<{ name: string; blob: Blob }>,
  pdfFileName: string
): Promise<File> {
  const pdf = await PDFDocument.create();

  for (const item of items) {
    let embedBytes: Uint8Array;
    let isPng = item.blob.type === "image/png";

    if (item.blob.type === "image/jpeg" || item.blob.type === "image/png") {
      embedBytes = new Uint8Array(await item.blob.arrayBuffer());
    } else {
      // WebP / AVIF -> transcode cleanly to high-quality JPEG (or PNG if needed) for universal PDF embedding
      const img = await decodeBlobToImage(item.blob);
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      const jpgBlob = await encodeCanvasLossy(canvas, "image/jpeg", 0.92);
      embedBytes = new Uint8Array(await jpgBlob.arrayBuffer());
      isPng = false;
    }

    const embedded = isPng ? await pdf.embedPng(embedBytes) : await pdf.embedJpg(embedBytes);
    // Fit nicely inside A4 portrait or landscape based on image orientation (72 pt/in)
    const isLandscape = embedded.width > embedded.height;
    const pageW = isLandscape ? 841.89 : 595.28;
    const pageH = isLandscape ? 595.28 : 841.89;
    const margin = 24;
    const maxW = pageW - margin * 2;
    const maxH = pageH - margin * 2;
    const scale = Math.min(maxW / embedded.width, maxH / embedded.height);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;

    const page = pdf.addPage([pageW, pageH]);
    page.drawImage(embedded, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  if (pdf.getPageCount() === 0) {
    throw new Error("Could not embed any images into PDF. Check that the source images are valid.");
  }

  const pdfBytes = await pdf.save();
  return new File([pdfBytes as BlobPart], pdfFileName, { type: "application/pdf" });
}

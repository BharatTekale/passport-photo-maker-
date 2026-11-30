import { PDFDocument, degrees } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import JSZip from "jszip";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface MergePdfInput {
  id: string;
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  sizeBytes: number;
  password?: string;
}

export interface PageRangeResult {
  pages: number[];
  error: string | null;
}

export interface CompressPdfOptions {
  mode: "extreme" | "balanced" | "high" | "target-kb";
  targetKb?: number;
  grayscale?: boolean;
  password?: string;
  onProgress?: (pct: number, status: string) => void;
}

export interface CompressPdfResult {
  bytes: Uint8Array;
  originalSize: number;
  compressedSize: number;
  savedPercent: number;
  pageCount: number;
  usedDpi: number;
  usedQuality: number;
  hitTarget: boolean;
  methodNote: string;
}

export interface ImageToPdfItem {
  id: string;
  name: string;
  dataUrl: string;
  rotation: number;
  width: number;
  height: number;
}

export interface ImageToPdfOptions {
  pageSize: "a4" | "letter" | "fit";
  orientation: "portrait" | "landscape" | "auto";
  marginMm: number;
  enhanceDocument: boolean;
  grayscale: boolean;
  quality: number;
}

export interface PdfToImageOptions {
  format: "jpeg" | "png";
  dpi: number;
  quality: number;
  pageRange?: string;
  password?: string;
  onProgress?: (pct: number, status: string) => void;
}

export interface ExtractedPdfImage {
  pageNumber: number;
  filename: string;
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface OrganizePageOp {
  originalPageIndex: number;
  rotationDelta: number;
}

export interface ProtectPdfOptions {
  userPassword: string;
  ownerPassword?: string;
  algorithm: "AES-256" | "AES-128";
  allowPrint: boolean;
  allowCopy: boolean;
  allowModify: boolean;
  currentPassword?: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

/**
 * Safely embeds any browser-supported image data URL (PNG, JPEG, WebP, AVIF, GIF, BMP, SVG)
 * into a pdf-lib PDFDocument. Checks real file magic bytes first (protecting against renamed
 * files) and falls back to offscreen canvas PNG transcoding for non-PNG/JPEG formats.
 */
export async function embedAnyDataUrlInPdf(pdfDoc: PDFDocument, dataUrl: string) {
  if (!dataUrl || !dataUrl.startsWith("data:")) return null;
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return null;

  const header = dataUrl.slice(0, commaIdx).toLowerCase();
  const rawB64 = dataUrl.slice(commaIdx + 1);
  const decodeBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  if (rawB64) {
    try {
      const bytes = decodeBase64(rawB64);
      const isPngMagic =
        bytes.length >= 4 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47;
      const isJpgMagic =
        bytes.length >= 3 &&
        bytes[0] === 0xff &&
        bytes[1] === 0xd8 &&
        bytes[2] === 0xff;

      if (isPngMagic || (!isJpgMagic && header.startsWith("data:image/png"))) {
        return await pdfDoc.embedPng(bytes);
      }
      if (isJpgMagic || header.startsWith("data:image/jpeg") || header.startsWith("data:image/jpg")) {
        return await pdfDoc.embedJpg(bytes);
      }
    } catch {
      // Fall through to offscreen canvas PNG transcoding
    }
  }

  if (typeof Image === "undefined" || typeof document === "undefined") return null;

  const pngDataUrl = await new Promise<string | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = Math.max(1, img.naturalWidth || img.width);
        const h = Math.max(1, img.naturalHeight || img.height);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });

  if (!pngDataUrl) return null;
  const pngB64 = pngDataUrl.split(",")[1];
  if (!pngB64) return null;
  return await pdfDoc.embedPng(decodeBase64(pngB64));
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function downloadPdfBytes(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  downloadBlob(blob, filename.endsWith(".pdf") ? filename : `${filename}.pdf`);
}

export async function inspectPdfBytes(
  bytes: Uint8Array,
  password?: string
): Promise<{ pageCount: number; isEncrypted: boolean }> {
  let doc: any = null;
  try {
    doc = await pdfjsLib.getDocument({
      data: bytes.slice(0),
      password: password || undefined,
    }).promise;
    return { pageCount: doc.numPages, isEncrypted: Boolean(password) };
  } catch (err: any) {
    if (err?.name === "PasswordException") {
      return { pageCount: 0, isEncrypted: true };
    }
    throw err;
  } finally {
    if (doc) {
      try {
        await doc.cleanup();
        await doc.destroy();
      } catch {
        // ignore
      }
    }
  }
}

export async function renderPdfThumbnails(
  bytes: Uint8Array,
  maxThumbWidth = 180,
  password?: string,
  maxPages = 120
): Promise<{ pageNumber: number; dataUrl: string; width: number; height: number }[]> {
  let doc: any = null;
  try {
    doc = await pdfjsLib.getDocument({
      data: bytes.slice(0),
      password: password || undefined,
    }).promise;

    const count = Math.min(doc.numPages, maxPages);
    const results: { pageNumber: number; dataUrl: string; width: number; height: number }[] = [];

    for (let p = 1; p <= count; p++) {
      const page = await doc.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const scale = Math.min(1.1, Math.max(0.2, maxThumbWidth / Math.max(baseVp.width, 1)));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        results.push({
          pageNumber: p,
          dataUrl: canvas.toDataURL("image/jpeg", 0.72),
          width: baseVp.width,
          height: baseVp.height,
        });
      }
    }
    return results;
  } finally {
    if (doc) {
      try {
        await doc.cleanup();
        await doc.destroy();
      } catch {
        // ignore
      }
    }
  }
}

export function parsePageRange(rangeStr: string, totalPages: number): PageRangeResult {
  const trimmed = rangeStr.trim();
  if (!trimmed) {
    return { pages: Array.from({ length: totalPages }, (_, i) => i + 1), error: null };
  }

  const pageSet = new Set<number>();
  const tokens = trimmed.split(",").map((t) => t.trim()).filter(Boolean);

  for (const token of tokens) {
    if (token.includes("-")) {
      const parts = token.split("-").map((p) => p.trim());
      if (parts.length !== 2) {
        return { pages: [], error: `Invalid range "${token}". Use format like 1-3, 5.` };
      }
      const start = parseInt(parts[0], 10);
      const end = parseInt(parts[1], 10);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < 1) {
        return { pages: [], error: `Invalid numbers in "${token}".` };
      }
      if (start > totalPages || end > totalPages) {
        return { pages: [], error: `Range "${token}" exceeds total pages (${totalPages}).` };
      }
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let i = lo; i <= hi; i++) pageSet.add(i);
    } else {
      const num = parseInt(token, 10);
      if (!Number.isFinite(num) || num < 1 || num > totalPages) {
        return { pages: [], error: `Page "${token}" is out of range (1–${totalPages}).` };
      }
      pageSet.add(num);
    }
  }

  const pages = Array.from(pageSet).sort((a, b) => a - b);
  return pages.length ? { pages, error: null } : { pages: [], error: "No valid pages selected." };
}

export async function mergePdfFiles(
  inputs: MergePdfInput[]
): Promise<{ bytes: Uint8Array; totalPages: number }> {
  if (inputs.length < 2) {
    throw new Error("Please add at least 2 PDF files to merge.");
  }

  const merged = await PDFDocument.create();
  let totalPages = 0;

  for (const item of inputs) {
    const srcDoc = await PDFDocument.load(item.bytes, {
      ignoreEncryption: !item.password,
      password: item.password || undefined,
    });
    const copied = await merged.copyPages(srcDoc, srcDoc.getPageIndices());
    for (const page of copied) {
      merged.addPage(page);
      totalPages++;
    }
  }

  const bytes = await merged.save({ useObjectStreams: true });
  return { bytes, totalPages };
}

export async function splitPdfDocument(
  bytes: Uint8Array,
  mode: "extract" | "every-n" | "burst",
  options: {
    selectedPages?: number[];
    chunkSize?: number;
    baseName?: string;
    password?: string;
  }
): Promise<{ blob: Blob; filename: string; fileCount: number; pageCount: number }> {
  const srcDoc = await PDFDocument.load(bytes, {
    ignoreEncryption: !options.password,
    password: options.password || undefined,
  });
  const total = srcDoc.getPageCount();
  const safeBase = (options.baseName || "document").replace(/\.pdf$/i, "").replace(/[^\w.-]+/g, "_");

  if (mode === "extract") {
    const pages = (options.selectedPages || []).filter((p) => p >= 1 && p <= total);
    if (pages.length === 0) throw new Error("Select at least one page to extract.");
    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(srcDoc, pages.map((p) => p - 1));
    copied.forEach((p) => outDoc.addPage(p));
    const outBytes = await outDoc.save({ useObjectStreams: true });
    return {
      blob: new Blob([outBytes as BlobPart], { type: "application/pdf" }),
      filename: `${safeBase}_pages_${pages[0]}-${pages[pages.length - 1]}.pdf`,
      fileCount: 1,
      pageCount: pages.length,
    };
  }

  const zip = new JSZip();
  const step = mode === "burst" ? 1 : Math.max(1, Math.min(total, options.chunkSize || 1));
  let fileCount = 0;

  for (let start = 0; start < total; start += step) {
    const end = Math.min(total, start + step);
    const outDoc = await PDFDocument.create();
    const idxs: number[] = [];
    for (let i = start; i < end; i++) idxs.push(i);
    const copied = await outDoc.copyPages(srcDoc, idxs);
    copied.forEach((p) => outDoc.addPage(p));
    const chunkBytes = await outDoc.save({ useObjectStreams: true });
    const label =
      step === 1
        ? `${safeBase}_page_${String(start + 1).padStart(3, "0")}.pdf`
        : `${safeBase}_pages_${start + 1}-${end}.pdf`;
    zip.file(label, chunkBytes);
    fileCount++;
  }

  const zipBlob = await zip.generateAsync({ type: "blob" });
  return {
    blob: zipBlob,
    filename: `${safeBase}_split_${fileCount}_files.zip`,
    fileCount,
    pageCount: total,
  };
}

async function rasterRebuildPdf(
  pdfJsDoc: any,
  dpi: number,
  jpegQuality: number,
  grayscale: boolean,
  onPageDone?: (pageIdx: number, total: number) => void
): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();
  const numPages = pdfJsDoc.numPages;
  const scale = dpi / 72;

  for (let p = 1; p <= numPages; p++) {
    const page = await pdfJsDoc.getPage(p);
    const origVp = page.getViewport({ scale: 1 });
    const renderVp = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(renderVp.width));
    canvas.height = Math.max(1, Math.round(renderVp.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: renderVp }).promise;

    if (grayscale) {
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const lum = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
        const boosted = lum > 225 ? 255 : lum < 45 ? 0 : lum;
        d[i] = boosted;
        d[i + 1] = boosted;
        d[i + 2] = boosted;
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const dataUrl = canvas.toDataURL("image/jpeg", jpegQuality);
    const base64 = dataUrl.split(",")[1];
    const jpgBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const embedded = await outDoc.embedJpg(jpgBytes);
    const outPage = outDoc.addPage([origVp.width, origVp.height]);
    outPage.drawImage(embedded, { x: 0, y: 0, width: origVp.width, height: origVp.height });
    onPageDone?.(p, numPages);
  }

  return await outDoc.save({ useObjectStreams: true });
}

export async function compressPdfDocument(
  bytes: Uint8Array,
  options: CompressPdfOptions
): Promise<CompressPdfResult> {
  const originalSize = bytes.byteLength;
  const grayscale = Boolean(options.grayscale);
  options.onProgress?.(5, "Inspecting PDF structure...");

  let pdfJsDoc: any = null;
  try {
    pdfJsDoc = await pdfjsLib.getDocument({
      data: bytes.slice(0),
      password: options.password || undefined,
    }).promise;
    const pageCount = pdfJsDoc.numPages;

    let losslessBytes: Uint8Array | null = null;
    if (!grayscale) {
      try {
        const loaded = await PDFDocument.load(bytes, {
          ignoreEncryption: !options.password,
          password: options.password || undefined,
        });
        losslessBytes = await loaded.save({ useObjectStreams: true });
      } catch {
        losslessBytes = null;
      }
    }

    const targetBytes =
      options.mode === "target-kb" && options.targetKb
        ? Math.max(15 * 1024, Math.round(options.targetKb * 1024 * 0.985))
        : null;

    if (targetBytes && losslessBytes && losslessBytes.byteLength <= targetBytes) {
      options.onProgress?.(100, "Fits target size with lossless stream compression.");
      return {
        bytes: losslessBytes,
        originalSize,
        compressedSize: losslessBytes.byteLength,
        savedPercent: Math.max(0, ((originalSize - losslessBytes.byteLength) / originalSize) * 100),
        pageCount,
        usedDpi: 300,
        usedQuality: 100,
        hitTarget: true,
        methodNote: "Lossless stream optimization (vector text preserved)",
      };
    }

    if (options.mode !== "target-kb") {
      const cfg =
        options.mode === "extreme"
          ? { dpi: 96, quality: 0.52, label: "Maximum Compression (96 DPI)" }
          : options.mode === "balanced"
          ? { dpi: 144, quality: 0.72, label: "Balanced Office Quality (144 DPI)" }
          : { dpi: 185, quality: 0.85, label: "High Clarity Print-Safe (185 DPI)" };

      const compressed = await rasterRebuildPdf(pdfJsDoc, cfg.dpi, cfg.quality, grayscale, (p, tot) => {
        options.onProgress?.(15 + Math.round((p / tot) * 80), `Optimizing page ${p} of ${tot}...`);
      });

      let bestBytes = compressed;
      let note = cfg.label + (grayscale ? " · Grayscale" : "");
      if (!grayscale && losslessBytes && losslessBytes.byteLength < bestBytes.byteLength) {
        bestBytes = losslessBytes;
        note = "Lossless stream optimization (smaller than re-encoding)";
      } else if (!grayscale && originalSize < bestBytes.byteLength) {
        bestBytes = bytes;
        note = "Original PDF is already maximally compressed";
      }

      options.onProgress?.(100, "Compression complete.");
      return {
        bytes: bestBytes,
        originalSize,
        compressedSize: bestBytes.byteLength,
        savedPercent: Math.max(0, ((originalSize - bestBytes.byteLength) / originalSize) * 100),
        pageCount,
        usedDpi: cfg.dpi,
        usedQuality: Math.round(cfg.quality * 100),
        hitTarget: true,
        methodNote: note,
      };
    }

    const target = targetBytes!;
    const kbPerPage = target / 1024 / Math.max(1, pageCount);
    const candidates: Array<{ dpi: number; quality: number }> =
      kbPerPage >= 180
        ? [
            { dpi: 180, quality: 0.84 },
            { dpi: 150, quality: 0.75 },
            { dpi: 130, quality: 0.65 },
            { dpi: 110, quality: 0.55 },
            { dpi: 92, quality: 0.45 },
            { dpi: 76, quality: 0.36 },
          ]
        : kbPerPage >= 80
        ? [
            { dpi: 150, quality: 0.76 },
            { dpi: 130, quality: 0.64 },
            { dpi: 110, quality: 0.54 },
            { dpi: 96, quality: 0.44 },
            { dpi: 80, quality: 0.36 },
            { dpi: 68, quality: 0.30 },
          ]
        : [
            { dpi: 120, quality: 0.62 },
            { dpi: 100, quality: 0.50 },
            { dpi: 86, quality: 0.42 },
            { dpi: 72, quality: 0.34 },
            { dpi: 62, quality: 0.28 },
            { dpi: 54, quality: 0.24 },
          ];

    let bestUnderTarget: { bytes: Uint8Array; dpi: number; quality: number } | null = null;
    let smallestOverall: { bytes: Uint8Array; dpi: number; quality: number } | null = null;

    for (let idx = 0; idx < candidates.length; idx++) {
      const c = candidates[idx];
      options.onProgress?.(
        10 + Math.round((idx / candidates.length) * 80),
        `Pass ${idx + 1}/${candidates.length}: ${c.dpi} DPI @ ${Math.round(c.quality * 100)}% quality...`
      );
      const attempt = await rasterRebuildPdf(pdfJsDoc, c.dpi, c.quality, grayscale);
      if (!smallestOverall || attempt.byteLength < smallestOverall.bytes.byteLength) {
        smallestOverall = { bytes: attempt, dpi: c.dpi, quality: c.quality };
      }
      if (attempt.byteLength <= target) {
        bestUnderTarget = { bytes: attempt, dpi: c.dpi, quality: c.quality };
        break;
      }
    }

    const winner = bestUnderTarget || smallestOverall!;
    const hitTarget = winner.bytes.byteLength <= target;
    options.onProgress?.(100, hitTarget ? "Target KB achieved." : "Reached minimum readable floor.");

    return {
      bytes: winner.bytes,
      originalSize,
      compressedSize: winner.bytes.byteLength,
      savedPercent: Math.max(0, ((originalSize - winner.bytes.byteLength) / originalSize) * 100),
      pageCount,
      usedDpi: winner.dpi,
      usedQuality: Math.round(winner.quality * 100),
      hitTarget,
      methodNote: hitTarget
        ? `Adaptive ${winner.dpi} DPI @ ${Math.round(winner.quality * 100)}% quality${grayscale ? " · Grayscale" : ""}`
        : `Minimum readable floor (${winner.dpi} DPI). Enable Grayscale or split pages for a tighter limit.`,
    };
  } finally {
    if (pdfJsDoc) {
      try {
        await pdfJsDoc.cleanup();
        await pdfJsDoc.destroy();
      } catch {
        // ignore
      }
    }
  }
}

export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image."));
    img.src = src;
  });
}

async function prepareImageBytesForPdf(
  item: ImageToPdfItem,
  enhanceDocument: boolean,
  grayscale: boolean,
  quality: number
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const img = await loadHtmlImage(item.dataUrl);
  const rot = ((item.rotation % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;

  const maxDim = 2400;
  let drawW = img.naturalWidth;
  let drawH = img.naturalHeight;
  if (Math.max(drawW, drawH) > maxDim) {
    const ratio = maxDim / Math.max(drawW, drawH);
    drawW = Math.round(drawW * ratio);
    drawH = Math.round(drawH * ratio);
  }

  const outW = swap ? drawH : drawW;
  const outH = swap ? drawW : drawH;
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable.");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  if (enhanceDocument || grayscale) {
    const imgData = ctx.getImageData(0, 0, outW, outH);
    const d = imgData.data;
    let whitePoint = 245;
    if (enhanceDocument) {
      const hist = new Uint32Array(256);
      const step = Math.max(1, Math.floor((outW * outH) / 40000));
      let sampleCount = 0;
      for (let i = 0; i < d.length; i += 4 * step) {
        const lum = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
        hist[lum]++;
        sampleCount++;
      }
      let acc = 0;
      const target92 = sampleCount * 0.92;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= target92) {
          whitePoint = Math.max(165, Math.min(248, v));
          break;
        }
      }
    }

    const gain = enhanceDocument ? 255 / whitePoint : 1;
    const contrast = enhanceDocument ? 1.18 : 1;

    for (let i = 0; i < d.length; i += 4) {
      let r = d[i];
      let g = d[i + 1];
      let b = d[i + 2];

      if (enhanceDocument) {
        r = Math.min(255, Math.max(0, (r * gain - 128) * contrast + 128));
        g = Math.min(255, Math.max(0, (g * gain - 128) * contrast + 128));
        b = Math.min(255, Math.max(0, (b * gain - 128) * contrast + 128));
      }

      if (grayscale) {
        const lum = Math.round(r * 0.299 + g * 0.587 + b * 0.114);
        const crisp = enhanceDocument ? (lum > 225 ? 255 : lum < 45 ? 0 : lum) : lum;
        r = crisp;
        g = crisp;
        b = crisp;
      }

      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  const base64 = dataUrl.split(",")[1];
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return { bytes, width: outW, height: outH };
}

export async function imagesToPdf(
  items: ImageToPdfItem[],
  options: ImageToPdfOptions
): Promise<Uint8Array> {
  if (items.length === 0) throw new Error("Add at least one image.");

  const doc = await PDFDocument.create();
  const ptPerMm = 72 / 25.4;
  const marginPt = Math.max(0, options.marginMm) * ptPerMm;

  for (const item of items) {
    const prepared = await prepareImageBytesForPdf(
      item,
      options.enhanceDocument,
      options.grayscale,
      options.quality
    );
    const embedded = await doc.embedJpg(prepared.bytes);

    let pageW: number;
    let pageH: number;

    if (options.pageSize === "fit") {
      pageW = (prepared.width / 150) * 72 + marginPt * 2;
      pageH = (prepared.height / 150) * 72 + marginPt * 2;
    } else {
      const baseW = options.pageSize === "a4" ? 210 * ptPerMm : 215.9 * ptPerMm;
      const baseH = options.pageSize === "a4" ? 297 * ptPerMm : 279.4 * ptPerMm;
      const isLandscape =
        options.orientation === "landscape" ||
        (options.orientation === "auto" && prepared.width > prepared.height * 1.05);
      pageW = isLandscape ? baseH : baseW;
      pageH = isLandscape ? baseW : baseH;
    }

    const page = doc.addPage([pageW, pageH]);
    const availW = Math.max(20, pageW - marginPt * 2);
    const availH = Math.max(20, pageH - marginPt * 2);
    const scale = Math.min(availW / prepared.width, availH / prepared.height);
    const drawW = prepared.width * scale;
    const drawH = prepared.height * scale;

    page.drawImage(embedded, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  return await doc.save({ useObjectStreams: true });
}

export async function pdfToImages(
  bytes: Uint8Array,
  options: PdfToImageOptions
): Promise<ExtractedPdfImage[]> {
  let doc: any = null;
  try {
    doc = await pdfjsLib.getDocument({
      data: bytes.slice(0),
      password: options.password || undefined,
    }).promise;

    const range = parsePageRange(options.pageRange || "", doc.numPages);
    if (range.error) throw new Error(range.error);

    const scale = options.dpi / 72;
    const mime = options.format === "png" ? "image/png" : "image/jpeg";
    const ext = options.format === "png" ? "png" : "jpg";
    const results: ExtractedPdfImage[] = [];

    for (let idx = 0; idx < range.pages.length; idx++) {
      const pNum = range.pages[idx];
      options.onProgress?.(
        Math.round(((idx + 0.3) / range.pages.length) * 100),
        `Rendering page ${pNum} (${idx + 1}/${range.pages.length}) at ${options.dpi} DPI...`
      );
      const page = await doc.getPage(pNum);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      const blob: Blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Image encode failed"))),
          mime,
          options.format === "jpeg" ? options.quality : undefined
        );
      });

      results.push({
        pageNumber: pNum,
        filename: `page_${String(pNum).padStart(3, "0")}.${ext}`,
        blob,
        previewUrl: URL.createObjectURL(blob),
        width: canvas.width,
        height: canvas.height,
        sizeBytes: blob.size,
      });
    }

    options.onProgress?.(100, `Extracted ${results.length} image(s).`);
    return results;
  } finally {
    if (doc) {
      try {
        await doc.cleanup();
        await doc.destroy();
      } catch {
        // ignore
      }
    }
  }
}

export async function bundleImagesAsZip(
  images: ExtractedPdfImage[],
  baseName = "pdf_images"
): Promise<void> {
  const zip = new JSZip();
  for (const img of images) {
    zip.file(img.filename, img.blob);
  }
  const zipBlob = await zip.generateAsync({ type: "blob" });
  const safeBase = baseName.replace(/\.pdf$/i, "").replace(/[^\w.-]+/g, "_");
  downloadBlob(zipBlob, `${safeBase}_${images.length}_pages.zip`);
}

export async function organizePdfPages(
  bytes: Uint8Array,
  operations: OrganizePageOp[],
  password?: string
): Promise<Uint8Array> {
  if (operations.length === 0) {
    throw new Error("At least one page must remain in the PDF.");
  }

  const srcDoc = await PDFDocument.load(bytes, {
    ignoreEncryption: !password,
    password: password || undefined,
  });
  const outDoc = await PDFDocument.create();

  for (const op of operations) {
    const [copied] = await outDoc.copyPages(srcDoc, [op.originalPageIndex]);
    if (op.rotationDelta !== 0) {
      const currentAngle = copied.getRotation().angle || 0;
      const nextAngle = (((currentAngle + op.rotationDelta) % 360) + 360) % 360;
      copied.setRotation(degrees(nextAngle));
    }
    outDoc.addPage(copied);
  }

  return await outDoc.save({ useObjectStreams: true });
}

export async function protectPdfDocument(
  bytes: Uint8Array,
  options: ProtectPdfOptions
): Promise<Uint8Array> {
  if (!options.userPassword.trim()) {
    throw new Error("Please enter a password to lock this PDF.");
  }

  const doc = await PDFDocument.load(bytes, {
    ignoreEncryption: !options.currentPassword,
    password: options.currentPassword || undefined,
  });

  doc.encrypt({
    userPassword: options.userPassword,
    ownerPassword: options.ownerPassword?.trim() || `${options.userPassword}#owner`,
    algorithm: options.algorithm,
    permissions: {
      printing: options.allowPrint ? "highResolution" : false,
      copying: options.allowCopy,
      modifying: options.allowModify,
      annotating: options.allowModify,
      fillingForms: options.allowModify,
      documentAssembly: options.allowModify,
      contentAccessibility: options.allowCopy,
    },
  });

  return await doc.save();
}

export async function unlockPdfDocument(
  bytes: Uint8Array,
  password: string,
  onProgress?: (pct: number, status: string) => void
): Promise<{ bytes: Uint8Array; mode: "vector" | "rebuilt"; pageCount: number }> {
  if (!password) {
    throw new Error("Please enter the current PDF password to unlock.");
  }

  onProgress?.(20, "Verifying password...");

  let pdfJsDoc: any = null;
  try {
    pdfJsDoc = await pdfjsLib.getDocument({
      data: bytes.slice(0),
      password,
    }).promise;
  } catch (err: any) {
    if (err?.name === "PasswordException") {
      throw new Error("Incorrect PDF password. Please check and try again.");
    }
    throw new Error("Could not open this PDF file.");
  }

  const pageCount = pdfJsDoc.numPages;

  try {
    onProgress?.(55, "Decrypting vector PDF cleanly...");
    const srcDoc = await PDFDocument.load(bytes, { password });
    const cleanDoc = await PDFDocument.create();
    const copied = await cleanDoc.copyPages(srcDoc, srcDoc.getPageIndices());
    copied.forEach((p) => cleanDoc.addPage(p));
    const unlockedBytes = await cleanDoc.save({ useObjectStreams: true });
    onProgress?.(100, "Unlocked cleanly (vector text preserved).");
    try {
      await pdfJsDoc.cleanup();
      await pdfJsDoc.destroy();
    } catch {
      // ignore
    }
    return { bytes: unlockedBytes, mode: "vector", pageCount };
  } catch {
    try {
      onProgress?.(60, "Rebuilding unlocked high-DPI PDF...");
      const rebuilt = await rasterRebuildPdf(pdfJsDoc, 220, 0.92, false, (p, tot) => {
        onProgress?.(60 + Math.round((p / tot) * 35), `Unlocking page ${p} of ${tot}...`);
      });
      onProgress?.(100, "Unlocked PDF ready.");
      return { bytes: rebuilt, mode: "rebuilt", pageCount };
    } finally {
      try {
        await pdfJsDoc.cleanup();
        await pdfJsDoc.destroy();
      } catch {
        // ignore
      }
    }
  }
}

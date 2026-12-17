/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont } from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import { urlOrDataToBlob, blobToDataUrl } from "./blobMemoryPool";

export type OcrLanguage = "eng+hin" | "eng" | "hin";
export type OcrMode = "offline" | "ai-hd";

export interface OcrResult {
  text: string;
  engine: OcrMode;
  confidence?: number;
}

export interface OcrRunOptions {
  signal?: AbortSignal;
  onProgress?: (pct: number, status: string) => void;
}

// Reusable Tesseract worker pool (3x–4x faster across multi-page batches)
type TesseractWorkerInstance = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;
let cachedWorker: TesseractWorkerInstance | null = null;
let cachedWorkerLang: OcrLanguage | null = null;
let workerInitPromise: Promise<TesseractWorkerInstance> | null = null;
let workerInitLang: OcrLanguage | null = null;
let activeProgressCb: ((pct: number, status: string) => void) | null = null;

async function getOrCreateTesseractWorker(
  language: OcrLanguage,
  onProgress?: (pct: number, status: string) => void
): Promise<TesseractWorkerInstance> {
  activeProgressCb = onProgress || null;
  if (cachedWorker && cachedWorkerLang === language) {
    return cachedWorker;
  }
  if (workerInitPromise && workerInitLang === language) {
    return workerInitPromise;
  }

  // Wait for any in-flight initialization of a different language before tearing it down
  if (workerInitPromise) {
    try {
      const prev = await workerInitPromise;
      await prev.terminate();
    } catch {
      // ignore
    }
    cachedWorker = null;
    cachedWorkerLang = null;
    workerInitPromise = null;
    workerInitLang = null;
  }

  if (cachedWorker) {
    const old = cachedWorker;
    cachedWorker = null;
    cachedWorkerLang = null;
    try {
      await old.terminate();
    } catch {
      // ignore
    }
  }

  workerInitLang = language;
  const initPromise = (async () => {
    const { createWorker } = await import("tesseract.js");
    const worker = await createWorker(language, 1, {
      logger: (m) => {
        if (typeof m.progress === "number" && activeProgressCb) {
          const pct = Math.max(5, Math.min(98, Math.round(m.progress * 100)));
          const label =
            m.status === "loading tesseract core"
              ? "Loading offline OCR core..."
              : m.status === "loading language traineddata"
              ? `Downloading & caching ${language.toUpperCase()} language pack...`
              : m.status === "recognizing text"
              ? "Reading text offline..."
              : "Preparing OCR...";
          activeProgressCb(pct, label);
        }
      },
    });
    cachedWorker = worker;
    cachedWorkerLang = language;
    return worker;
  })();

  workerInitPromise = initPromise;
  try {
    return await initPromise;
  } finally {
    if (workerInitPromise === initPromise) {
      workerInitPromise = null;
      workerInitLang = null;
    }
  }
}

export async function terminateOcrWorkerPool(): Promise<void> {
  activeProgressCb = null;
  const inflight = workerInitPromise;
  workerInitPromise = null;
  workerInitLang = null;
  if (cachedWorker) {
    const w = cachedWorker;
    cachedWorker = null;
    cachedWorkerLang = null;
    try {
      await w.terminate();
    } catch {
      // ignore
    }
  }
  if (inflight) {
    try {
      const w = await inflight;
      await w.terminate();
    } catch {
      // ignore
    }
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("OCR cancelled by operator.", "AbortError");
  }
}

/**
 * Runs 100% offline browser OCR inside a reusable Tesseract.js Web Worker.
 * Supports English, Hindi (Devanagari), or combined Hindi+English, plus AbortSignal cancellation.
 */
export async function runOfflineOcr(
  imageDataUrl: string,
  language: OcrLanguage = "eng+hin",
  onProgressOrOptions?: ((pct: number, status: string) => void) | OcrRunOptions
): Promise<OcrResult> {
  const opts: OcrRunOptions =
    typeof onProgressOrOptions === "function"
      ? { onProgress: onProgressOrOptions }
      : onProgressOrOptions || {};

  throwIfAborted(opts.signal);
  opts.onProgress?.(5, "Starting offline OCR worker...");

  const onAbort = () => {
    void terminateOcrWorkerPool();
  };
  opts.signal?.addEventListener("abort", onAbort, { once: true });

  let worker: TesseractWorkerInstance;
  try {
    worker = await getOrCreateTesseractWorker(language, opts.onProgress);
    throwIfAborted(opts.signal);
    const res = await worker.recognize(imageDataUrl);
    throwIfAborted(opts.signal);
    opts.onProgress?.(100, "Done");
    return {
      text: (res.data.text || "").trim(),
      engine: "offline",
      confidence: typeof res.data.confidence === "number" ? Math.round(res.data.confidence) : undefined,
    };
  } catch (err) {
    if (opts.signal?.aborted) {
      throw new DOMException("OCR cancelled by operator.", "AbortError");
    }
    throw err;
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
    activeProgressCb = null;
  }
}

/**
 * Runs AI HD OCR via our server-side /api/gemini/ocr proxy (gemini-4-hydrogen)
 * for high-accuracy Hindi Devanagari, tables, stamps, and handwritten forms.
 */
export async function runAiHdOcr(
  imageDataUrl: string,
  language: OcrLanguage = "eng+hin",
  onProgressOrOptions?: ((pct: number, status: string) => void) | OcrRunOptions
): Promise<OcrResult> {
  const opts: OcrRunOptions =
    typeof onProgressOrOptions === "function"
      ? { onProgress: onProgressOrOptions }
      : onProgressOrOptions || {};

  throwIfAborted(opts.signal);
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error(
      "You appear to be offline. Switch to Offline OCR to read text without internet."
    );
  }
  opts.onProgress?.(25, "Sending page to AI HD OCR (Hindi + English)...");
  const payloadImage = imageDataUrl.startsWith("blob:")
    ? await blobToDataUrl(await urlOrDataToBlob(imageDataUrl))
    : imageDataUrl;

  throwIfAborted(opts.signal);
  if (typeof payloadImage === "string" && payloadImage.length > 28 * 1024 * 1024) {
    throw new Error(
      "Page image is too large for AI HD OCR (maximum about 21 MB). Use Offline OCR or resize the scan and try again."
    );
  }
  const res = await fetch("/api/gemini/ocr", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: opts.signal,
    body: JSON.stringify({
      image: payloadImage,
      languageHint: language,
    }),
  });
  opts.onProgress?.(80, "Extracting structured paragraphs...");
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    throw new Error(
      data?.error || "AI HD OCR could not complete right now. Try Offline OCR instead."
    );
  }
  opts.onProgress?.(100, "Done");
  return {
    text: String(data.text || "").trim(),
    engine: "ai-hd",
  };
}

// Cached Devanagari + Latin TTF bytes for true Hindi + English Searchable PDFs
const DEVANAGARI_FONT_URLS = [
  "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/hind/Hind-Regular.ttf",
  "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosansdevanagari/NotoSansDevanagari%5Bwdth%2Cwght%5D.ttf",
];
const DEVANAGARI_FONT_CACHE_NAME = "offline-ocr-tesseract-cache";
let cachedDevanagariFontBytes: Uint8Array | null = null;
let lastDevanagariFontFailAt = 0;

async function readCachedDevanagariFont(): Promise<Uint8Array | null> {
  if (typeof caches === "undefined") return null;
  try {
    const cache = await caches.open(DEVANAGARI_FONT_CACHE_NAME);
    for (const url of DEVANAGARI_FONT_URLS) {
      const hit = await cache.match(url);
      if (hit && hit.ok) {
        const buf = await hit.arrayBuffer();
        if (buf.byteLength > 20_000) {
          return new Uint8Array(buf);
        }
      }
    }
  } catch {
    // Cache Storage unavailable (e.g., restricted context)
  }
  return null;
}

async function writeCachedDevanagariFont(url: string, bytes: Uint8Array): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(DEVANAGARI_FONT_CACHE_NAME);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await cache.put(
      url,
      new Response(copy.buffer, {
        headers: { "Content-Type": "font/ttf", "Cache-Control": "public, max-age=31536000" },
      })
    );
  } catch {
    // Non-fatal if cache quota exceeded
  }
}

async function loadDevanagariFontBytes(): Promise<Uint8Array | null> {
  if (cachedDevanagariFontBytes) return cachedDevanagariFontBytes;

  // 1. Offline-first: check persistent Cache Storage before network fetch
  const fromCache = await readCachedDevanagariFont();
  if (fromCache) {
    cachedDevanagariFontBytes = fromCache;
    return cachedDevanagariFontBytes;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return null;
  }
  if (Date.now() - lastDevanagariFontFailAt < 30_000) return null;

  for (const url of DEVANAGARI_FONT_URLS) {
    try {
      const controller = new AbortController();
      const timer = globalThis.setTimeout(() => controller.abort(), 7000);
      try {
        const res = await fetch(url, { mode: "cors", signal: controller.signal });
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 20_000) {
          const bytes = new Uint8Array(buf);
          cachedDevanagariFontBytes = bytes;
          void writeCachedDevanagariFont(url, bytes);
          return cachedDevanagariFontBytes;
        }
      } finally {
        globalThis.clearTimeout(timer);
      }
    } catch {
      // Try next CDN or fall back cleanly to Helvetica
    }
  }
  lastDevanagariFontFailAt = Date.now();
  return null;
}

/**
 * Warms the Devanagari TTF font into Cache Storage silently while online
 * so future offline Hindi searchable PDF exports embed real Devanagari glyphs.
 */
export async function prewarmDevanagariFontCache(): Promise<boolean> {
  const bytes = await loadDevanagariFontBytes();
  return Boolean(bytes && bytes.byteLength > 20_000);
}

function hasNonAsciiChars(text: string): boolean {
  return /[^\x00-\x7F]/.test(text);
}

/**
 * Cleans control chars while keeping Devanagari Hindi + Latin text intact for Unicode TTF fonts.
 */
function toUnicodeSafeLine(line: string): string {
  return line
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strips non-WinAnsi glyphs safely for fallback Helvetica PDF search layer.
 */
function toWinAnsiSafeLine(line: string): string {
  return line
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface SearchablePdfPageInput {
  jpegBytes: Uint8Array;
  widthMm: number;
  heightMm: number;
  marginMm: number;
  ocrText?: string;
}

/**
 * Wraps long OCR lines cleanly on word boundaries so zero characters are truncated
 * from dense legal/court/table scans in the invisible PDF search layer.
 */
function wrapLineForSearchLayer(line: string, maxChars = 120): string[] {
  if (line.length <= maxChars) return [line];
  const out: string[] = [];
  let rest = line;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(" ", maxChars);
    if (cut < Math.floor(maxChars * 0.4)) {
      cut = maxChars;
    }
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Builds a Searchable Multi-Page PDF supporting BOTH Hindi (Devanagari) and English text
 * by embedding Hind / Noto Sans Devanagari (via @cantoo/fontkit) when Devanagari text is present,
 * with automatic offline fallback to Helvetica for ASCII/English search layers.
 */
export async function buildSearchablePdfBytes(
  pages: SearchablePdfPageInput[]
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const helvetica = await pdf.embedFont(StandardFonts.Helvetica);
  const ptPerMm = 72 / 25.4;

  const needsUnicodeFont = pages.some((p) => p.ocrText && hasNonAsciiChars(p.ocrText));
  let unicodeFont: PDFFont | null = null;

  if (needsUnicodeFont) {
    try {
      const fontBytes = await loadDevanagariFontBytes();
      if (fontBytes) {
        pdf.registerFontkit(fontkit);
        unicodeFont = await pdf.embedFont(fontBytes, { subset: true });
      }
    } catch {
      unicodeFont = null;
    }
  }

  const allKeywords: string[] = [];

  for (const pg of pages) {
    const pageW = pg.widthMm * ptPerMm;
    const pageH = pg.heightMm * ptPerMm;
    const marginPt = Math.min(Math.min(pageW, pageH) * 0.2, pg.marginMm * ptPerMm);
    const pdfPage = pdf.addPage([pageW, pageH]);

    // 1. Draw invisible searchable text layer FIRST (underneath scan image)
    if (pg.ocrText && pg.ocrText.trim()) {
      const useUnicode = Boolean(unicodeFont);
      const rawLines = pg.ocrText
        .split(/\r?\n/)
        .map((l) => (useUnicode ? toUnicodeSafeLine(l) : toWinAnsiSafeLine(l)))
        .filter((l) => l.length > 0)
        .flatMap((l) => wrapLineForSearchLayer(l, 120));

      if (rawLines.length > 0) {
        allKeywords.push(rawLines.slice(0, 6).join(" "));
        const usableH = Math.max(40, pageH - marginPt * 2);
        const rawStep = usableH / Math.max(1, rawLines.length);
        const lineStep = Math.max(1.5, Math.min(18, rawStep));
        const fontSize = Math.max(1.2, Math.min(12, lineStep * 0.72));
        const activeFont = unicodeFont || helvetica;

        rawLines.forEach((line, idx) => {
          const y = pageH - marginPt - fontSize - idx * lineStep;
          if (y < marginPt) return;
          try {
            pdfPage.drawText(line, {
              x: marginPt + 4,
              y,
              size: fontSize,
              font: activeFont,
              color: rgb(1, 1, 1),
              opacity: 0.01,
            });
          } catch {
            // If an unusual glyph fails with Unicode font, fall back line-by-line to WinAnsi Helvetica
            const safeFallback = toWinAnsiSafeLine(line);
            if (safeFallback) {
              try {
                pdfPage.drawText(safeFallback, {
                  x: marginPt + 4,
                  y,
                  size: fontSize,
                  font: helvetica,
                  color: rgb(1, 1, 1),
                  opacity: 0.01,
                });
              } catch {
                // Skip unsupported glyph safely
              }
            }
          }
        });
      }
    }

    // 2. Draw crisp scanned image on top
    const embedded = await pdf.embedJpg(pg.jpegBytes);
    const boxW = Math.max(20, pageW - marginPt * 2);
    const boxH = Math.max(20, pageH - marginPt * 2);
    const scale = Math.min(boxW / embedded.width, boxH / embedded.height);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;
    const dx = marginPt + (boxW - drawW) / 2;
    const dy = marginPt + (boxH - drawH) / 2;

    pdfPage.drawImage(embedded, {
      x: dx,
      y: dy,
      width: drawW,
      height: drawH,
    });
  }

  pdf.setTitle("Scanned Searchable Document");
  pdf.setProducer("Photo & PDF Studio Hybrid OCR");
  if (allKeywords.length > 0) {
    pdf.setKeywords(allKeywords.join(" ").split(/\s+/).slice(0, 60));
  }

  return await pdf.save({ useObjectStreams: true });
}

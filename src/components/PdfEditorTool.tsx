import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  PDFDocument,
  StandardFonts,
  rgb,
  degrees,
  PDFPage,
} from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  Upload,
  Download,
  MousePointer,
  Type,
  FilePenLine,
  Eraser,
  Highlighter,
  Square,
  Check as CheckIcon,
  X as XIcon,
  Image as ImageIcon,
  PenTool,
  Undo2,
  Redo2,
  Trash2,
  Copy,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  Lock,
  Loader2,
  RefreshCcw,
  FileSignature,
  AlertTriangle,
  Bold,
  Italic,
  RotateCcw,
  Sparkles,
  ScanLine,
  Wand2,
  AlignHorizontalJustifyStart,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignVerticalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
} from "lucide-react";
import { downloadPdfBytes, embedAnyDataUrlInPdf, formatBytes } from "../utils/pdfToolkitEngine";
import {
  analyzePdfDocumentForScan,
  repairScannedPdf,
  repairImageDataUrl,
  type ScanPageAnalysis,
  type ScanRepairPageDetail,
} from "../utils/pdfScanRepair";
import { useRegisterStudioHistory } from "../utils/studioUndoBus";
import { useZoomGestures } from "../hooks/useZoomGestures";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type EditorToolMode =
  | "select"
  | "edit-text"
  | "add-text"
  | "whiteout"
  | "highlight"
  | "rect"
  | "check"
  | "cross"
  | "pen";

type FontFamilyKey = "sans" | "serif" | "mono";

interface DetectedPdfTextSpan {
  id: string;
  text: string;
  xNorm: number;
  yNorm: number;
  wNorm: number;
  hNorm: number;
  widthPt: number;
  heightPt: number;
  fontSizePt: number;
  isBold?: boolean;
  isItalic?: boolean;
}

interface TextEditElement {
  id: string;
  kind: "text";
  page: number; // 1-based
  xNorm: number;
  yNorm: number;
  wNorm: number;
  hNorm: number;
  text: string;
  originalText?: string;
  isModified?: boolean;
  fontSizePt: number;
  color: string;
  bgColor: string; // "transparent" or hex
  fontFamily: FontFamilyKey;
  bold: boolean;
  italic: boolean;
  replacesSpanId?: string;
}

interface BoxEditElement {
  id: string;
  kind: "whiteout" | "highlight" | "rect";
  page: number;
  xNorm: number;
  yNorm: number;
  wNorm: number;
  hNorm: number;
  color: string;
  strokeColor?: string;
  opacity: number;
}

interface SymbolEditElement {
  id: string;
  kind: "check" | "cross";
  page: number;
  xNorm: number;
  yNorm: number;
  wNorm: number;
  hNorm: number;
  color: string;
}

interface ImageEditElement {
  id: string;
  kind: "image";
  page: number;
  xNorm: number;
  yNorm: number;
  wNorm: number;
  hNorm: number;
  dataUrl: string;
  opacity: number;
}

interface PenEditElement {
  id: string;
  kind: "pen";
  page: number;
  points: Array<{ xNorm: number; yNorm: number }>;
  color: string;
  widthPt: number;
}

type PdfEditElement =
  | TextEditElement
  | BoxEditElement
  | SymbolEditElement
  | ImageEditElement
  | PenEditElement;

interface PdfEditorToolProps {
  onSendToSignStudio?: (file: File) => void;
}

interface ScanRepairQueueState {
  /** Pages still waiting to be repaired (ascending page order). */
  pending: ScanPageAnalysis[];
  /** Repair details for pages already repaired in this page-by-page run. */
  details: ScanRepairPageDetail[];
  totalPages: number;
  /** Document bytes before the first page-by-page repair, for Undo Repair. */
  originalBytes: Uint8Array;
  originalPassword: string;
  originalFileName: string;
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function hexToRgbUnit(hex: string) {
  const clean = (hex || "#000000").replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const clamp = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(255, v)) / 255 : 0);
  return rgb(clamp(r), clamp(g), clamp(b));
}

function isWinAnsiSafe(str: string): boolean {
  return /^[\x09\x0A\x0D\x20-\x7E\xA0-\xFF]*$/.test(str);
}

const DEVANAGARI_COMBINING_RE = /^[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963\u200C\u200D]/;

function getBrowserFontStack(fontFamily: FontFamilyKey): string {
  if (fontFamily === "serif") {
    return 'Georgia, "Times New Roman", "Noto Serif Devanagari", serif';
  }
  if (fontFamily === "mono") {
    return '"JetBrains Mono", ui-monospace, monospace';
  }
  return '"Plus Jakarta Sans", "Noto Sans Devanagari", "Nirmala UI", system-ui, sans-serif';
}

let cachedMeasureCtx: CanvasRenderingContext2D | null = null;
function measureBrowserTextWidthPt(
  text: string,
  fontSizePt: number,
  fontFamily: FontFamilyKey,
  bold = false,
  italic = false
): number {
  if (typeof document === "undefined" || !text) return 0;
  if (!cachedMeasureCtx) {
    cachedMeasureCtx = document.createElement("canvas").getContext("2d");
  }
  if (!cachedMeasureCtx) return text.length * fontSizePt * 0.55;
  const refPx = 40;
  cachedMeasureCtx.font = `${italic ? "italic " : ""}${bold ? "700 " : "400 "}${refPx}px ${getBrowserFontStack(fontFamily)}`;
  const lines = text.split("\n");
  let maxPx = 0;
  for (const line of lines) {
    maxPx = Math.max(maxPx, cachedMeasureCtx.measureText(line).width);
  }
  return (maxPx / refPx) * fontSizePt;
}

function calibrateVisualFontSizePt(
  text: string,
  rawPdfFontSizePt: number,
  spanWidthPt: number,
  fontFamily: FontFamilyKey
): number {
  const clampedRaw = Math.max(6.5, Math.min(48, rawPdfFontSizePt));
  const clean = text.trim();
  if (clean.length < 2 || spanWidthPt <= 4) {
    return Math.round(clampedRaw * 2) / 2;
  }
  const browserW = measureBrowserTextWidthPt(clean, clampedRaw, fontFamily, false, false);
  if (browserW <= 0) return Math.round(clampedRaw * 2) / 2;
  const ratio = spanWidthPt / browserW;
  // Browser sans/Devanagari metrics often render slightly wider/taller than embedded PDF Calibri/Mangal.
  // Scale down gently so replacement text matches original visual size & cell width without jumping larger.
  const adjusted =
    ratio < 0.99 ? clampedRaw * Math.max(0.76, Math.min(1.0, ratio * 0.98)) : clampedRaw;
  return Math.max(6.5, Math.min(48, Math.round(adjusted * 2) / 2));
}

function renderTextBlockToPng(
  text: string,
  fontSizePt: number,
  color: string,
  fontFamily: FontFamilyKey,
  bold: boolean,
  italic: boolean
): { bytes: Uint8Array; widthPt: number; heightPt: number } | null {
  if (typeof document === "undefined") return null;
  const dpr = 3;
  const fontPx = Math.max(12, fontSizePt * dpr);
  const fontSpec = `${italic ? "italic " : ""}${bold ? "700 " : "400 "}${fontPx}px ${getBrowserFontStack(fontFamily)}`;
  const lines = text.split("\n");
  const lineHeightPx = Math.ceil(fontPx * 1.12);

  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  if (!mCtx) return null;
  mCtx.font = fontSpec;
  let maxW = fontPx;
  for (const line of lines) {
    maxW = Math.max(maxW, Math.ceil(mCtx.measureText(line || " ").width));
  }

  const padX = Math.ceil(fontPx * 0.14);
  const padY = Math.ceil(fontPx * 0.16);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(8, maxW + padX * 2);
  canvas.height = Math.max(8, lines.length * lineHeightPx + padY * 2);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.font = fontSpec;
  ctx.fillStyle = color || "#111827";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  lines.forEach((line, idx) => {
    ctx.fillText(line, padX, padY + idx * lineHeightPx);
  });

  const dataUrl = canvas.toDataURL("image/png");
  const b64 = dataUrl.split(",")[1];
  if (!b64) return null;
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return {
    bytes,
    widthPt: canvas.width / dpr,
    heightPt: canvas.height / dpr,
  };
}

function sampleCanvasBackgroundHex(
  canvas: HTMLCanvasElement | null,
  xNorm: number,
  yNorm: number,
  wNorm: number,
  hNorm: number
): string {
  if (!canvas || canvas.width < 4 || canvas.height < 4) return "#ffffff";
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "#ffffff";
  const cw = canvas.width;
  const ch = canvas.height;
  const x1 = Math.max(1, Math.min(cw - 2, Math.round(xNorm * cw) - 2));
  const y1 = Math.max(1, Math.min(ch - 2, Math.round(yNorm * ch) - 2));
  const x2 = Math.max(1, Math.min(cw - 2, Math.round((xNorm + wNorm) * cw) + 2));
  const y2 = Math.max(1, Math.min(ch - 2, Math.round((yNorm + hNorm) * ch) + 2));
  const coords = [
    [x1, y1],
    [x2, y1],
    [x1, y2],
    [x2, y2],
  ];
  let bestLum = -1;
  let bestRgb: [number, number, number] = [255, 255, 255];
  for (const [px, py] of coords) {
    try {
      const data = ctx.getImageData(px, py, 1, 1).data;
      const lum = 0.299 * data[0] + 0.587 * data[1] + 0.114 * data[2];
      if (lum > bestLum) {
        bestLum = lum;
        bestRgb = [data[0], data[1], data[2]];
      }
    } catch {
      // ignore read errors
    }
  }
  const toHex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${toHex(bestRgb[0])}${toHex(bestRgb[1])}${toHex(bestRgb[2])}`;
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = (hex || "#ffffff").replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  return [
    parseInt(full.slice(0, 2), 16) || 0,
    parseInt(full.slice(2, 4), 16) || 0,
    parseInt(full.slice(4, 6), 16) || 0,
  ];
}

/**
 * Sample the actual dominant ink color of text inside a PDF span (e.g. red names, green phone numbers, blue links, white headers)
 * by selecting the highest-contrast core glyph pixels against the sampled background color.
 */
function sampleCanvasTextColorHex(
  canvas: HTMLCanvasElement | null,
  xNorm: number,
  yNorm: number,
  wNorm: number,
  hNorm: number,
  bgHex: string
): string {
  if (!canvas || canvas.width < 4 || canvas.height < 4) return "#111827";
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "#111827";
  const cw = canvas.width;
  const ch = canvas.height;
  const x0 = Math.max(0, Math.min(cw - 1, Math.floor(xNorm * cw)));
  const y0 = Math.max(0, Math.min(ch - 1, Math.floor(yNorm * ch)));
  const rw = Math.max(2, Math.min(cw - x0, Math.ceil(wNorm * cw)));
  const rh = Math.max(2, Math.min(ch - y0, Math.ceil(hNorm * ch)));

  try {
    const img = ctx.getImageData(x0, y0, rw, rh).data;
    const [bgR, bgG, bgB] = hexToRgbTuple(bgHex);
    const stepX = Math.max(1, Math.floor(rw / 80));
    const stepY = Math.max(1, Math.floor(rh / 24));
    const candidates: Array<{ dist: number; r: number; g: number; b: number }> = [];

    for (let y = 0; y < rh; y += stepY) {
      for (let x = 0; x < rw; x += stepX) {
        const idx = (y * rw + x) * 4;
        const r = img[idx];
        const g = img[idx + 1];
        const b = img[idx + 2];
        const dist = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
        if (dist >= 75) {
          candidates.push({ dist, r, g, b });
        }
      }
    }

    if (candidates.length === 0) return "#111827";
    candidates.sort((a, b) => b.dist - a.dist);
    // Average the top 25% core glyph pixels (excludes anti-aliased edge wash)
    const takeCount = Math.max(1, Math.min(candidates.length, Math.ceil(candidates.length * 0.25)));
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    for (let i = 0; i < takeCount; i++) {
      rSum += candidates[i].r;
      gSum += candidates[i].g;
      bSum += candidates[i].b;
    }
    const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
    return `#${toHex(rSum / takeCount)}${toHex(gSum / takeCount)}${toHex(bSum / takeCount)}`;
  } catch {
    return "#111827";
  }
}

/**
 * Pixel-level vertical table border detector:
 * Checks whether a continuous vertical gridline (black, grey, or light divider) passes between two text runs
 * extending above and below the text baseline so table columns never merge into one full-row box.
 */
function hasVerticalBorderBetween(
  pagePixels: Uint8ClampedArray | null,
  cw: number,
  ch: number,
  leftXNorm: number,
  rightXNorm: number,
  yTopNorm: number,
  yBotNorm: number
): boolean {
  if (!pagePixels || cw < 10 || ch < 10) return false;
  const pxStart = Math.max(2, Math.floor(leftXNorm * cw) - 1);
  const pxEnd = Math.min(cw - 3, Math.ceil(rightXNorm * cw) + 1);
  if (pxEnd <= pxStart) return false;

  const yTopPx = Math.floor(yTopNorm * ch);
  const yBotPx = Math.ceil(yBotNorm * ch);
  const spanH = Math.max(6, yBotPx - yTopPx);
  const ext = Math.max(4, Math.round(spanH * 0.45));
  const yStart = Math.max(0, yTopPx - ext);
  const yEnd = Math.min(ch - 1, yBotPx + ext);
  const totalRows = yEnd - yStart + 1;
  if (totalRows < 8) return false;

  const stepY = Math.max(1, Math.floor(totalRows / 24));
  const sampledRows = Math.ceil(totalRows / stepY);

  for (let px = pxStart; px <= pxEnd; px++) {
    const leftRefX = Math.max(0, px - 3);
    const rightRefX = Math.min(cw - 1, px + 3);
    let edgeHits = 0;

    for (let py = yStart; py <= yEnd; py += stepY) {
      const idx = (py * cw + px) * 4;
      const idxL = (py * cw + leftRefX) * 4;
      const idxR = (py * cw + rightRefX) * 4;

      const diffL =
        Math.abs(pagePixels[idx] - pagePixels[idxL]) +
        Math.abs(pagePixels[idx + 1] - pagePixels[idxL + 1]) +
        Math.abs(pagePixels[idx + 2] - pagePixels[idxL + 2]);
      const diffR =
        Math.abs(pagePixels[idx] - pagePixels[idxR]) +
        Math.abs(pagePixels[idx + 1] - pagePixels[idxR + 1]) +
        Math.abs(pagePixels[idx + 2] - pagePixels[idxR + 2]);

      if (diffL >= 65 && diffR >= 65) {
        edgeHits++;
      }
    }

    if (edgeHits / sampledRows >= 0.72) {
      return true;
    }
  }
  return false;
}

/**
 * Split a detected cell/line span into exact proportionally positioned single-word spans for "1 Word" edit mode.
 */
function splitSpanIntoWords(
  span: DetectedPdfTextSpan,
  pageWidthPt: number
): DetectedPdfTextSpan[] {
  const tokens: Array<{ word: string; startIdx: number; endIdx: number }> = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(span.text)) !== null) {
    tokens.push({
      word: match[0],
      startIdx: match.index,
      endIdx: match.index + match[0].length,
    });
  }
  if (tokens.length <= 1) return [span];

  const fullMeasured = Math.max(
    1,
    measureBrowserTextWidthPt(span.text, span.fontSizePt, "sans", Boolean(span.isBold), Boolean(span.isItalic))
  );

  return tokens.map((tok, idx) => {
    const prefix = span.text.slice(0, tok.startIdx);
    const prefixMeasured = prefix
      ? measureBrowserTextWidthPt(prefix, span.fontSizePt, "sans", Boolean(span.isBold), Boolean(span.isItalic))
      : 0;
    const wordMeasured = measureBrowserTextWidthPt(
      tok.word,
      span.fontSizePt,
      "sans",
      Boolean(span.isBold),
      Boolean(span.isItalic)
    );
    const startFrac = Math.max(0, Math.min(0.96, prefixMeasured / fullMeasured));
    const widthFrac = Math.max(0.04, Math.min(1 - startFrac, wordMeasured / fullMeasured));
    const xNorm = span.xNorm + span.wNorm * startFrac;
    const wNorm = Math.max(0.01, Math.min(1 - xNorm, span.wNorm * widthFrac));
    return {
      ...span,
      id: `${span.id}_w${idx}`,
      text: tok.word,
      xNorm,
      wNorm,
      widthPt: Math.max(5, wNorm * pageWidthPt),
    };
  });
}

/**
 * Convert visual normalized (xNorm, yNorm) where (0,0) is top-left of visually rendered page
 * into PDF user-space coordinates inside the page's CropBox/MediaBox (handling /Rotate 0/90/180/270).
 */
function visualNormToPdfPoint(
  xNorm: number,
  yNorm: number,
  box: { x: number; y: number; width: number; height: number },
  rotationDeg: number
): { x: number; y: number } {
  const rot = ((rotationDeg % 360) + 360) % 360;
  if (rot === 90) {
    return {
      x: box.x + yNorm * box.width,
      y: box.y + xNorm * box.height,
    };
  }
  if (rot === 180) {
    return {
      x: box.x + (1 - xNorm) * box.width,
      y: box.y + yNorm * box.height,
    };
  }
  if (rot === 270) {
    return {
      x: box.x + (1 - yNorm) * box.width,
      y: box.y + (1 - xNorm) * box.height,
    };
  }
  // 0 degrees (standard)
  return {
    x: box.x + xNorm * box.width,
    y: box.y + (1 - yNorm) * box.height,
  };
}

function visualRectToPdfRect(
  xNorm: number,
  yNorm: number,
  wNorm: number,
  hNorm: number,
  box: { x: number; y: number; width: number; height: number },
  rotationDeg: number
): { x: number; y: number; width: number; height: number } {
  const p1 = visualNormToPdfPoint(xNorm, yNorm, box, rotationDeg);
  const p2 = visualNormToPdfPoint(xNorm + wNorm, yNorm + hNorm, box, rotationDeg);
  return {
    x: Math.min(p1.x, p2.x),
    y: Math.min(p1.y, p2.y),
    width: Math.abs(p2.x - p1.x),
    height: Math.abs(p2.y - p1.y),
  };
}

const TOOL_BUTTONS: Array<{
  id: EditorToolMode;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "edit-text", label: "Edit Text", hint: "Click existing PDF text to rewrite it (works on scanned pages too)", icon: FilePenLine },
  { id: "add-text", label: "Add Text", hint: "Click anywhere to place new text", icon: Type },
  { id: "whiteout", label: "Whiteout", hint: "Drag to cover old text or mistakes", icon: Eraser },
  { id: "highlight", label: "Highlight", hint: "Drag translucent marker over text", icon: Highlighter },
  { id: "rect", label: "Box", hint: "Drag to draw an outline rectangle", icon: Square },
  { id: "check", label: "Tick ✓", hint: "Click to stamp a form checkmark", icon: CheckIcon },
  { id: "cross", label: "Cross ✕", hint: "Click to stamp an X mark", icon: XIcon },
  { id: "pen", label: "Draw", hint: "Freehand pen drawing or initials", icon: PenTool },
  { id: "select", label: "Select", hint: "Click item · drag to move · drag corners to resize · align from toolbar", icon: MousePointer },
];

const QUICK_COLORS = [
  "#111827",
  "#1d4ed8",
  "#dc2626",
  "#15803d",
  "#d97706",
  "#ffffff",
];

export const PdfEditorTool: React.FC<PdfEditorToolProps> = ({ onSendToSignStudio }) => {
  // Loaded PDF document state
  const [pdfFileName, setPdfFileName] = useState<string>("");
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfPassword, setPdfPassword] = useState<string>("");
  const [pdfDoc, setPdfDoc] = useState<any | null>(null);
  const [totalPages, setTotalPages] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSizePt, setPageSizePt] = useState<{ width: number; height: number }>({
    width: 595,
    height: 842,
  });
  const [zoom, setZoom] = useState<number>(1.0);
  const attachStageZoomGestures = useZoomGestures({
    min: 0.6,
    max: 2.0,
    getZoom: () => zoom,
    onChange: (next) => setZoom(Math.round(next * 100) / 100),
  });
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  // Password prompt for encrypted PDFs
  const [lockedFilePending, setLockedFilePending] = useState<{
    name: string;
    bytes: Uint8Array;
  } | null>(null);
  const [passwordInput, setPasswordInput] = useState<string>("");
  const [passwordError, setPasswordError] = useState<string>("");

  // Detected native text spans on current page (1 box per cell/phrase)
  const [detectedSpans, setDetectedSpans] = useState<DetectedPdfTextSpan[]>([]);
  // Granularity mode in Edit Text: 1 Cell/Line vs 1 Individual Word
  const [textSelectMode, setTextSelectMode] = useState<"cell" | "word">("cell");

  // Active tool & formatting defaults
  const [activeTool, setActiveTool] = useState<EditorToolMode>("edit-text");
  const [defaultColor, setDefaultColor] = useState<string>("#111827");
  const [defaultBgColor, setDefaultBgColor] = useState<string>("#ffffff");
  const [defaultFontSize, setDefaultFontSize] = useState<number>(13);
  const [defaultFontFamily, setDefaultFontFamily] = useState<FontFamilyKey>("sans");
  const [defaultBold, setDefaultBold] = useState<boolean>(false);
  const [defaultItalic, setDefaultItalic] = useState<boolean>(false);
  const [penWidth, setPenWidth] = useState<number>(2.5);

  // Edit elements + Undo/Redo history
  const [elements, setElements] = useState<PdfEditElement[]>([]);
  const [undoStack, setUndoStack] = useState<PdfEditElement[][]>([]);
  const [redoStack, setRedoStack] = useState<PdfEditElement[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);

  // Exported file cache for quick re-download / handoff
  const [lastExported, setLastExported] = useState<{
    bytes: Uint8Array;
    name: string;
  } | null>(null);

  // One-click scan repair state (auto scan check + repair result + undo snapshot)
  const [scanAnalyses, setScanAnalyses] = useState<ScanPageAnalysis[]>([]);
  const [scanChecking, setScanChecking] = useState<boolean>(false);
  const [isRepairingScan, setIsRepairingScan] = useState<boolean>(false);
  const [lastScanRepair, setLastScanRepair] = useState<{
    repairedPages: number;
    totalPages: number;
    details: ScanRepairPageDetail[];
  } | null>(null);
  const [repairUndo, setRepairUndo] = useState<{
    bytes: Uint8Array;
    password: string;
    fileName: string;
  } | null>(null);
  // Page-by-page scan repair queue (for long multi-page scans)
  const [repairQueue, setRepairQueue] = useState<ScanRepairQueueState | null>(null);
  const [repairingPageNumber, setRepairingPageNumber] = useState<number | null>(null);
  const scanRunIdRef = useRef<number>(0);
  const repairQueueRef = useRef<ScanRepairQueueState | null>(null);
  const skipNextScanCheckRef = useRef(false);
  const [repairingImageId, setRepairingImageId] = useState<string | null>(null);

  // Live drawing / dragging gesture state
  const [draftBox, setDraftBox] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const [draftPen, setDraftPen] = useState<Array<{ xNorm: number; yNorm: number }> | null>(null);
  const dragOpRef = useRef<{
    type: "move" | "resize";
    handle?: "nw" | "ne" | "sw" | "se";
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    snapshotBefore: PdfEditElement[];
    moved: boolean;
  } | null>(null);

  // Refs
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageStageRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<any>(null);
  const pdfDocRef = useRef<any>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const repairImageInputRef = useRef<HTMLInputElement | null>(null);
  const pdfChangeInputRef = useRef<HTMLInputElement | null>(null);
  const elementsRef = useRef<PdfEditElement[]>(elements);
  elementsRef.current = elements;
  const undoStackRef = useRef<PdfEditElement[][]>(undoStack);
  undoStackRef.current = undoStack;
  const redoStackRef = useRef<PdfEditElement[][]>(redoStack);
  redoStackRef.current = redoStack;

  // Cleanup pdf.js worker document on unmount
  useEffect(() => {
    return () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      if (pdfDocRef.current?.destroy) {
        try {
          pdfDocRef.current.destroy();
        } catch {
          // ignore
        }
        pdfDocRef.current = null;
      }
    };
  }, []);

  const commitElements = useCallback((next: PdfEditElement[]) => {
    const nextUndo = [...undoStackRef.current.slice(-39), elementsRef.current];
    undoStackRef.current = nextUndo;
    redoStackRef.current = [];
    elementsRef.current = next;
    setUndoStack(nextUndo);
    setRedoStack([]);
    setElements(next);
    setLastExported(null);
  }, []);

  const handleUndo = useCallback(() => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    const nextUndo = stack.slice(0, -1);
    const nextRedo = [...redoStackRef.current.slice(-39), elementsRef.current];
    undoStackRef.current = nextUndo;
    redoStackRef.current = nextRedo;
    elementsRef.current = previous;
    setUndoStack(nextUndo);
    setRedoStack(nextRedo);
    setElements(previous);
    setSelectedId(null);
    setEditingTextId(null);
  }, []);

  const handleRedo = useCallback(() => {
    const stack = redoStackRef.current;
    if (stack.length === 0) return;
    const next = stack[stack.length - 1];
    const nextRedo = stack.slice(0, -1);
    const nextUndo = [...undoStackRef.current.slice(-39), elementsRef.current];
    redoStackRef.current = nextRedo;
    undoStackRef.current = nextUndo;
    elementsRef.current = next;
    setRedoStack(nextRedo);
    setUndoStack(nextUndo);
    setElements(next);
    setSelectedId(null);
    setEditingTextId(null);
  }, []);

  useRegisterStudioHistory({
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undo: handleUndo,
    redo: handleRedo,
    label: "PDF Edit",
  });

  // Remove untouched provisional inline text overlays or empty Add-Text boxes so simply clicking text never alters the PDF
  const cleanupUnmodifiedOverlays = useCallback((keepId?: string | null) => {
    setElements((prev) => {
      const cleaned = prev.filter((el) => {
        if (el.id === keepId) return true;
        if (el.kind !== "text") return true;
        if (el.replacesSpanId) {
          return Boolean(el.isModified) || el.text !== el.originalText;
        }
        return el.text.trim().length > 0;
      });
      return cleaned.length === prev.length ? prev : cleaned;
    });
  }, []);

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    commitElements(elementsRef.current.filter((el) => el.id !== selectedId));
    setSelectedId(null);
    setEditingTextId(null);
  }, [selectedId, commitElements]);

  const duplicateSelected = useCallback(() => {
    if (!selectedId) return;
    const target = elementsRef.current.find((el) => el.id === selectedId);
    if (!target || target.kind === "pen") return;
    const copy: PdfEditElement = {
      ...target,
      id: uid(target.kind),
      xNorm: Math.min(0.92, target.xNorm + 0.025),
      yNorm: Math.min(0.92, target.yNorm + 0.025),
      ...(target.kind === "text" ? { replacesSpanId: undefined, originalText: undefined, isModified: true } : {}),
    };
    commitElements([...elementsRef.current, copy]);
    setSelectedId(copy.id);
  }, [selectedId, commitElements]);

  // Keyboard shortcuts (Ctrl+Z, Ctrl+Y, Delete)
  useEffect(() => {
    if (!pdfDoc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !inInput) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y" && !inInput) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !inInput && selectedId) {
        e.preventDefault();
        deleteSelected();
        return;
      }
      if (
        !inInput &&
        selectedId &&
        (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight")
      ) {
        const stage = pageStageRef.current;
        if (!stage) return;
        e.preventDefault();
        const rect = stage.getBoundingClientRect();
        const stepPx = e.shiftKey ? 5 : 1;
        const dx =
          (e.key === "ArrowRight" ? stepPx : e.key === "ArrowLeft" ? -stepPx : 0) /
          Math.max(1, rect.width);
        const dy =
          (e.key === "ArrowDown" ? stepPx : e.key === "ArrowUp" ? -stepPx : 0) /
          Math.max(1, rect.height);
        setElements((prev) =>
          prev.map((el) => {
            if (el.id !== selectedId || el.kind === "pen") return el;
            return {
              ...el,
              xNorm: Math.max(0, Math.min(1 - el.wNorm, el.xNorm + dx)),
              yNorm: Math.max(0, Math.min(1 - el.hNorm, el.yNorm + dy)),
              ...(el.kind === "text" ? { isModified: true } : {}),
            };
          })
        );
        setLastExported(null);
        return;
      }
      if (e.key === "Escape") {
        cleanupUnmodifiedOverlays(null);
        setEditingTextId(null);
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pdfDoc, selectedId, handleUndo, handleRedo, deleteSelected, cleanupUnmodifiedOverlays]);

  // Open a PDF file with optional password
  const openPdfBytes = async (name: string, rawBytes: Uint8Array, password?: string) => {
    setIsLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setPasswordError("");
    try {
      const loadingTask = pdfjsLib.getDocument({
        data: rawBytes.slice(),
        ...(password ? { password } : {}),
      });
      const doc = await loadingTask.promise;

      if (pdfDocRef.current && pdfDocRef.current !== doc && pdfDocRef.current.destroy) {
        try {
          pdfDocRef.current.destroy();
        } catch {
          // ignore
        }
      }
      pdfDocRef.current = doc;
      setPdfDoc(doc);
      setPdfBytes(rawBytes.slice());
      setPdfFileName(name);
      setPdfPassword(password || "");
      setTotalPages(doc.numPages);
      setCurrentPage(1);
      setElements([]);
      setUndoStack([]);
      setRedoStack([]);
      setSelectedId(null);
      setEditingTextId(null);
      setLastExported(null);
      setLockedFilePending(null);
      setPasswordInput("");
      setActiveTool("edit-text");
      setZoom(1.0);
      setScanAnalyses([]);
      setScanChecking(false);
      setLastScanRepair(null);
      setRepairUndo(null);
      repairQueueRef.current = null;
      setRepairQueue(null);
      setRepairingPageNumber(null);
      skipNextScanCheckRef.current = false;
    } catch (err: any) {
      const isPwErr =
        err?.name === "PasswordException" ||
        err?.code === 1 ||
        err?.code === 2 ||
        String(err?.message || "").toLowerCase().includes("password");
      if (isPwErr) {
        setLockedFilePending({ name, bytes: rawBytes.slice() });
        setPasswordError(
          password ? "Incorrect password. Please try again." : ""
        );
      } else {
        setErrorMsg(err?.message || "Could not open this PDF file.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleFileUpload = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setErrorMsg("Please select a valid .pdf file.");
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      await openPdfBytes(file.name, new Uint8Array(buf));
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to read PDF file.");
    }
  };

  // Background scan-quality check whenever a document is loaded/reloaded
  useEffect(() => {
    if (!pdfDoc) {
      scanRunIdRef.current++;
      setScanAnalyses([]);
      setScanChecking(false);
      return;
    }
    // Our own repair reloads must not trigger a full-document re-scan (would be
    // slow on long PDFs and overwrite the completed repair summary).
    if (skipNextScanCheckRef.current) {
      skipNextScanCheckRef.current = false;
      scanRunIdRef.current++;
      setScanChecking(false);
      return;
    }
    // While repairing page-by-page, each reload is our own repaired output:
    // don't re-scan the whole document after every single page.
    if (repairQueueRef.current) {
      scanRunIdRef.current++;
      setScanChecking(false);
      return;
    }
    const runId = ++scanRunIdRef.current;
    setScanChecking(true);
    setScanAnalyses([]);
    analyzePdfDocumentForScan(pdfDoc, () => runId !== scanRunIdRef.current)
      .then((results) => {
        if (runId !== scanRunIdRef.current) return;
        setScanAnalyses(results);
      })
      .catch((err) => {
        console.warn("Scan quality check failed:", err);
        if (runId === scanRunIdRef.current) setScanAnalyses([]);
      })
      .finally(() => {
        if (runId === scanRunIdRef.current) setScanChecking(false);
      });
    return () => {
      scanRunIdRef.current++;
    };
  }, [pdfDoc]);

  const reloadPdfFromBytes = async (
    bytes: Uint8Array,
    password: string,
    options?: { skipScanCheck?: boolean }
  ) => {
    const loadingTask = pdfjsLib.getDocument({
      data: bytes.slice(),
      ...(password ? { password } : {}),
    });
    const newDoc = await loadingTask.promise;
    if (pdfDocRef.current && pdfDocRef.current !== newDoc && pdfDocRef.current.destroy) {
      try {
        pdfDocRef.current.destroy();
      } catch {
        // ignore
      }
    }
    skipNextScanCheckRef.current = Boolean(options?.skipScanCheck);
    pdfDocRef.current = newDoc;
    setPdfDoc(newDoc);
    setPdfBytes(bytes.slice());
    setTotalPages(newDoc.numPages);
    setCurrentPage((p) => Math.max(1, Math.min(p, newDoc.numPages)));
    setSelectedId(null);
    setEditingTextId(null);
    setLastExported(null);
  };

  // One-click repair: deskew, whiten paper, clean shadows & edge artifacts on scanned pages
  const handleRepairScan = async () => {
    if (!pdfDoc || !pdfBytes || isRepairingScan) return;
    setIsRepairingScan(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      let analyses = scanAnalyses;
      if (!analyses || analyses.length !== pdfDoc.numPages) {
        analyses = await analyzePdfDocumentForScan(pdfDoc);
        setScanAnalyses(analyses);
      }
      const needingRepair = analyses.filter((a) => a.needsRepair);
      if (needingRepair.length === 0) {
        const scanned = analyses.filter((a) => a.isLikelyScan);
        setSuccessMsg(
          scanned.length === 0
            ? "No scanned document pages found — scan repair works on scanned paper/image pages, not selectable-text or photo PDFs."
            : "Scan check complete — pages are already straight and clean, no repair needed."
        );
        return;
      }
      const originalBytes = pdfBytes.slice();
      const originalPassword = pdfPassword;
      const summary = await repairScannedPdf(pdfDoc, originalBytes, originalPassword, analyses);
      await reloadPdfFromBytes(summary.bytes, originalPassword, { skipScanCheck: true });
      setRepairUndo({
        bytes: originalBytes,
        password: originalPassword,
        fileName: pdfFileName,
      });
      setLastScanRepair({
        repairedPages: summary.repairedPages,
        totalPages: pdfDoc.numPages,
        details: summary.details,
      });
      setScanAnalyses([]);
      setActiveTool("edit-text");
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not repair this scanned PDF.");
    } finally {
      setIsRepairingScan(false);
    }
  };

  const finishRepairQueueIfDone = (queue: ScanRepairQueueState): boolean => {
    if (queue.pending.length > 0) return false;
    repairQueueRef.current = null;
    setRepairQueue(null);
    setScanAnalyses([]);
    setActiveTool("edit-text");
    return true;
  };

  // Repairs only the first pending page of a page-by-page queue, preserving all other pages
  const runSingleQueuedPageRepair = async (
    queue: ScanRepairQueueState,
    doc: any,
    bytes: Uint8Array
  ): Promise<ScanRepairQueueState> => {
    const target = queue.pending[0];
    if (!target) return queue;
    setRepairingPageNumber(target.pageNumber);
    setCurrentPage(target.pageNumber);
    const summary = await repairScannedPdf(
      doc,
      bytes.slice(),
      queue.originalPassword,
      [target]
    );
    await reloadPdfFromBytes(summary.bytes, queue.originalPassword, { skipScanCheck: true });
    const next: ScanRepairQueueState = {
      ...queue,
      pending: queue.pending.slice(1),
      details: [...queue.details, ...summary.details],
    };
    repairQueueRef.current = next;
    setRepairQueue(next);
    setRepairUndo({
      bytes: queue.originalBytes.slice(),
      password: queue.originalPassword,
      fileName: queue.originalFileName,
    });
    setLastScanRepair({
      repairedPages: next.details.length,
      totalPages: queue.totalPages,
      details: next.details,
    });
    setCurrentPage(target.pageNumber);
    return next;
  };

  // Page-by-page repair (best for long scanned PDFs): repairs one pending page now
  const handleStartPageByPageRepair = async () => {
    if (!pdfDoc || !pdfBytes || isRepairingScan) return;
    setIsRepairingScan(true);
    setRepairingPageNumber(null);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      let analyses = scanAnalyses;
      if (!analyses || analyses.length !== pdfDoc.numPages) {
        analyses = await analyzePdfDocumentForScan(pdfDoc);
        setScanAnalyses(analyses);
      }
      const pending = analyses
        .filter((a) => a.needsRepair)
        .sort((a, b) => a.pageNumber - b.pageNumber);
      if (pending.length === 0) {
        const scanned = analyses.filter((a) => a.isLikelyScan);
        setSuccessMsg(
          scanned.length === 0
            ? "No scanned document pages found — scan repair works on scanned paper/image pages, not selectable-text or photo PDFs."
            : "Scan check complete — pages are already straight and clean, no repair needed."
        );
        return;
      }
      const queue: ScanRepairQueueState = {
        pending,
        details: [],
        totalPages: pdfDoc.numPages,
        originalBytes: pdfBytes.slice(),
        originalPassword: pdfPassword,
        originalFileName: pdfFileName,
      };
      repairQueueRef.current = queue;
      setRepairQueue(queue);
      setActiveTool("edit-text");
      const next = await runSingleQueuedPageRepair(queue, pdfDoc, pdfBytes);
      if (finishRepairQueueIfDone(next)) {
        setSuccessMsg(`Page-by-page scan repair complete — ${next.details.length} page(s) repaired.`);
      }
    } catch (err: any) {
      // Nothing was repaired yet on this run — drop the queue so the strip returns
      // to the normal "Scan issues detected" state for a retry.
      if (repairQueueRef.current && repairQueueRef.current.details.length === 0) {
        repairQueueRef.current = null;
        setRepairQueue(null);
      }
      setErrorMsg(err?.message || "Could not repair this scanned PDF.");
    } finally {
      setIsRepairingScan(false);
      setRepairingPageNumber(null);
    }
  };

  const handleRepairNextScanPage = async () => {
    const queue = repairQueueRef.current;
    if (!queue || queue.pending.length === 0 || !pdfDoc || !pdfBytes || isRepairingScan) return;
    setIsRepairingScan(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const next = await runSingleQueuedPageRepair(queue, pdfDoc, pdfBytes);
      if (finishRepairQueueIfDone(next)) {
        setSuccessMsg(`Page-by-page scan repair complete — ${next.details.length} page(s) repaired.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not repair this page.");
    } finally {
      setIsRepairingScan(false);
      setRepairingPageNumber(null);
    }
  };

  const handleRepairRemainingScanPages = async () => {
    const queue = repairQueueRef.current;
    if (!queue || queue.pending.length === 0 || !pdfDoc || !pdfBytes || isRepairingScan) return;
    setIsRepairingScan(true);
    setRepairingPageNumber(null);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const summary = await repairScannedPdf(
        pdfDoc,
        pdfBytes.slice(),
        queue.originalPassword,
        queue.pending
      );
      await reloadPdfFromBytes(summary.bytes, queue.originalPassword, { skipScanCheck: true });
      const details = [...queue.details, ...summary.details];
      setRepairUndo({
        bytes: queue.originalBytes.slice(),
        password: queue.originalPassword,
        fileName: queue.originalFileName,
      });
      setLastScanRepair({
        repairedPages: details.length,
        totalPages: queue.totalPages,
        details,
      });
      repairQueueRef.current = null;
      setRepairQueue(null);
      setScanAnalyses([]);
      setActiveTool("edit-text");
      setSuccessMsg(`Scan repair complete — ${details.length} page(s) repaired.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not repair the remaining pages.");
    } finally {
      setIsRepairingScan(false);
      setRepairingPageNumber(null);
    }
  };

  const handleSkipScanPage = () => {
    const queue = repairQueueRef.current;
    if (!queue || queue.pending.length === 0 || isRepairingScan) return;
    const next: ScanRepairQueueState = { ...queue, pending: queue.pending.slice(1) };
    if (next.pending.length === 0) {
      repairQueueRef.current = null;
      setRepairQueue(null);
      if (next.details.length > 0) {
        setScanAnalyses([]);
        setLastScanRepair({
          repairedPages: next.details.length,
          totalPages: queue.totalPages,
          details: next.details,
        });
        setSuccessMsg(`Page-by-page scan repair finished — ${next.details.length} page(s) repaired.`);
      } else {
        setSuccessMsg("Page-by-page repair closed — no pages were changed.");
      }
    } else {
      repairQueueRef.current = next;
      setRepairQueue(next);
      setCurrentPage(next.pending[0].pageNumber);
    }
  };

  const handleUndoScanRepair = async () => {
    if (!repairUndo || isRepairingScan) return;
    setIsRepairingScan(true);
    repairQueueRef.current = null;
    setRepairQueue(null);
    setRepairingPageNumber(null);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await reloadPdfFromBytes(repairUndo.bytes, repairUndo.password);
      setRepairUndo(null);
      setLastScanRepair(null);
      setScanAnalyses([]);
      setSuccessMsg("Scan repair undone — original scan restored.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not restore the original scan.");
    } finally {
      setIsRepairingScan(false);
    }
  };

  // Render active PDF page + extract native text spans for click-to-edit
  useEffect(() => {
    let cancelled = false;
    const renderActivePage = async () => {
      if (!pdfDoc || !pdfCanvasRef.current) return;
      try {
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // ignore
          }
          renderTaskRef.current = null;
        }
        const page = await pdfDoc.getPage(currentPage);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1.0 });
        setPageSizePt({ width: baseViewport.width, height: baseViewport.height });

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderScale = Math.max(1.25, zoom * dpr * 1.25);
        const viewport = page.getViewport({ scale: renderScale });

        const canvas = pdfCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);

        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
        if (cancelled) return;

        // Grab rendered page pixels once for ultra-fast table vertical gridline barrier detection
        let pagePixels: Uint8ClampedArray | null = null;
        try {
          pagePixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        } catch {
          pagePixels = null;
        }

        // Extract clickable text blocks on this page (strictly respecting table column borders & cell gaps)
        const textContent = await page.getTextContent();
        if (cancelled) return;
        interface PdfJsStyleInfo {
          fontFamily?: string;
        }
        interface PdfJsTextItemLike {
          str?: string;
          transform?: number[];
          width?: number;
          fontName?: string;
        }
        const stylesMap: Record<string, PdfJsStyleInfo> =
          (textContent as { styles?: Record<string, PdfJsStyleInfo> }).styles || {};

        interface RawRun {
          str: string;
          x: number;
          baselineY: number;
          yTop: number;
          w: number;
          h: number;
          fontSize: number;
          fontName: string;
          isBold: boolean;
          isItalic: boolean;
          order: number;
        }
        const rawRuns: RawRun[] = [];
        let runIdx = 0;
        for (const rawItem of textContent.items) {
          const item = rawItem as PdfJsTextItemLike;
          const fullStr = typeof item?.str === "string" ? item.str : "";
          // CRITICAL: Skip pure whitespace padding items (Excel/Sheets PDFs use wide space items to bridge columns!)
          if (!fullStr.trim() || !Array.isArray(item.transform)) continue;

          const tx = pdfjsLib.Util.transform(baseViewport.transform, item.transform);
          const fontHeight = Math.max(6, Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 11);
          const baseX = tx[4];
          const baselineY = tx[5];
          const yTop = baselineY - fontHeight * 0.86;
          const totalW =
            typeof item.width === "number" && item.width > 0
              ? item.width
              : Math.max(2, fullStr.length * fontHeight * 0.48);

          const fontName = String(item.fontName || "");
          const styleHint = `${fontName} ${String(stylesMap[fontName]?.fontFamily || "")}`.toLowerCase();
          const isBold = /bold|black|heavy|semibold|demi|\bbd\b/.test(styleHint);
          const isItalic = /italic|oblique|\bit\b/.test(styleHint);

          // If a single PDF text run packs multiple cells separated by tabs, 2+ spaces, or a rendered vertical table line, split into sub-runs
          const hasMultiSpaceOrTab = /\t|\s{2,}/.test(fullStr);
          if (hasMultiSpaceOrTab) {
            const subRegex = /\S+(?: \S+)*/g;
            let m: RegExpExecArray | null;
            const totalChars = Math.max(1, fullStr.length);
            while ((m = subRegex.exec(fullStr)) !== null) {
              const seg = m[0];
              const subX = baseX + (m.index / totalChars) * totalW;
              const subW = Math.max(4, (seg.length / totalChars) * totalW);
              rawRuns.push({
                str: seg,
                x: subX,
                baselineY,
                yTop,
                w: subW,
                h: fontHeight * 1.12,
                fontSize: Math.round(fontHeight * 10) / 10,
                fontName,
                isBold,
                isItalic,
                order: runIdx++,
              });
            }
          } else {
            // Trim leading/trailing whitespace offsets proportionally so span edges sit tightly on visible glyphs
            const leadSpaces = fullStr.length - fullStr.trimStart().length;
            const trimmed = fullStr.trim();
            const ratioStart = leadSpaces / Math.max(1, fullStr.length);
            const ratioLen = trimmed.length / Math.max(1, fullStr.length);
            const trimX = baseX + ratioStart * totalW;
            const trimW = Math.max(2, ratioLen * totalW);

            // Also split single-space runs if a vertical table gridline cuts through a space on the rendered canvas
            if (pagePixels && trimmed.includes(" ") && trimW > fontHeight * 3.5) {
              const words = trimmed.split(" ");
              let charCursor = 0;
              const totalLen = Math.max(1, trimmed.length);
              let groupStartChar = 0;
              let groupWords: string[] = [];

              const pushGroup = (endChar: number) => {
                if (groupWords.length === 0) return;
                const seg = groupWords.join(" ");
                const segX = trimX + (groupStartChar / totalLen) * trimW;
                const segW = Math.max(4, ((endChar - groupStartChar) / totalLen) * trimW);
                rawRuns.push({
                  str: seg,
                  x: segX,
                  baselineY,
                  yTop,
                  w: segW,
                  h: fontHeight * 1.12,
                  fontSize: Math.round(fontHeight * 10) / 10,
                  fontName,
                  isBold,
                  isItalic,
                  order: runIdx++,
                });
                groupWords = [];
              };

              for (let wi = 0; wi < words.length; wi++) {
                const word = words[wi];
                const wordStart = charCursor;
                const wordEnd = charCursor + word.length;
                if (groupWords.length > 0) {
                  const spaceCenterX = trimX + ((wordStart - 0.5) / totalLen) * trimW;
                  const probePad = Math.max(1.8, fontHeight * 0.25);
                  const splitHere = hasVerticalBorderBetween(
                    pagePixels,
                    canvas.width,
                    canvas.height,
                    (spaceCenterX - probePad) / baseViewport.width,
                    (spaceCenterX + probePad) / baseViewport.width,
                    yTop / baseViewport.height,
                    (yTop + fontHeight * 1.12) / baseViewport.height
                  );
                  if (splitHere) {
                    pushGroup(wordStart - 1);
                    groupStartChar = wordStart;
                  }
                } else {
                  groupStartChar = wordStart;
                }
                groupWords.push(word);
                charCursor = wordEnd + 1;
              }
              pushGroup(trimmed.length);
            } else {
              rawRuns.push({
                str: trimmed,
                x: trimX,
                baselineY,
                yTop,
                w: trimW,
                h: fontHeight * 1.12,
                fontSize: Math.round(fontHeight * 10) / 10,
                fontName,
                isBold,
                isItalic,
                order: runIdx++,
              });
            }
          }
        }

        // Cluster runs by baselineY first (avoids non-transitive comparator bugs & preserves Devanagari ligatures/matras)
        const sortedByY = [...rawRuns].sort((a, b) => a.baselineY - b.baselineY || a.x - b.x);
        const lineClusters: Array<{ baselineY: number; fontSize: number; runs: RawRun[] }> = [];
        for (const r of sortedByY) {
          let matched: { baselineY: number; fontSize: number; runs: RawRun[] } | null = null;
          for (let i = lineClusters.length - 1; i >= 0; i--) {
            const c = lineClusters[i];
            const tol = Math.max(3.5, Math.min(c.fontSize, r.fontSize) * 0.42);
            if (Math.abs(c.baselineY - r.baselineY) <= tol) {
              matched = c;
              break;
            }
            if (r.baselineY - c.baselineY > 18) break;
          }
          if (matched) {
            matched.runs.push(r);
            matched.baselineY =
              (matched.baselineY * (matched.runs.length - 1) + r.baselineY) / matched.runs.length;
          } else {
            lineClusters.push({ baselineY: r.baselineY, fontSize: r.fontSize, runs: [r] });
          }
        }

        const merged: DetectedPdfTextSpan[] = [];
        for (const line of lineClusters) {
          // Sort left-to-right within each baseline row, preserving original PDF stream order for overlapping matras
          line.runs.sort((a, b) => (Math.abs(a.x - b.x) < 0.8 ? a.order - b.order : a.x - b.x));

          let acc: {
            text: string;
            left: number;
            right: number;
            top: number;
            bottom: number;
            fontSizeSum: number;
            count: number;
            isBold: boolean;
            isItalic: boolean;
          } | null = null;

          const flushAcc = () => {
            if (!acc) return;
            const trimmed = acc.text.trim();
            if (!trimmed) {
              acc = null;
              return;
            }
            const widthPt = Math.max(6, acc.right - acc.left);
            const heightPt = Math.max(7, acc.bottom - acc.top);
            const avgFont = acc.fontSizeSum / Math.max(1, acc.count);
            const xNorm = Math.max(0, Math.min(0.98, acc.left / baseViewport.width));
            const yNorm = Math.max(0, Math.min(0.98, acc.top / baseViewport.height));
            merged.push({
              id: `span_p${currentPage}_${merged.length}`,
              text: trimmed,
              xNorm,
              yNorm,
              wNorm: Math.max(0.012, Math.min(1 - xNorm, widthPt / baseViewport.width)),
              hNorm: Math.max(0.01, Math.min(0.2, heightPt / baseViewport.height)),
              widthPt,
              heightPt,
              fontSizePt: Math.max(6.5, Math.min(48, Math.round(avgFont * 2) / 2)),
              isBold: acc.isBold,
              isItalic: acc.isItalic,
            });
            acc = null;
          };

          for (const r of line.runs) {
            if (!acc) {
              acc = {
                text: r.str,
                left: r.x,
                right: r.x + r.w,
                top: r.yTop,
                bottom: r.yTop + r.h,
                fontSizeSum: r.fontSize,
                count: 1,
                isBold: r.isBold,
                isItalic: r.isItalic,
              };
              continue;
            }

            const avgFont = acc.fontSizeSum / acc.count;
            const gap = r.x - acc.right;
            const similarSize = Math.abs(avgFont - r.fontSize) <= Math.max(2.0, avgFont * 0.22);
            // Tighter cell-word gap: keeps words inside one table cell unified, splits separate columns
            const maxMergeGap = Math.max(5.5, avgFont * 0.72);
            const minMergeGap = -avgFont * 1.05;

            // Check if a vertical table gridline separates acc and r on the rendered canvas
            const blockedByBorder =
              gap > 0.5 &&
              hasVerticalBorderBetween(
                pagePixels,
                canvas.width,
                canvas.height,
                acc.right / baseViewport.width,
                r.x / baseViewport.width,
                Math.min(acc.top, r.yTop) / baseViewport.height,
                Math.max(acc.bottom, r.yTop + r.h) / baseViewport.height
              );

            if (similarSize && !blockedByBorder && gap >= minMergeGap && gap <= maxMergeGap) {
              const isCombiningNext = DEVANAGARI_COMBINING_RE.test(r.str);
              const needsSpace =
                !isCombiningNext &&
                gap > avgFont * 0.22 &&
                !acc.text.endsWith(" ") &&
                !r.str.startsWith(" ");
              acc.text = acc.text + (needsSpace ? " " : "") + r.str;
              acc.left = Math.min(acc.left, r.x);
              acc.right = Math.max(acc.right, r.x + r.w);
              acc.top = Math.min(acc.top, r.yTop);
              acc.bottom = Math.max(acc.bottom, r.yTop + r.h);
              acc.fontSizeSum += r.fontSize;
              acc.count += 1;
            } else {
              flushAcc();
              acc = {
                text: r.str,
                left: r.x,
                right: r.x + r.w,
                top: r.yTop,
                bottom: r.yTop + r.h,
                fontSizeSum: r.fontSize,
                count: 1,
                isBold: r.isBold,
                isItalic: r.isItalic,
              };
            }
          }
          flushAcc();
        }
        setDetectedSpans(merged);
      } catch (err: any) {
        if (err?.name !== "RenderingCancelledException" && !cancelled) {
          console.error("PDF editor render error:", err);
        }
      }
    };
    renderActivePage();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, currentPage, zoom]);

  // Global pointer move/up/cancel for dragging or resizing selected items (desktop mouse + mobile touch/stylus)
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const op = dragOpRef.current;
      const stage = pageStageRef.current;
      if (!op || !stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxPx = e.clientX - op.startClientX;
      const dyPx = e.clientY - op.startClientY;
      if (!op.moved && (Math.abs(dxPx) > 1 || Math.abs(dyPx) > 1)) op.moved = true;
      const dxNorm = dxPx / rect.width;
      const dyNorm = dyPx / rect.height;

      const next = elementsRef.current.map((el) => {
        if (el.id !== op.id || el.kind === "pen") return el;
        if (op.type === "move") {
          return {
            ...el,
            xNorm: Math.max(0, Math.min(1 - el.wNorm, op.origX + dxNorm)),
            yNorm: Math.max(0, Math.min(1 - el.hNorm, op.origY + dyNorm)),
          };
        }

        const handle = op.handle || "se";
        const east = handle.includes("e");
        const south = handle.includes("s");
        const minW = 0.025;
        const minH = 0.018;
        const lockAspect = el.kind === "image" && !e.shiftKey;

        if (lockAspect) {
          // Inserted images keep their aspect ratio by default; hold Shift to stretch freely
          const wPx0 = Math.max(1, op.origW * rect.width);
          const hPx0 = Math.max(1, op.origH * rect.height);
          const scaleW = (wPx0 + (east ? dxPx : -dxPx)) / wPx0;
          const scaleH = (hPx0 + (south ? dyPx : -dyPx)) / hPx0;
          let targetScale = Math.abs(scaleW - 1) >= Math.abs(scaleH - 1) ? scaleW : scaleH;
          if (!Number.isFinite(targetScale) || targetScale <= 0) targetScale = 1;
          const rightEdge = op.origX + op.origW;
          const bottomEdge = op.origY + op.origH;
          const maxW = east ? 1 - op.origX : rightEdge;
          const maxH = south ? 1 - op.origY : bottomEdge;
          const minScale = Math.max(minW / Math.max(0.001, op.origW), minH / Math.max(0.001, op.origH), 0.05);
          const maxScale = Math.max(minScale, Math.min(maxW / Math.max(0.001, op.origW), maxH / Math.max(0.001, op.origH)));
          targetScale = Math.max(minScale, Math.min(maxScale, targetScale));
          const newW = op.origW * targetScale;
          const newH = op.origH * targetScale;
          return {
            ...el,
            xNorm: east ? op.origX : rightEdge - newW,
            yNorm: south ? op.origY : bottomEdge - newH,
            wNorm: newW,
            hNorm: newH,
          };
        }

        // Free resize from any corner; the opposite corner/edge stays anchored
        let newX = op.origX;
        let newY = op.origY;
        let newW = op.origW;
        let newH = op.origH;
        if (east) {
          newW = Math.max(minW, Math.min(1 - op.origX, op.origW + dxNorm));
        } else {
          const rightEdge = op.origX + op.origW;
          newW = Math.max(minW, Math.min(rightEdge, op.origW - dxNorm));
          newX = rightEdge - newW;
        }
        if (south) {
          newH = Math.max(minH, Math.min(1 - op.origY, op.origH + dyNorm));
        } else {
          const bottomEdge = op.origY + op.origH;
          newH = Math.max(minH, Math.min(bottomEdge, op.origH - dyNorm));
          newY = bottomEdge - newH;
        }
        return { ...el, xNorm: newX, yNorm: newY, wNorm: newW, hNorm: newH };
      });

      // Keep the ref in sync during the gesture so pointerup does not snap back to old geometry
      elementsRef.current = next;
      setElements(next);
    };

    const onPointerUp = () => {
      const op = dragOpRef.current;
      if (!op) return;
      dragOpRef.current = null;
      if (op.moved) {
        const updated = elementsRef.current.map((el) =>
          el.id === op.id && el.kind === "text" ? { ...el, isModified: true } : el
        );
        elementsRef.current = updated;
        setElements(updated);
        const nextUndo = [...undoStackRef.current.slice(-39), op.snapshotBefore];
        undoStackRef.current = nextUndo;
        redoStackRef.current = [];
        setUndoStack(nextUndo);
        setRedoStack([]);
        setLastExported(null);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, []);

  const getStageNormalizedCoords = (e: React.PointerEvent): { xNorm: number; yNorm: number } | null => {
    const stage = pageStageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      xNorm: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      yNorm: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  // Click an existing detected PDF text span to edit it directly in-place (non-destructive if untouched!)
  const handleStartEditSpan = (span: DetectedPdfTextSpan, e: React.MouseEvent) => {
    e.stopPropagation();
    const existing = elementsRef.current.find(
      (el): el is TextEditElement =>
        el.kind === "text" && el.page === currentPage && el.replacesSpanId === span.id
    );
    if (existing) {
      cleanupUnmodifiedOverlays(existing.id);
      setSelectedId(existing.id);
      setEditingTextId(existing.id);
      return;
    }

    const sampledBg = sampleCanvasBackgroundHex(
      pdfCanvasRef.current,
      span.xNorm,
      span.yNorm,
      span.wNorm,
      span.hNorm
    );
    const sampledInkColor = sampleCanvasTextColorHex(
      pdfCanvasRef.current,
      span.xNorm,
      span.yNorm,
      span.wNorm,
      span.hNorm,
      sampledBg
    );
    const calibratedFontSizePt = calibrateVisualFontSizePt(
      span.text,
      span.fontSizePt,
      span.widthPt,
      defaultFontFamily
    );
    // Keep cover patch strictly tight to text glyphs so adjacent table gridlines stay 100% untouched
    const padX = 0.0012;
    const padY = 0.0005;
    const xNorm = Math.max(0, span.xNorm - padX);
    const yNorm = Math.max(0, span.yNorm - padY);
    const wNorm = Math.min(1 - xNorm, Math.max(span.wNorm + padX * 2, 0.018));
    const hNorm = Math.min(0.25, Math.max(0.01, span.hNorm + padY * 2));

    const newEl: TextEditElement = {
      id: uid("txt"),
      kind: "text",
      page: currentPage,
      xNorm,
      yNorm,
      wNorm,
      hNorm,
      text: span.text,
      originalText: span.text,
      isModified: false,
      fontSizePt: calibratedFontSizePt,
      color: sampledInkColor,
      bgColor: sampledBg,
      fontFamily: defaultFontFamily,
      bold: Boolean(span.isBold),
      italic: Boolean(span.isItalic),
      replacesSpanId: span.id,
    };

    // Clean any other untouched provisional spans first, and insert this provisional edit without polluting Undo
    const cleaned = elementsRef.current.filter((el) => {
      if (el.kind !== "text") return true;
      if (el.replacesSpanId) return Boolean(el.isModified) || el.text !== el.originalText;
      return el.text.trim().length > 0;
    });
    setElements([...cleaned, newEl]);
    setSelectedId(newEl.id);
    setEditingTextId(newEl.id);
  };

  // Unified pointer interactions on the blank page stage (mouse + touch + stylus)
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const pt = getStageNormalizedCoords(e);
    if (!pt) return;

    if (activeTool === "select") {
      cleanupUnmodifiedOverlays(null);
      setSelectedId(null);
      setEditingTextId(null);
      return;
    }

    if (activeTool === "edit-text") {
      // Native text PDFs use the clickable detected hotspots (which handle their own clicks)
      if (detectedSpans.length > 0) {
        cleanupUnmodifiedOverlays(null);
        setSelectedId(null);
        setEditingTextId(null);
        return;
      }
      // Scanned / image-only pages have no real text layer: clicking places an inline
      // replacement box with a paper-coloured cover + sampled ink colour so "Edit Text" works there too.
      // preventDefault stops the browser's mousedown focus change from blurring the freshly mounted textarea.
      e.preventDefault();
      cleanupUnmodifiedOverlays(null);
      const lineHeightNorm = Math.max(
        0.018,
        Math.min(0.08, (defaultFontSize * 1.28) / Math.max(1, pageSizePt.height))
      );
      const wNorm = 0.24;
      const xNorm = Math.max(0, Math.min(1 - wNorm, pt.xNorm - 0.01));
      const yNorm = Math.max(0, Math.min(1 - lineHeightNorm, pt.yNorm - lineHeightNorm / 2));
      const probeW = Math.max(0.08, Math.min(0.3, 1 - xNorm));
      const probeH = Math.max(0.03, lineHeightNorm);
      const coverBg = sampleCanvasBackgroundHex(pdfCanvasRef.current, xNorm, yNorm, probeW, probeH);
      const sampledInk = sampleCanvasTextColorHex(
        pdfCanvasRef.current,
        xNorm,
        yNorm,
        probeW,
        probeH,
        coverBg
      );
      const newEl: TextEditElement = {
        id: uid("txt"),
        kind: "text",
        page: currentPage,
        xNorm,
        yNorm,
        wNorm,
        hNorm: lineHeightNorm,
        text: "",
        isModified: true,
        fontSizePt: defaultFontSize,
        color: sampledInk || defaultColor,
        bgColor: coverBg || "#ffffff",
        fontFamily: defaultFontFamily,
        bold: defaultBold,
        italic: defaultItalic,
      };
      commitElements([...elementsRef.current, newEl]);
      setSelectedId(newEl.id);
      setEditingTextId(newEl.id);
      return;
    }

    if (activeTool === "add-text") {
      cleanupUnmodifiedOverlays(null);
      const lineHeightNorm = Math.max(0.018, (defaultFontSize * 1.25) / Math.max(1, pageSizePt.height));
      const newEl: TextEditElement = {
        id: uid("txt"),
        kind: "text",
        page: currentPage,
        xNorm: Math.min(0.8, pt.xNorm),
        yNorm: Math.min(0.95, pt.yNorm),
        wNorm: 0.18,
        hNorm: lineHeightNorm,
        text: "",
        isModified: true,
        fontSizePt: defaultFontSize,
        color: defaultColor,
        bgColor: "transparent",
        fontFamily: defaultFontFamily,
        bold: defaultBold,
        italic: defaultItalic,
      };
      commitElements([...elementsRef.current, newEl]);
      setSelectedId(newEl.id);
      setEditingTextId(newEl.id);
      setActiveTool("select");
      return;
    }

    if (activeTool === "check" || activeTool === "cross") {
      const sizeW = 0.032;
      const sizeH = sizeW * (pageSizePt.width / Math.max(1, pageSizePt.height));
      const sym: SymbolEditElement = {
        id: uid(activeTool),
        kind: activeTool,
        page: currentPage,
        xNorm: Math.max(0, Math.min(1 - sizeW, pt.xNorm - sizeW / 2)),
        yNorm: Math.max(0, Math.min(1 - sizeH, pt.yNorm - sizeH / 2)),
        wNorm: sizeW,
        hNorm: sizeH,
        color: activeTool === "check" ? "#15803d" : "#dc2626",
      };
      commitElements([...elementsRef.current, sym]);
      setSelectedId(sym.id);
      return;
    }

    if (activeTool === "whiteout" || activeTool === "highlight" || activeTool === "rect") {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }
      setSelectedId(null);
      setEditingTextId(null);
      setDraftBox({
        startX: pt.xNorm,
        startY: pt.yNorm,
        curX: pt.xNorm,
        curY: pt.yNorm,
      });
      return;
    }

    if (activeTool === "pen") {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }
      setSelectedId(null);
      setEditingTextId(null);
      setDraftPen([pt]);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draftBox && !draftPen) return;
    const pt = getStageNormalizedCoords(e);
    if (!pt) return;
    if (draftBox) {
      setDraftBox((prev) => (prev ? { ...prev, curX: pt.xNorm, curY: pt.yNorm } : null));
    } else if (draftPen) {
      setDraftPen((prev) => (prev ? [...prev, pt] : null));
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if pointer capture was already released
    }

    if (draftBox) {
      const xNorm = Math.min(draftBox.startX, draftBox.curX);
      const yNorm = Math.min(draftBox.startY, draftBox.curY);
      const wNorm = Math.abs(draftBox.curX - draftBox.startX);
      const hNorm = Math.abs(draftBox.curY - draftBox.startY);
      setDraftBox(null);

      if (wNorm > 0.01 && hNorm > 0.008) {
        let color = "#ffffff";
        let opacity = 1;
        let strokeColor: string | undefined;
        if (activeTool === "whiteout") {
          color = defaultBgColor === "transparent" ? "#ffffff" : defaultBgColor;
          opacity = 1;
        } else if (activeTool === "highlight") {
          color = "#fde047";
          opacity = 0.42;
        } else {
          color = "transparent";
          strokeColor = defaultColor;
          opacity = 1;
        }
        const boxEl: BoxEditElement = {
          id: uid(activeTool),
          kind: activeTool as "whiteout" | "highlight" | "rect",
          page: currentPage,
          xNorm,
          yNorm,
          wNorm,
          hNorm,
          color,
          strokeColor,
          opacity,
        };
        commitElements([...elementsRef.current, boxEl]);
        setSelectedId(boxEl.id);
      }
    }

    if (draftPen) {
      const pts = draftPen;
      setDraftPen(null);
      if (pts.length >= 2) {
        const penEl: PenEditElement = {
          id: uid("pen"),
          kind: "pen",
          page: currentPage,
          points: pts,
          color: defaultColor,
          widthPt: penWidth,
        };
        commitElements([...elementsRef.current, penEl]);
        setSelectedId(penEl.id);
      }
    }
  };

  // Add an image data URL as an editable element (selected so resize/align/repair work immediately)
  const addImageElementToPage = (dataUrl: string, naturalWidth: number, naturalHeight: number) => {
    const aspect = naturalWidth / Math.max(1, naturalHeight);
    const pageAspect = pageSizePt.width / Math.max(1, pageSizePt.height);
    const wNorm = 0.24;
    const hNorm = Math.min(0.45, Math.max(0.05, (wNorm * pageAspect) / Math.max(0.2, aspect)));
    const imgEl: ImageEditElement = {
      id: uid("img"),
      kind: "image",
      page: currentPage,
      xNorm: 0.36,
      yNorm: 0.35,
      wNorm,
      hNorm,
      dataUrl,
      opacity: 1,
    };
    commitElements([...elementsRef.current, imgEl]);
    setSelectedId(imgEl.id);
    setActiveTool("select");
    return imgEl;
  };

  const readImageFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      const fail = () =>
        reject(new Error("Could not read that image file from this device. Please try again."));
      reader.onerror = fail;
      reader.onabort = fail;
      reader.onload = (ev) => {
        const dataUrl = ev.target?.result as string;
        if (!dataUrl) fail();
        else resolve(dataUrl);
      };
      reader.readAsDataURL(file);
    });

  const probeImageDimensions = (dataUrl: string): Promise<{ width: number; height: number }> =>
    new Promise((resolve, reject) => {
      const probe = new Image();
      probe.onerror = () =>
        reject(new Error("That image could not be decoded. Please choose a different PNG or JPG file."));
      probe.onload = () =>
        resolve({ width: probe.naturalWidth || probe.width, height: probe.naturalHeight || probe.height });
      probe.src = dataUrl;
    });

  const validateImageFile = (file: File | null | undefined): file is File => {
    if (!file) return false;
    if (!file.type || !file.type.startsWith("image/")) {
      setErrorMsg("Please choose an image file (PNG, JPG or WEBP) to insert into the PDF.");
      return false;
    }
    if (file.size > 20 * 1024 * 1024) {
      setErrorMsg("Image is too large to insert (maximum 20 MB). Resize the image and try again.");
      return false;
    }
    return true;
  };

  // Insert an image (logo, photo, signature PNG/JPG) onto current page
  const handleInsertImageFile = async (file: File | null | undefined) => {
    if (!validateImageFile(file)) return;
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      const dims = await probeImageDimensions(dataUrl);
      setErrorMsg(null);
      addImageElementToPage(dataUrl, dims.width, dims.height);
      setSuccessMsg(
        "Image inserted — drag it to move, drag any corner to resize, or use the align buttons in the toolbar."
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not insert that image.");
    }
  };

  // Upload a scanned image/photo, repair it automatically (straighten, whiten paper, shadows, edge specks) and insert it
  const handleRepairAndInsertImageFile = async (file: File | null | undefined) => {
    if (!validateImageFile(file)) return;
    if (repairingImageId) return;
    setRepairingImageId("__insert__");
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const rawDataUrl = await readImageFileAsDataUrl(file);
      const result = await repairImageDataUrl(rawDataUrl);
      addImageElementToPage(result.dataUrl, result.width, result.height);
      if (!result.changed) {
        setSuccessMsg(
          "Image check done — it already looks clean. Inserted without changes — drag corners to resize or align it."
        );
      } else {
        const parts: string[] = [];
        if (Math.abs(result.skewAngleDeg) >= 0.15) {
          parts.push(`deskewed ${Math.abs(result.skewAngleDeg).toFixed(2)}°`);
        }
        if (result.issues.some((i) => i.code === "paper")) {
          parts.push(`paper whitened (${Math.round(result.paperLuminance)} → 255)`);
        }
        if (result.issues.some((i) => i.code === "lighting")) parts.push("shadows cleaned");
        if (result.borderCleanedPixels > 20) parts.push("edge smudges removed");
        if (result.hadTransparency) parts.push("transparency preserved");
        setSuccessMsg(
          `Image repaired${parts.length ? " — " + parts.join(" · ") : ""} & inserted. Drag corners to resize or use align buttons.`
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not repair that image.");
    } finally {
      setRepairingImageId(null);
    }
  };

  // One-click repair for an already-inserted image element
  const handleRepairSelectedImage = async () => {
    const target = elementsRef.current.find((el) => el.id === selectedId);
    if (!target || target.kind !== "image" || repairingImageId) return;
    setRepairingImageId(target.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await repairImageDataUrl(target.dataUrl);
      if (!result.changed) {
        setSuccessMsg(
          "Image check done — this image already has clean paper and straight edges, no repair needed."
        );
        return;
      }
      updateSelectedElement({ dataUrl: result.dataUrl });
      const parts: string[] = [];
      if (Math.abs(result.skewAngleDeg) >= 0.15) {
        parts.push(`deskewed ${Math.abs(result.skewAngleDeg).toFixed(2)}°`);
      }
      if (result.issues.some((i) => i.code === "paper")) {
        parts.push(`paper whitened (${Math.round(result.paperLuminance)} → 255)`);
      }
      if (result.issues.some((i) => i.code === "lighting")) parts.push("shadows cleaned");
      if (result.borderCleanedPixels > 20) parts.push("edge smudges removed");
      if (result.hadTransparency) parts.push("transparency preserved");
      setSuccessMsg(
        `Image repaired${parts.length ? " — " + parts.join(" · ") : ""}. Drag corners to resize or align it.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not repair this image.");
    } finally {
      setRepairingImageId(null);
    }
  };

  // Align the selected element to page edges / center
  const alignSelectedElement = (axis: "left" | "center" | "right" | "top" | "middle" | "bottom") => {
    const target = elementsRef.current.find((el) => el.id === selectedId);
    if (!target || target.kind === "pen") return;
    if (axis === "left") updateSelectedElement({ xNorm: 0 });
    else if (axis === "center") updateSelectedElement({ xNorm: Math.max(0, (1 - target.wNorm) / 2) });
    else if (axis === "right") updateSelectedElement({ xNorm: Math.max(0, 1 - target.wNorm) });
    else if (axis === "top") updateSelectedElement({ yNorm: 0 });
    else if (axis === "middle") updateSelectedElement({ yNorm: Math.max(0, (1 - target.hNorm) / 2) });
    else if (axis === "bottom") updateSelectedElement({ yNorm: Math.max(0, 1 - target.hNorm) });
  };

  const updateSelectedElement = (patch: Partial<PdfEditElement>, recordUndo = true) => {
    if (!selectedId) return;
    const currentList = elementsRef.current;
    const target = currentList.find((el) => el.id === selectedId);
    const becameModified =
      target?.kind === "text" && !target.isModified && ("text" in patch || "fontSizePt" in patch || "color" in patch || "bgColor" in patch || "bold" in patch || "italic" in patch || "fontFamily" in patch);

    const next = currentList.map((el) => {
      if (el.id !== selectedId) return el;
      const merged = { ...el, ...patch } as PdfEditElement;
      if (merged.kind === "text") {
        merged.isModified = true;
        // Auto-expand box width smoothly if user types longer text so numbers/names never wrap mid-word
        if ("text" in patch || "fontSizePt" in patch || "fontFamily" in patch || "bold" in patch) {
          const neededWidthPt =
            measureBrowserTextWidthPt(
              merged.text || " ",
              merged.fontSizePt,
              merged.fontFamily,
              merged.bold,
              merged.italic
            ) + 8;
          const neededWNorm = neededWidthPt / Math.max(1, pageSizePt.width);
          if (neededWNorm > merged.wNorm) {
            merged.wNorm = Math.min(1 - merged.xNorm, neededWNorm);
          }
          const lineCount = Math.max(1, merged.text.split("\n").length);
          if (lineCount > 1) {
            const neededHNorm = (lineCount * merged.fontSizePt * 1.2) / Math.max(1, pageSizePt.height);
            if (neededHNorm > merged.hNorm) {
              merged.hNorm = Math.min(1 - merged.yNorm, neededHNorm);
            }
          }
        }
      }
      return merged;
    });

    if (recordUndo || becameModified) {
      // If a provisional span just became modified for the first time, record the pre-span snapshot in Undo
      const snapshotBefore =
        becameModified && target?.kind === "text" && target.replacesSpanId
          ? currentList.filter((el) => el.id !== target.id)
          : currentList;
      setUndoStack((prev) => {
        const nextUndo = [...prev.slice(-39), snapshotBefore];
        undoStackRef.current = nextUndo;
        return nextUndo;
      });
      redoStackRef.current = [];
      setRedoStack([]);
      elementsRef.current = next;
      setElements(next);
      setLastExported(null);
    } else {
      elementsRef.current = next;
      setElements(next);
      setLastExported(null);
    }
  };

  // Export edited PDF preserving original crisp vector pages
  const handleExportEditedPdf = async (sendToSignAfter = false) => {
    if (!pdfBytes || !pdfDoc) return;
    setIsExporting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      let outDoc: PDFDocument;
      try {
        outDoc = await PDFDocument.load(pdfBytes.slice(), {
          password: pdfPassword ?? "",
        });
        if (outDoc.isEncrypted) {
          throw new Error("Encrypted PDF requires raster fallback.");
        }
      } catch {
        // Fallback for exotic encrypted PDFs: rasterize unlocked pages cleanly via pdf.js at 200 DPI
        outDoc = await PDFDocument.create();
        for (let pNum = 1; pNum <= pdfDoc.numPages; pNum++) {
          const p = await pdfDoc.getPage(pNum);
          const vp1 = p.getViewport({ scale: 1 });
          const vpRender = p.getViewport({ scale: 200 / 72 });
          const tmp = document.createElement("canvas");
          tmp.width = Math.round(vpRender.width);
          tmp.height = Math.round(vpRender.height);
          const tCtx = tmp.getContext("2d");
          if (tCtx) {
            tCtx.fillStyle = "#ffffff";
            tCtx.fillRect(0, 0, tmp.width, tmp.height);
            await p.render({ canvasContext: tCtx, viewport: vpRender }).promise;
            const jpgUrl = tmp.toDataURL("image/jpeg", 0.92);
            const jpgBytes = Uint8Array.from(atob(jpgUrl.split(",")[1]), (c) => c.charCodeAt(0));
            const embedded = await outDoc.embedJpg(jpgBytes);
            const newPage = outDoc.addPage([vp1.width, vp1.height]);
            newPage.drawImage(embedded, { x: 0, y: 0, width: vp1.width, height: vp1.height });
          }
        }
      }

      const fontCache = new Map<string, any>();
      const getStdFont = async (family: FontFamilyKey, bold: boolean, italic: boolean) => {
        const key = `${family}_${bold ? "b" : ""}_${italic ? "i" : ""}`;
        if (fontCache.has(key)) return fontCache.get(key);
        let std = StandardFonts.Helvetica;
        if (family === "sans") {
          if (bold && italic) std = StandardFonts.HelveticaBoldOblique;
          else if (bold) std = StandardFonts.HelveticaBold;
          else if (italic) std = StandardFonts.HelveticaOblique;
          else std = StandardFonts.Helvetica;
        } else if (family === "serif") {
          if (bold && italic) std = StandardFonts.TimesRomanBoldItalic;
          else if (bold) std = StandardFonts.TimesRomanBold;
          else if (italic) std = StandardFonts.TimesRomanItalic;
          else std = StandardFonts.TimesRoman;
        } else {
          if (bold && italic) std = StandardFonts.CourierBoldOblique;
          else if (bold) std = StandardFonts.CourierBold;
          else if (italic) std = StandardFonts.CourierOblique;
          else std = StandardFonts.Courier;
        }
        const loaded = await outDoc.embedFont(std);
        fontCache.set(key, loaded);
        return loaded;
      };

      const pages = outDoc.getPages();

      for (const el of elements) {
        const page: PDFPage | undefined = pages[el.page - 1];
        if (!page) continue;

        const box = page.getCropBox() || page.getMediaBox();
        const rot = page.getRotation().angle || 0;

        if (el.kind === "whiteout" || el.kind === "highlight" || el.kind === "rect") {
          const r = visualRectToPdfRect(el.xNorm, el.yNorm, el.wNorm, el.hNorm, box, rot);
          page.drawRectangle({
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            ...(el.color !== "transparent"
              ? { color: hexToRgbUnit(el.color), opacity: el.opacity }
              : {}),
            ...(el.strokeColor
              ? { borderColor: hexToRgbUnit(el.strokeColor), borderWidth: 1.5, borderOpacity: el.opacity }
              : {}),
          });
        } else if (el.kind === "check" || el.kind === "cross") {
          const col = hexToRgbUnit(el.color);
          const thickness = Math.max(1.8, Math.min(4, el.wNorm * box.width * 0.14));
          if (el.kind === "check") {
            const pA = visualNormToPdfPoint(el.xNorm + el.wNorm * 0.14, el.yNorm + el.hNorm * 0.54, box, rot);
            const pB = visualNormToPdfPoint(el.xNorm + el.wNorm * 0.42, el.yNorm + el.hNorm * 0.82, box, rot);
            const pC = visualNormToPdfPoint(el.xNorm + el.wNorm * 0.88, el.yNorm + el.hNorm * 0.2, box, rot);
            page.drawLine({ start: pA, end: pB, color: col, thickness });
            page.drawLine({ start: pB, end: pC, color: col, thickness });
          } else {
            const p1 = visualNormToPdfPoint(el.xNorm + el.wNorm * 0.18, el.yNorm + el.hNorm * 0.18, box, rot);
            const p2 = visualNormToPdfPoint(el.xNorm + el.wNorm * 0.82, el.yNorm + el.hNorm * 0.82, box, rot);
            const p3 = visualNormToPdfPoint(el.xNorm + el.wNorm * 0.82, el.yNorm + el.hNorm * 0.18, box, rot);
            const p4 = visualNormToPdfPoint(el.xNorm + el.wNorm * 0.18, el.yNorm + el.hNorm * 0.82, box, rot);
            page.drawLine({ start: p1, end: p2, color: col, thickness });
            page.drawLine({ start: p3, end: p4, color: col, thickness });
          }
        } else if (el.kind === "pen") {
          const col = hexToRgbUnit(el.color);
          for (let i = 1; i < el.points.length; i++) {
            const a = visualNormToPdfPoint(el.points[i - 1].xNorm, el.points[i - 1].yNorm, box, rot);
            const b = visualNormToPdfPoint(el.points[i].xNorm, el.points[i].yNorm, box, rot);
            page.drawLine({ start: a, end: b, color: col, thickness: el.widthPt });
          }
        } else if (el.kind === "image") {
          const embedded = await embedAnyDataUrlInPdf(outDoc, el.dataUrl);
          if (!embedded) continue;
          const r = visualRectToPdfRect(el.xNorm, el.yNorm, el.wNorm, el.hNorm, box, rot);
          const rotNorm = ((rot % 360) + 360) % 360;
          if (rotNorm === 0) {
            page.drawImage(embedded, {
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              opacity: el.opacity,
            });
          } else {
            const anchor = visualNormToPdfPoint(el.xNorm, el.yNorm + el.hNorm, box, rot);
            const isQuarterTurn = rotNorm === 90 || rotNorm === 270;
            page.drawImage(embedded, {
              x: anchor.x,
              y: anchor.y,
              width: isQuarterTurn ? r.height : r.width,
              height: isQuarterTurn ? r.width : r.height,
              rotate: degrees(rotNorm),
              opacity: el.opacity,
            });
          }
        } else if (el.kind === "text") {
          // Skip untouched provisional overlays or empty text boxes on export
          if (el.replacesSpanId && !el.isModified && el.text === el.originalText) continue;
          if (!el.replacesSpanId && !el.text.trim()) continue;

          // Draw tight solid cover background patch first (masking replaced text without hitting table lines)
          const r = visualRectToPdfRect(el.xNorm, el.yNorm, el.wNorm, el.hNorm, box, rot);
          if (el.bgColor && el.bgColor !== "transparent") {
            page.drawRectangle({
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              color: hexToRgbUnit(el.bgColor),
            });
          }

          if (!el.text.trim()) continue;

          if (isWinAnsiSafe(el.text) && ((rot % 360) + 360) % 360 === 0) {
            const font = await getStdFont(el.fontFamily, el.bold, el.italic);
            const lines = el.text.split("\n");
            const lineHeight = el.fontSizePt * 1.12;
            const startX = r.x + 1;
            const baselineY =
              lines.length === 1
                ? r.y + Math.max(1, (r.height - el.fontSizePt * 0.74) / 2)
                : r.y + r.height - el.fontSizePt * 0.88;
            lines.forEach((line, idx) => {
              page.drawText(line, {
                x: startX,
                y: baselineY - idx * lineHeight,
                size: el.fontSizePt,
                font,
                color: hexToRgbUnit(el.color),
              });
            });
          } else {
            // Crisp 3x supersampled PNG for Hindi / Devanagari / Unicode or rotated pages
            const pngBlock = renderTextBlockToPng(
              el.text,
              el.fontSizePt,
              el.color,
              el.fontFamily,
              el.bold,
              el.italic
            );
            if (pngBlock) {
              const embedded = await outDoc.embedPng(pngBlock.bytes);
              const rotNorm = ((rot % 360) + 360) % 360;
              if (rotNorm === 0) {
                const yCentered =
                  el.text.includes("\n")
                    ? r.y + r.height - pngBlock.heightPt
                    : r.y + (r.height - pngBlock.heightPt) / 2;
                page.drawImage(embedded, {
                  x: r.x + 0.5,
                  y: yCentered,
                  width: pngBlock.widthPt,
                  height: pngBlock.heightPt,
                });
              } else {
                const anchor = visualNormToPdfPoint(el.xNorm, el.yNorm + el.hNorm, box, rot);
                page.drawImage(embedded, {
                  x: anchor.x,
                  y: anchor.y,
                  width: pngBlock.widthPt,
                  height: pngBlock.heightPt,
                  rotate: degrees(rotNorm),
                });
              }
            }
          }
        }
      }

      const savedBytes = await outDoc.save();
      const outName = pdfFileName.replace(/\.pdf$/i, "") + "_edited.pdf";
      setLastExported({ bytes: savedBytes, name: outName });

      if (sendToSignAfter && onSendToSignStudio) {
        const fileObj = new File([savedBytes as BlobPart], outName, { type: "application/pdf" });
        onSendToSignStudio(fileObj);
      } else {
        downloadPdfBytes(savedBytes, outName);
        const committedCount = elements.filter((el) => {
          if (el.kind !== "text") return true;
          if (el.replacesSpanId) return Boolean(el.isModified) || el.text !== el.originalText;
          return el.text.trim().length > 0;
        }).length;
        setSuccessMsg(`Saved "${outName}" (${formatBytes(savedBytes.length)}) with ${committedCount} ${committedCount === 1 ? "edit" : "edits"}.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to export edited PDF.");
    } finally {
      setIsExporting(false);
    }
  };

  const selectedElement = elements.find((el) => el.id === selectedId) || null;
  const pageElements = elements.filter((el) => el.page === currentPage);
  const committedPageEditsCount = pageElements.filter((el) => {
    if (el.kind !== "text") return true;
    if (el.replacesSpanId) return Boolean(el.isModified) || el.text !== el.originalText;
    return el.text.trim().length > 0;
  }).length;
  const replacedSpanIdList: string[] = pageElements
    .filter((el): el is TextEditElement => el.kind === "text" && Boolean(el.replacesSpanId))
    .map((el) => el.replacesSpanId as string);
  const replacedSpanIds = new Set<string>(replacedSpanIdList);
  const activeTextSpans = useMemo(() => {
    if (textSelectMode === "word") {
      return detectedSpans.flatMap((span) => splitSpanIntoWords(span, pageSizePt.width));
    }
    return detectedSpans;
  }, [detectedSpans, textSelectMode, pageSizePt.width]);

  // Computed display dimensions of the interactive PDF page stage (auto-fits mobile width at 100% zoom)
  const desktopBaseWidthPx = Math.min(820, Math.max(460, pageSizePt.width * 1.15));
  const baseWidthPx =
    viewportWidth < 768
      ? Math.max(280, Math.min(desktopBaseWidthPx, viewportWidth - 36))
      : desktopBaseWidthPx;
  const stageWidthPx = Math.round(baseWidthPx * zoom);
  const stageHeightPx = Math.round(
    stageWidthPx * (pageSizePt.height / Math.max(1, pageSizePt.width))
  );

  // Scan-repair summary helpers
  const scannedPages = scanAnalyses.filter((a) => a.isLikelyScan);
  const pagesNeedingRepair = scanAnalyses.filter((a) => a.needsRepair);
  const queueNextPage = repairQueue?.pending[0]?.pageNumber ?? null;
  const queuePendingCount = repairQueue?.pending.length ?? 0;
  const queueRepairedCount = repairQueue?.details.length ?? 0;
  const scanIssueSummary = (() => {
    if (pagesNeedingRepair.length === 0) return "";
    const first = pagesNeedingRepair[0];
    const detail = first.issues.map((i) => i.label).join(" · ");
    if (pagesNeedingRepair.length === 1) return `Page ${first.pageNumber}: ${detail}`;
    return `${pagesNeedingRepair.length} of ${scanAnalyses.length} pages need cleanup (Page ${first.pageNumber}: ${detail})`;
  })();
  const repairDetailParts: string[] =
    lastScanRepair && lastScanRepair.details.length === 1
      ? (() => {
          const d = lastScanRepair.details[0];
          return [
            Math.abs(d.skewAngleDeg) >= 0.15
              ? `deskewed ${Math.abs(d.skewAngleDeg).toFixed(2)}°`
              : null,
            d.issues.some((i) => i.code === "paper")
              ? `paper whitened (${Math.round(d.paperLuminance)} → 255)`
              : null,
            d.issues.some((i) => i.code === "lighting")
              ? "shadows & wrinkles cleaned"
              : null,
            d.borderCleanedPixels > 200 ? "page edge artifacts removed" : null,
          ].filter((x): x is string => Boolean(x));
        })()
      : [];

  // EMPTY / UPLOAD STATE
  if (!pdfDoc) {
    return (
      <div className="p-5 sm:p-6 flex flex-col gap-5 flex-1 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Edit Any PDF Directly
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Click existing text to rewrite in-place · Add English or Hindi text · Whiteout mistakes · Highlight · Insert images &amp; tick marks
            </p>
          </div>
          <label className="px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            <span>Open PDF to Edit</span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              onChange={(e) => {
                handleFileUpload(e.target.files?.[0]);
                e.target.value = "";
              }}
              className="hidden"
            />
          </label>
        </div>

        {errorMsg && (
          <div className="flex items-center justify-between gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl px-3.5 py-2.5">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {errorMsg}
            </span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-red-500 hover:underline font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Password Prompt Card when user uploads a locked PDF */}
        {lockedFilePending ? (
          <div className="max-w-md mx-auto w-full my-6 p-6 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Lock className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  Password Protected PDF
                </h4>
                <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                  {lockedFilePending.name}
                </p>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                openPdfBytes(lockedFilePending.name, lockedFilePending.bytes, passwordInput);
              }}
              className="space-y-3"
            >
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter PDF password to unlock & edit..."
                autoFocus
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-white outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
              />
              {passwordError && (
                <p className="text-xs text-red-600 dark:text-red-400 font-medium">
                  {passwordError}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={isLoading || !passwordInput}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  {isLoading ? "Unlocking..." : "Unlock & Open Editor"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLockedFilePending(null);
                    setPasswordInput("");
                    setPasswordError("");
                  }}
                  className="py-2.5 px-3.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        ) : (
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              handleFileUpload(e.dataTransfer.files?.[0]);
            }}
            className={`border-2 border-dashed rounded-2xl p-10 text-center flex flex-col items-center justify-center gap-3 cursor-pointer transition-colors min-h-[260px] ${
              isDragOver
                ? "border-amber-500 bg-amber-50/40 dark:bg-amber-950/20"
                : "border-slate-300 dark:border-zinc-700 hover:border-amber-500 bg-slate-50/60 dark:bg-zinc-950/50"
            }`}
          >
            {isLoading ? (
              <Loader2 className="w-8 h-8 text-amber-600 animate-spin" />
            ) : (
              <FilePenLine className="w-9 h-9 text-amber-600 dark:text-amber-400" />
            )}
            <div className="space-y-1 max-w-md">
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {isLoading ? "Opening PDF..." : "Drop any PDF here to start editing"}
              </p>
              <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                Supports existing text editing, Hindi &amp; English text boxes, smart color-matched whiteout, highlights, form tick marks, freehand draw, and image/logo stamps.
              </p>
            </div>
            <input
              type="file"
              accept=".pdf,application/pdf"
              onChange={(e) => {
                handleFileUpload(e.target.files?.[0]);
                e.target.value = "";
              }}
              className="hidden"
            />
          </label>
        )}

        {/* Quick Feature Guide */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600 dark:text-zinc-400 pt-1">
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/60">
            <div className="font-bold text-slate-900 dark:text-zinc-100">
              1. Click Existing Text
            </div>
            <p className="mt-1 leading-relaxed">
              Click any detected line on the PDF to edit dates, names, amounts, or addresses with auto-matched background cover.
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/60">
            <div className="font-bold text-slate-900 dark:text-zinc-100">
              2. Whiteout &amp; Fill Forms
            </div>
            <p className="mt-1 leading-relaxed">
              Cover old entries cleanly, drop ✓ / ✕ checkboxes, highlight clauses, or paste logos and signatures anywhere.
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/60">
            <div className="font-bold text-slate-900 dark:text-zinc-100">
              3. Crisp Vector Download
            </div>
            <p className="mt-1 leading-relaxed">
              All edits are embedded cleanly into the original PDF locally with zero watermarks and zero quality loss.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Password prompt when changing to a password-protected PDF */}
      {lockedFilePending && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full p-6 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 space-y-4 shadow-xl">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Lock className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  Password Protected PDF
                </h4>
                <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                  {lockedFilePending.name}
                </p>
              </div>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void openPdfBytes(lockedFilePending.name, lockedFilePending.bytes, passwordInput);
              }}
              className="space-y-3"
            >
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter PDF password to unlock & edit..."
                autoFocus
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-white outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
              />
              {passwordError && (
                <p className="text-xs text-red-600 dark:text-red-400 font-medium">{passwordError}</p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={isLoading || !passwordInput}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  {isLoading ? "Unlocking..." : "Unlock & Open Editor"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLockedFilePending(null);
                    setPasswordInput("");
                    setPasswordError("");
                  }}
                  className="py-2.5 px-3.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 1. EDITOR TOP ACTION BAR (File, Undo/Redo, Page Nav, Zoom, Export) */}
      <div className="px-3.5 py-2 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-950/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            title={pdfFileName}
            className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[160px] sm:max-w-[210px]"
          >
            {pdfFileName}
          </span>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400 whitespace-nowrap">
            {(() => {
              const count = elements.filter((el) => {
                if (el.kind !== "text") return true;
                if (el.replacesSpanId) return Boolean(el.isModified) || el.text !== el.originalText;
                return el.text.trim().length > 0;
              }).length;
              return `${count} ${count === 1 ? "edit" : "edits"}`;
            })()}
          </span>
          <button
            type="button"
            data-tip="Open another PDF file from your device"
            disabled={isRepairingScan}
            onClick={() => pdfChangeInputRef.current?.click()}
            className="px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer flex items-center gap-1 whitespace-nowrap"
          >
            <RefreshCcw className="w-3 h-3" />
            <span>Change PDF</span>
          </button>
          <input
            ref={pdfChangeInputRef}
            type="file"
            accept=".pdf,application/pdf"
            aria-label="Change PDF file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void handleFileUpload(file);
            }}
            className="hidden"
          />
        </div>

        {/* Center: Page switcher & Zoom */}
        <div className="flex items-center gap-1.5">
          <div className="flex items-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-0.5">
            <button
              type="button"
              onClick={() => {
                cleanupUnmodifiedOverlays(null);
                setSelectedId(null);
                setEditingTextId(null);
                setCurrentPage((p) => Math.max(1, p - 1));
              }}
              disabled={currentPage <= 1}
              aria-label="Previous page"
              data-tip="Previous Page"
              className="p-1 text-slate-600 dark:text-zinc-300 disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono tabular-nums text-slate-700 dark:text-zinc-200 whitespace-nowrap">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => {
                cleanupUnmodifiedOverlays(null);
                setSelectedId(null);
                setEditingTextId(null);
                setCurrentPage((p) => Math.min(totalPages, p + 1));
              }}
              disabled={currentPage >= totalPages}
              aria-label="Next page"
              data-tip="Next Page"
              className="p-1 text-slate-600 dark:text-zinc-300 disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
              disabled={zoom <= 0.6}
              aria-label="Zoom out"
              data-tip="Zoom Out"
              className="p-1 text-slate-600 dark:text-zinc-300 cursor-pointer disabled:opacity-35"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1.0)}
              aria-label="Reset zoom to 100%"
              data-tip="Reset Zoom (100%)"
              className="px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-700 dark:text-zinc-200 hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer whitespace-nowrap"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.0, Math.round((z + 0.15) * 100) / 100))}
              disabled={zoom >= 2.0}
              aria-label="Zoom in"
              data-tip="Zoom In"
              className="p-1 text-slate-600 dark:text-zinc-300 cursor-pointer disabled:opacity-35"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              aria-label="Undo"
              data-tip="Undo (Ctrl+Z)"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              aria-label="Redo"
              data-tip="Redo (Ctrl+Y)"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            {committedPageEditsCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  commitElements(elementsRef.current.filter((el) => el.page !== currentPage));
                  setSelectedId(null);
                  setEditingTextId(null);
                }}
                data-tip={`Clear ${committedPageEditsCount} edit(s) on Page ${currentPage}`}
                className="ml-1 px-2 py-1 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/50 text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear Page</span>
              </button>
            )}
          </div>
        </div>

        {/* Right: Primary Save & Optional Sign Handoff */}
        <div className="flex items-center gap-1.5">
          {onSendToSignStudio && (
            <button
              type="button"
              onClick={() => handleExportEditedPdf(true)}
              disabled={isExporting}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <FileSignature className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span className="hidden xl:inline">Sign Edited PDF</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => handleExportEditedPdf(false)}
            disabled={isExporting}
            className="px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
          >
            {isExporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{isExporting ? "Saving..." : "Save & Download PDF"}</span>
          </button>
        </div>
      </div>

      {/* ONE-CLICK SCAN REPAIR STRIP (auto scan check result) */}
      {(scanChecking || lastScanRepair || scannedPages.length > 0 || repairQueue) && (
        <div
          className={`px-3.5 py-2 border-b shrink-0 flex flex-wrap items-center justify-between gap-2 ${
            repairQueue
              ? "bg-amber-50/90 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/50"
              : lastScanRepair
              ? "bg-emerald-50/90 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900/50"
              : pagesNeedingRepair.length > 0
              ? "bg-amber-50/90 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/50"
              : "bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200 dark:border-zinc-800"
          }`}
        >
          <div className="flex items-center gap-2 text-xs min-w-0">
            {repairQueue ? (
              isRepairingScan ? (
                <Loader2 className="w-4 h-4 text-amber-600 animate-spin shrink-0" />
              ) : (
                <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              )
            ) : lastScanRepair ? (
              <CheckIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : scanChecking ? (
              <Loader2 className="w-4 h-4 text-amber-600 animate-spin shrink-0" />
            ) : pagesNeedingRepair.length > 0 ? (
              <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            ) : (
              <ScanLine className="w-4 h-4 text-slate-500 dark:text-zinc-400 shrink-0" />
            )}
            <div className="min-w-0">
              {repairQueue ? (
                <>
                  <p className="font-semibold text-amber-900 dark:text-amber-200 leading-snug">
                    {isRepairingScan
                      ? repairingPageNumber !== null
                        ? `Repairing Page ${repairingPageNumber} of ${repairQueue.totalPages}…`
                        : `Repairing remaining ${queuePendingCount} ${queuePendingCount === 1 ? "page" : "pages"}…`
                      : queueNextPage !== null
                      ? `Page-by-page repair — ${queueRepairedCount} repaired, ${queuePendingCount} left. Next: Page ${queueNextPage}`
                      : "Page-by-page repair complete."}
                  </p>
                  <p className="text-[11px] text-amber-700/90 dark:text-amber-300/80 hidden sm:block">
                    {isRepairingScan
                      ? "Only this page is being cleaned; all other pages stay untouched."
                      : "Repairs one page at a time — ideal for long scanned PDFs."}
                  </p>
                </>
              ) : lastScanRepair ? (
                <p className="font-semibold text-emerald-800 dark:text-emerald-200 leading-snug">
                  Scan repaired on {lastScanRepair.repairedPages}{" "}
                  {lastScanRepair.repairedPages === 1 ? "page" : "pages"}
                  {repairDetailParts.length > 0 && (
                    <span className="font-normal text-emerald-700 dark:text-emerald-300">
                      {" "}— {repairDetailParts.join(" · ")}
                    </span>
                  )}
                </p>
              ) : scanChecking && scanAnalyses.length === 0 ? (
                <p className="font-medium text-slate-600 dark:text-zinc-300 leading-snug">
                  Checking scan quality (page tilt, paper colour, shadows)…
                </p>
              ) : pagesNeedingRepair.length > 0 ? (
                <>
                  <p className="font-semibold text-amber-900 dark:text-amber-200 leading-snug">
                    Scan issues detected — {scanIssueSummary}
                  </p>
                  <p className="text-[11px] text-amber-700/90 dark:text-amber-300/80 hidden sm:block">
                    1-click repair straightens the page, whitens paper &amp; shadows, removes edge artifacts and keeps ink colour intact.
                  </p>
                </>
              ) : (
                <p className="font-medium text-slate-600 dark:text-zinc-300 leading-snug">
                  Scan check done — scanned {scannedPages.length === 1 ? "page looks" : "pages look"} straight with clean paper.
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
            {repairQueue && !isRepairingScan && queueNextPage !== null && (
              <>
                <button
                  type="button"
                  onClick={() => void handleRepairNextScanPage()}
                  disabled={isRepairingScan}
                  data-tip={`Repair only Page ${queueNextPage} now`}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Repair Page {queueNextPage}</span>
                </button>
                {queuePendingCount > 1 && (
                  <button
                    type="button"
                    onClick={() => void handleRepairRemainingScanPages()}
                    disabled={isRepairingScan}
                    data-tip="Repair every remaining page in this run"
                    className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 hover:bg-amber-100 dark:hover:bg-amber-950/40 disabled:opacity-60 text-amber-800 dark:text-amber-200 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
                  >
                    Repair All Remaining ({queuePendingCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSkipScanPage}
                  data-tip="Leave this page unchanged and move to the next one"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
                >
                  Skip Page
                </button>
              </>
            )}
            {repairQueue && isRepairingScan && (
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap">
                {queuePendingCount > 0 ? `${queuePendingCount} ${queuePendingCount === 1 ? "page" : "pages"} in queue` : "Finishing…"}
              </span>
            )}
            {repairUndo && (repairQueue || lastScanRepair) && (
              <button
                type="button"
                onClick={() => void handleUndoScanRepair()}
                disabled={isRepairingScan}
                className="px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-zinc-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-60 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
              >
                {isRepairingScan ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Undo2 className="w-3.5 h-3.5" />
                )}
                <span>Undo Repair</span>
              </button>
            )}
            {!repairQueue && !lastScanRepair && pagesNeedingRepair.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void handleStartPageByPageRepair()}
                  disabled={isRepairingScan || scanChecking}
                  data-tip="Repair only one page at a time — best for long scanned PDFs"
                  className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 hover:bg-amber-100 dark:hover:bg-amber-950/40 disabled:opacity-60 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  <span>Repair Page by Page</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRepairScan()}
                  disabled={isRepairingScan || scanChecking}
                  data-tip="1-click: deskew page, whiten paper, remove shadows & edge artifacts"
                  className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  {isRepairingScan ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{isRepairingScan ? "Repairing…" : "Repair Scan"}</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* 2. DRAWING & EDITING TOOLS BAR */}
      <div className="px-3.5 py-2 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto md:overflow-visible md:flex-wrap no-scrollbar">
          {TOOL_BUTTONS.map((btn, idx) => {
            const Icon = btn.icon;
            const active = activeTool === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                data-tip={btn.hint}
                data-tip-align={idx === 0 ? "left" : undefined}
                onClick={() => {
                  cleanupUnmodifiedOverlays(null);
                  setActiveTool(btn.id);
                  if (btn.id !== "select") {
                    setEditingTextId(null);
                    setSelectedId(null);
                  }
                }}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
                  active
                    ? "bg-amber-50 border-amber-400 text-amber-800 dark:bg-amber-950/50 dark:border-amber-600 dark:text-amber-300"
                    : "border-transparent text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{btn.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            data-tip="Insert logo, photo, or signature image"
            onClick={() => imageInputRef.current?.click()}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border border-transparent text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <ImageIcon className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>Insert Image</span>
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              void handleInsertImageFile(file);
            }}
            className="hidden"
          />
          <button
            type="button"
            data-tip="Upload a scanned image — auto-repair tilt, grey paper, shadows & edge smudges — and insert it"
            onClick={() => repairImageInputRef.current?.click()}
            disabled={repairingImageId === "__insert__"}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 disabled:opacity-60"
          >
            {repairingImageId === "__insert__" ? (
              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{repairingImageId === "__insert__" ? "Repairing Image…" : "Repair Image"}</span>
          </button>
          <input
            ref={repairImageInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              void handleRepairAndInsertImageFile(file);
            }}
            className="hidden"
          />
        </div>

        {/* Contextual Properties Strip (Selection Mode / Font / Color / Cover BG / Delete) */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Cell vs Single-Word Selection Mode (visible in Edit Text mode) */}
          {activeTool === "edit-text" && (
            <div
              role="group"
              aria-label="Text click selection granularity"
              className="flex items-center rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-950 p-0.5 shrink-0"
            >
              <button
                type="button"
                onClick={() => {
                  cleanupUnmodifiedOverlays(null);
                  setTextSelectMode("cell");
                }}
                data-tip="Select 1 table cell or line phrase"
                className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  textSelectMode === "cell"
                    ? "bg-white dark:bg-zinc-800 text-amber-700 dark:text-amber-300 shadow-xs"
                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                }`}
              >
                Cell / Line
              </button>
              <button
                type="button"
                onClick={() => {
                  cleanupUnmodifiedOverlays(null);
                  setTextSelectMode("word");
                }}
                data-tip="Select 1 single word at a time"
                className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  textSelectMode === "word"
                    ? "bg-white dark:bg-zinc-800 text-amber-700 dark:text-amber-300 shadow-xs"
                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                }`}
              >
                1 Word
              </button>
            </div>
          )}

          {/* Text formatting controls (for text tools or selected text) */}
          {(activeTool === "edit-text" ||
            activeTool === "add-text" ||
            selectedElement?.kind === "text") && (
            <>
              <select
                aria-label="Font family"
                value={
                  selectedElement?.kind === "text"
                    ? selectedElement.fontFamily
                    : defaultFontFamily
                }
                onChange={(e) => {
                  const val = e.target.value as FontFamilyKey;
                  setDefaultFontFamily(val);
                  if (selectedElement?.kind === "text") {
                    updateSelectedElement({ fontFamily: val });
                  }
                }}
                className="px-2 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-800 dark:text-zinc-100 text-[11px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer"
              >
                <option value="sans">Sans</option>
                <option value="serif">Serif</option>
                <option value="mono">Mono</option>
              </select>

              <input
                type="number"
                aria-label="Font size pt"
                min={6}
                max={72}
                step={0.5}
                value={
                  selectedElement?.kind === "text"
                    ? selectedElement.fontSizePt
                    : defaultFontSize
                }
                onChange={(e) => {
                  const parsed = parseFloat(e.target.value);
                  if (!Number.isFinite(parsed)) return;
                  const v = Math.max(6, Math.min(72, Math.round(parsed * 2) / 2));
                  setDefaultFontSize(v);
                  if (selectedElement?.kind === "text") {
                    updateSelectedElement({ fontSizePt: v });
                  }
                }}
                className="w-14 px-1.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-center font-mono tabular-nums text-[11px] font-bold text-slate-800 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              />

              <button
                type="button"
                aria-label="Bold"
                data-tip="Bold"
                onClick={() => {
                  const next =
                    selectedElement?.kind === "text" ? !selectedElement.bold : !defaultBold;
                  setDefaultBold(next);
                  if (selectedElement?.kind === "text") updateSelectedElement({ bold: next });
                }}
                className={`p-1 rounded-md border cursor-pointer ${
                  (selectedElement?.kind === "text" ? selectedElement.bold : defaultBold)
                    ? "bg-amber-100 border-amber-400 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    : "border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300"
                }`}
              >
                <Bold className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                aria-label="Italic"
                data-tip="Italic"
                onClick={() => {
                  const next =
                    selectedElement?.kind === "text" ? !selectedElement.italic : !defaultItalic;
                  setDefaultItalic(next);
                  if (selectedElement?.kind === "text") updateSelectedElement({ italic: next });
                }}
                className={`p-1 rounded-md border cursor-pointer ${
                  (selectedElement?.kind === "text" ? selectedElement.italic : defaultItalic)
                    ? "bg-amber-100 border-amber-400 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    : "border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300"
                }`}
              >
                <Italic className="w-3.5 h-3.5" />
              </button>

              {selectedElement?.kind === "text" && (
                <label className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-zinc-400 cursor-pointer">
                  <span>Cover:</span>
                  <select
                    value={
                      selectedElement.bgColor === "transparent"
                        ? "transparent"
                        : selectedElement.bgColor === "#ffffff"
                        ? "#ffffff"
                        : "custom"
                    }
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "transparent" || v === "#ffffff") {
                        updateSelectedElement({ bgColor: v });
                      }
                    }}
                    className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-[11px] text-slate-800 dark:text-zinc-100"
                  >
                    <option value="#ffffff">White</option>
                    <option value="transparent">None</option>
                    {selectedElement.bgColor !== "transparent" &&
                      selectedElement.bgColor !== "#ffffff" && (
                        <option value="custom">Matched</option>
                      )}
                  </select>
                </label>
              )}
            </>
          )}

          {/* Pen thickness */}
          {activeTool === "pen" && (
            <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-zinc-400">
              <span>Size</span>
              <input
                type="range"
                min={1}
                max={8}
                step={0.5}
                value={penWidth}
                onChange={(e) => setPenWidth(parseFloat(e.target.value))}
                className="w-16 accent-amber-600 cursor-pointer"
              />
            </label>
          )}

          {/* Quick Color Swatches */}
          <div className="flex items-center gap-1">
            {QUICK_COLORS.map((hex) => {
              const currentCol =
                selectedElement && "color" in selectedElement
                  ? selectedElement.kind === "rect" && selectedElement.strokeColor
                    ? selectedElement.strokeColor
                    : selectedElement.color
                  : activeTool === "whiteout"
                  ? defaultBgColor
                  : defaultColor;
              const isPicked = currentCol?.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  title={hex}
                  onClick={() => {
                    if (activeTool === "whiteout") {
                      setDefaultBgColor(hex);
                      if (selectedElement?.kind === "whiteout") {
                        updateSelectedElement({ color: hex });
                      }
                    } else {
                      setDefaultColor(hex);
                      if (selectedElement) {
                        if (selectedElement.kind === "rect") {
                          updateSelectedElement({ strokeColor: hex });
                        } else if ("color" in selectedElement) {
                          updateSelectedElement({ color: hex });
                        }
                      }
                    }
                  }}
                  style={{ backgroundColor: hex }}
                  className={`w-4 h-4 rounded-full border cursor-pointer transition-transform ${
                    isPicked
                      ? "ring-2 ring-amber-500 ring-offset-1 dark:ring-offset-zinc-900 scale-110 border-slate-400"
                      : "border-slate-300 dark:border-zinc-600"
                  }`}
                />
              );
            })}
            <input
              type="color"
              aria-label="Custom color"
              value={activeTool === "whiteout" ? defaultBgColor : defaultColor}
              onChange={(e) => {
                const hex = e.target.value;
                if (activeTool === "whiteout") {
                  setDefaultBgColor(hex);
                  if (selectedElement?.kind === "whiteout") updateSelectedElement({ color: hex });
                } else {
                  setDefaultColor(hex);
                  if (selectedElement) {
                    if (selectedElement.kind === "rect") updateSelectedElement({ strokeColor: hex });
                    else if ("color" in selectedElement) updateSelectedElement({ color: hex });
                  }
                }
              }}
              className="w-5 h-5 rounded border border-slate-300 dark:border-zinc-700 cursor-pointer bg-transparent"
            />
          </div>

          {/* Align selected element to page edges / center */}
          {selectedElement && selectedElement.kind !== "pen" && (
            <div
              role="group"
              aria-label="Align selected item"
              className="flex items-center gap-0.5 pl-1 border-l border-slate-200 dark:border-zinc-700"
            >
              {(
                [
                  ["left", "Align left edge", AlignHorizontalJustifyStart],
                  ["center", "Center horizontally", AlignHorizontalJustifyCenter],
                  ["right", "Align right edge", AlignHorizontalJustifyEnd],
                  ["top", "Align top edge", AlignVerticalJustifyStart],
                  ["middle", "Center vertically", AlignVerticalJustifyCenter],
                  ["bottom", "Align bottom edge", AlignVerticalJustifyEnd],
                ] as const
              ).map(([axis, label, Icon]) => (
                <button
                  key={axis}
                  type="button"
                  onClick={() => alignSelectedElement(axis)}
                  aria-label={label}
                  data-tip={label}
                  data-tip-align="right"
                  className="p-1 rounded-md border border-transparent hover:border-slate-200 dark:hover:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>
          )}

          {/* Selected Element Quick Actions */}
          {selectedElement && (
            <div className="flex items-center gap-1 pl-1 border-l border-slate-200 dark:border-zinc-700">
              {selectedElement.kind === "image" && (
                <button
                  type="button"
                  onClick={() => void handleRepairSelectedImage()}
                  disabled={repairingImageId === selectedElement.id}
                  data-tip="1-click: straighten image, whiten paper, remove shadows & edge smudges"
                  data-tip-align="right"
                  className="px-2 py-1 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  {repairingImageId === selectedElement.id ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Wand2 className="w-3 h-3" />
                  )}
                  <span>{repairingImageId === selectedElement.id ? "Repairing..." : "Repair Image"}</span>
                </button>
              )}
              {selectedElement.kind === "text" && selectedElement.replacesSpanId && (
                <button
                  type="button"
                  onClick={deleteSelected}
                  data-tip="Revert to Original PDF Text"
                  data-tip-align="right"
                  className="px-2 py-1 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Revert</span>
                </button>
              )}
              {selectedElement.kind !== "pen" && (
                <button
                  type="button"
                  onClick={duplicateSelected}
                  aria-label="Duplicate item"
                  data-tip="Duplicate Selected"
                  data-tip-align="right"
                  className="p-1 rounded-md border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={deleteSelected}
                aria-label="Delete item"
                data-tip="Delete Selected (Del)"
                data-tip-align="right"
                className="p-1 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 hover:bg-red-100 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Inline Status / Hint Banner */}
      {(errorMsg || successMsg) && (
        <div className="px-3.5 py-2 border-b border-slate-200 dark:border-zinc-800 shrink-0">
          {errorMsg && (
            <div className="flex items-center justify-between text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-1.5">
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg(null)} className="font-semibold hover:underline cursor-pointer">
                Dismiss
              </button>
            </div>
          )}
          {!errorMsg && successMsg && (
            <div className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-lg px-3 py-1.5">
              <span>{successMsg}</span>
              {lastExported && (
                <button
                  type="button"
                  onClick={() => downloadPdfBytes(lastExported.bytes, lastExported.name)}
                  className="font-semibold underline cursor-pointer whitespace-nowrap ml-2"
                >
                  Download Again
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. INTERACTIVE PDF EDITING CANVAS STAGE */}
      <div
        ref={attachStageZoomGestures}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            cleanupUnmodifiedOverlays(null);
            setSelectedId(null);
            setEditingTextId(null);
          }
        }}
        className="flex-1 min-h-0 overflow-auto bg-slate-200/70 dark:bg-zinc-950"
      >
        <div
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) {
              cleanupUnmodifiedOverlays(null);
              setSelectedId(null);
              setEditingTextId(null);
            }
          }}
          className="w-max min-w-full min-h-full p-2.5 sm:p-6 flex flex-col items-center"
        >
        <div className="mb-2.5 text-[11px] font-medium text-slate-600 dark:text-zinc-400 text-center">
          {activeTool === "edit-text"
            ? activeTextSpans.length > 0
              ? textSelectMode === "word"
                ? `1-Word mode (${activeTextSpans.length} words on page ${currentPage}) · Click any single word to edit · Enter to finish · Arrow keys nudge selected box`
                : `Cell / Line mode (${activeTextSpans.length} cells on page ${currentPage}) · Click any cell to edit · Switch to "1 Word" above for single-word edits · Enter to finish`
              : "Scanned / image page — click any text to type a replacement (auto paper-coloured cover) · drag corners to resize · Enter to finish"
            : activeTool === "select"
            ? "Click an item to select · drag to move · drag any corner to resize · use the align buttons in the toolbar"
            : TOOL_BUTTONS.find((t) => t.id === activeTool)?.hint}
        </div>

        <div
          ref={pageStageRef}
          onPointerDown={(e) => {
            e.stopPropagation();
            handleStagePointerDown(e);
          }}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={handleStagePointerUp}
          style={{ width: stageWidthPx, height: stageHeightPx }}
          className={`relative bg-white shadow-lg border border-slate-300 dark:border-zinc-700 select-none shrink-0 ${
            activeTool === "whiteout" ||
            activeTool === "highlight" ||
            activeTool === "rect" ||
            activeTool === "pen"
              ? "cursor-crosshair touch-none"
              : activeTool === "add-text" ||
                (activeTool === "edit-text" && activeTextSpans.length === 0)
              ? "cursor-text"
              : activeTool === "check" || activeTool === "cross"
              ? "cursor-crosshair"
              : "cursor-default"
          }`}
        >
          {/* Base Rendered PDF Page Canvas */}
          <canvas
            ref={pdfCanvasRef}
            className="w-full h-full block pointer-events-none"
          />

          {/* Clickable Native PDF Text Hotspots (Cell / Line or 1 Word in Edit Text mode) */}
          {activeTool === "edit-text" &&
            activeTextSpans.map((span) => {
              const parentId = span.id.replace(/_w\d+$/, "");
              const isAlreadyReplaced =
                replacedSpanIds.has(span.id) ||
                replacedSpanIds.has(parentId) ||
                replacedSpanIdList.some((rid) => rid.startsWith(`${span.id}_w`));
              if (isAlreadyReplaced) return null;
              return (
                <button
                  key={span.id}
                  type="button"
                  title={`Click to edit ${textSelectMode === "word" ? "word" : "cell"}: "${span.text}"`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => handleStartEditSpan(span, e)}
                  style={{
                    left: `${span.xNorm * 100}%`,
                    top: `${span.yNorm * 100}%`,
                    width: `${span.wNorm * 100}%`,
                    height: `${span.hNorm * 100}%`,
                  }}
                  className="absolute border border-transparent hover:border-amber-500 hover:bg-amber-400/15 rounded-[2px] cursor-text transition-colors"
                />
              );
            })}

          {/* Committed Pen Strokes + Live Draft Pen Stroke (SVG layer) */}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            {pageElements
              .filter((el): el is PenEditElement => el.kind === "pen")
              .map((pen) => (
                <polyline
                  key={pen.id}
                  fill="none"
                  stroke={pen.color}
                  strokeWidth={(pen.widthPt / Math.max(1, pageSizePt.width)) * 100}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={pen.points
                    .map((p) => `${(p.xNorm * 100).toFixed(2)},${(p.yNorm * 100).toFixed(2)}`)
                    .join(" ")}
                  className="pointer-events-auto cursor-pointer"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedId(pen.id);
                  }}
                />
              ))}

            {draftPen && draftPen.length > 1 && (
              <polyline
                fill="none"
                stroke={defaultColor}
                strokeWidth={(penWidth / Math.max(1, pageSizePt.width)) * 100}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={draftPen
                  .map((p) => `${(p.xNorm * 100).toFixed(2)},${(p.yNorm * 100).toFixed(2)}`)
                  .join(" ")}
              />
            )}
          </svg>

          {/* Draft Drag Box Preview */}
          {draftBox && (
            <div
              style={{
                left: `${Math.min(draftBox.startX, draftBox.curX) * 100}%`,
                top: `${Math.min(draftBox.startY, draftBox.curY) * 100}%`,
                width: `${Math.abs(draftBox.curX - draftBox.startX) * 100}%`,
                height: `${Math.abs(draftBox.curY - draftBox.startY) * 100}%`,
                backgroundColor:
                  activeTool === "highlight"
                    ? "rgba(253, 224, 71, 0.45)"
                    : activeTool === "whiteout"
                    ? defaultBgColor
                    : "transparent",
                borderColor: activeTool === "rect" ? defaultColor : "#d97706",
              }}
              className="absolute border-2 border-dashed pointer-events-none"
            />
          )}

          {/* Rendered Interactive Edit Elements (Whiteouts, Highlights, Boxes, Symbols, Images, Text) */}
          {pageElements.map((el) => {
            if (el.kind === "pen") return null;
            const isSelected = selectedId === el.id;
            const isEditing = editingTextId === el.id;

            const startDrag = (
              type: "move" | "resize",
              e: React.PointerEvent,
              handle?: "nw" | "ne" | "sw" | "se"
            ) => {
              if (e.pointerType === "mouse" && e.button !== 0) return;
              e.stopPropagation();
              if (isEditing && type === "move") return;
              setSelectedId(el.id);
              dragOpRef.current = {
                type,
                handle,
                id: el.id,
                startClientX: e.clientX,
                startClientY: e.clientY,
                origX: el.xNorm,
                origY: el.yNorm,
                origW: el.wNorm,
                origH: el.hNorm,
                snapshotBefore: elementsRef.current,
                moved: false,
              };
            };

            const computedFontPx =
              el.kind === "text"
                ? Math.max(8, (el.fontSizePt / Math.max(1, pageSizePt.width)) * stageWidthPx)
                : 12;

            return (
              <div
                key={el.id}
                onPointerDown={(e) => startDrag("move", e)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (el.kind === "text") {
                    setSelectedId(el.id);
                    setEditingTextId(el.id);
                  }
                }}
                style={{
                  left: `${el.xNorm * 100}%`,
                  top: `${el.yNorm * 100}%`,
                  width: `${el.wNorm * 100}%`,
                  height: `${el.hNorm * 100}%`,
                }}
                className={`absolute group ${
                  isSelected
                    ? "ring-2 ring-amber-500 z-20"
                    : "hover:ring-1 hover:ring-amber-400/70 z-10"
                } ${isEditing ? "cursor-text" : "cursor-move touch-none"}`}
              >
                {el.kind === "whiteout" || el.kind === "highlight" || el.kind === "rect" ? (
                  <div
                    style={{
                      backgroundColor: el.color === "transparent" ? "transparent" : el.color,
                      opacity: el.opacity,
                      borderColor: el.strokeColor || "transparent",
                      borderWidth: el.strokeColor ? 2 : 0,
                    }}
                    className="w-full h-full border"
                  />
                ) : el.kind === "check" ? (
                  <svg viewBox="0 0 24 24" className="w-full h-full">
                    <path
                      d="M4 13 L10 19 L21 5"
                      fill="none"
                      stroke={el.color}
                      strokeWidth="3.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : el.kind === "cross" ? (
                  <svg viewBox="0 0 24 24" className="w-full h-full">
                    <path
                      d="M5 5 L19 19 M19 5 L5 19"
                      fill="none"
                      stroke={el.color}
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                  </svg>
                ) : el.kind === "image" ? (
                  <img
                    src={el.dataUrl}
                    alt="Inserted PDF element"
                    draggable={false}
                    style={{ opacity: el.opacity }}
                    className="w-full h-full object-fill pointer-events-none"
                  />
                ) : el.kind === "text" ? (
                  <div
                    style={{
                      backgroundColor: el.bgColor === "transparent" ? "transparent" : el.bgColor,
                      color: el.color,
                      fontSize: `${computedFontPx}px`,
                      fontWeight: el.bold ? 700 : 400,
                      fontStyle: el.italic ? "italic" : "normal",
                      fontFamily: getBrowserFontStack(el.fontFamily),
                      lineHeight: 1.08,
                    }}
                    className={`w-full h-full px-[1px] overflow-visible flex ${
                      el.text.includes("\n") ? "items-start" : "items-center"
                    }`}
                  >
                    {isEditing ? (
                      <textarea
                        autoFocus
                        rows={Math.max(1, el.text.split("\n").length)}
                        placeholder="Type text..."
                        value={el.text}
                        onChange={(e) => updateSelectedElement({ text: e.target.value }, false)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.stopPropagation();
                            setEditingTextId(null);
                            cleanupUnmodifiedOverlays(null);
                            setSelectedId(null);
                          } else if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            setEditingTextId(null);
                            cleanupUnmodifiedOverlays(null);
                          }
                        }}
                        onBlur={() => {
                          setEditingTextId(null);
                          // Keep selectedId intact so toolbar controls (font size, bold, color) still work on the active box,
                          // while untouched inline clicks clean up cleanly as soon as the user clicks away on the PDF stage.
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        className="w-full h-full bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-amber-500 resize-none overflow-hidden p-0 m-0 whitespace-pre placeholder:text-slate-400"
                        style={{
                          color: "inherit",
                          fontSize: "inherit",
                          fontWeight: "inherit",
                          fontStyle: "inherit",
                          fontFamily: "inherit",
                          lineHeight: "inherit",
                        }}
                      />
                    ) : (
                      <div className="whitespace-pre leading-[1.08]">{el.text}</div>
                    )}
                  </div>
                ) : null}

                {/* 4 Corner Resize Handles (expanded invisible touch hit targets) */}
                {isSelected && (
                  <>
                    {(
                      [
                        ["nw", "-left-1.5 -top-1.5 cursor-nwse-resize", "Drag corner to resize"],
                        ["ne", "-right-1.5 -top-1.5 cursor-nesw-resize", "Drag corner to resize"],
                        ["sw", "-left-1.5 -bottom-1.5 cursor-nesw-resize", "Drag corner to resize"],
                        [
                          "se",
                          "-right-1.5 -bottom-1.5 cursor-nwse-resize",
                          "Drag corner to resize (images keep aspect; hold Shift to stretch)",
                        ],
                      ] as const
                    ).map(([handle, posClass, tip]) => (
                      <div
                        key={handle}
                        onPointerDown={(e) => startDrag("resize", e, handle)}
                        data-tip={tip}
                        data-tip-pos="top"
                        // Inline position overrides the global [data-tip] tooltip rule (position: relative)
                        style={{ position: "absolute" }}
                        className={`${posClass} w-3.5 h-3.5 rounded-full bg-amber-600 border-2 border-white shadow touch-none z-30 before:content-[''] before:absolute before:-inset-2.5`}
                      />
                    ))}
                  </>
                )}
              </div>
            );
          })}
        </div>
        </div>
      </div>
    </div>
  );
};

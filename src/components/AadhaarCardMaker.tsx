import React, { useCallback, useEffect, useMemo, useRef, useState, useId } from "react";
import { PDFDocument, degrees, rgb } from "@cantoo/pdf-lib";
import { PdfSignature } from "../utils/pdfSignatureParser";
import { useRegisterStudioHistory } from "../utils/studioUndoBus";
import { useZoomGestures } from "../hooks/useZoomGestures";
import { Modal } from "./ui/Modal";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Crop,
  Crosshair,
  Download,
  Eye,
  FileText,
  Link2,
  Link2Off,
  Loader2,
  Lock,
  Maximize2,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  ScanLine,
  Scissors,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Square,
  Unlock,
  Undo2,
  Redo2,
  Users,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { usePrinterCalibration } from "../utils/printerCalibration";
import { PrinterCalibrationControl } from "./PrinterCalibrationControl";
import { useStudioShortcuts } from "../utils/useStudioShortcuts";
import {
  saveWorkspaceDraft,
  loadWorkspaceDraft,
  clearWorkspaceDraft,
  saveReprintJob,
  getDraftWriteToken,
  DRAFT_WIPE_EVENT,
} from "../utils/draftStorage";
import { buildSheetPdfBlob } from "../utils/printSheetPdf";
import { PrintStudioModal } from "./PrintStudioModal";
import {
  useSimplePrintStudio,
  type SimplePrintLayoutSnapshot,
  type SimplePrintPage,
} from "../hooks/useSimplePrintStudio";
import {
  autoDetectAadhaarCardBounds as detectAadhaarBoundsShared,
  drawPrecisionCardCutMarks,
} from "../utils/aadhaarAutoCapture";

export interface SignatureFieldRect {
  id: string;
  page: number;
  rect: number[]; // [x1, y1, x2, y2] in PDF points
  pageWidth: number;
  pageHeight: number;
}

interface AadhaarCardMakerProps {
  pdfDoc: any;
  pageNumber: number;
  signatures: PdfSignature[];
  detectedSignatureFields: SignatureFieldRect[];
  onClose: () => void;
}

interface CropBox {
  x: number; // left % (0..100)
  y: number; // top % (0..100)
  w: number; // width % (5..100)
  h: number; // height % (5..100)
}

interface CropPreset {
  id: string;
  label: string;
  shortLabel: string;
  front: CropBox;
  back: CropBox;
}

type DragHandle = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

type PaperSizeId = "a4" | "a6" | "4x6" | "5x7" | "a5" | "letter" | "pvc-tray";
type PaperOrientation = "portrait" | "landscape";
type CardArrangement = "side-by-side" | "stacked";
type SheetVerticalAlign = "top" | "center";
type PrintColorMode = "color" | "bw" | "bw-sharp";

interface PaperSpec {
  id: PaperSizeId;
  label: string;
  shortLabel: string;
  widthMm: number; // Portrait width in mm (or fixed width for PVC tray)
  heightMm: number; // Portrait height in mm (or fixed height for PVC tray)
  defaultOrientation: PaperOrientation;
  defaultArrangement: CardArrangement;
  isDirectTray?: boolean;
  description: string;
}

const CARD_W_MM = 85.6;
const CARD_H_MM = 54.0;
const CR80_RATIO = CARD_W_MM / CARD_H_MM; // 1.585185...
const MIN_BOX_W = 8;
const MIN_BOX_H = 6;

const PAPER_SPECS: PaperSpec[] = [
  {
    id: "a4",
    label: "A4 Sheet (210 × 297 mm)",
    shortLabel: "A4",
    widthMm: 210,
    heightMm: 297,
    defaultOrientation: "portrait",
    defaultArrangement: "side-by-side",
    description: "Standard laser / inkjet A4 sheet · up to 4 card pairs",
  },
  {
    id: "a6",
    label: "A6 Sheet (105 × 148 mm)",
    shortLabel: "A6",
    widthMm: 105,
    heightMm: 148,
    defaultOrientation: "portrait",
    defaultArrangement: "stacked",
    description: "A6 half-postcard sheet · Front & Back exact CR80",
  },
  {
    id: "4x6",
    label: "4×6 Photo Paper (101.6 × 152.4 mm)",
    shortLabel: "4×6 Photo",
    widthMm: 101.6,
    heightMm: 152.4,
    defaultOrientation: "portrait",
    defaultArrangement: "stacked",
    description: "Glossy 4×6 photo sheet · Front & Back exact CR80",
  },
  {
    id: "5x7",
    label: "5×7 Photo Paper (127 × 177.8 mm)",
    shortLabel: "5×7 Photo",
    widthMm: 127,
    heightMm: 177.8,
    defaultOrientation: "portrait",
    defaultArrangement: "stacked",
    description: "5×7 photo sheet · Front & Back with wide margins",
  },
  {
    id: "a5",
    label: "A5 Sheet (148 × 210 mm)",
    shortLabel: "A5",
    widthMm: 148,
    heightMm: 210,
    defaultOrientation: "portrait",
    defaultArrangement: "stacked",
    description: "Half-A4 sheet · fits up to 2 pairs in Landscape",
  },
  {
    id: "letter",
    label: "US Letter (215.9 × 279.4 mm)",
    shortLabel: "Letter",
    widthMm: 215.9,
    heightMm: 279.4,
    defaultOrientation: "portrait",
    defaultArrangement: "side-by-side",
    description: "US Letter 8.5×11 in · up to 4 card pairs",
  },
  {
    id: "pvc-tray",
    label: "PVC CR80 Tray (85.6 × 54 mm · 2 Pages)",
    shortLabel: "PVC Tray",
    widthMm: 85.6,
    heightMm: 54.0,
    defaultOrientation: "landscape",
    defaultArrangement: "side-by-side",
    isDirectTray: true,
    description: "Direct CR80 card printer · Page 1 Front, Page 2 Back",
  },
];

interface PrintCardPlacement {
  side: "front" | "back";
  xMm: number; // left edge from left of paper (mm)
  yMm: number; // top edge from top of paper (mm)
  wMm: number; // visual width on paper (mm)
  hMm: number; // visual height on paper (mm)
  rotate90: boolean;
}

interface PrintPagePlan {
  pageIndex: number;
  label: string;
  widthMm: number;
  heightMm: number;
  items: PrintCardPlacement[];
  allowCutMarks: boolean;
}

interface AadhaarPrintCtx {
  paperSizeId: PaperSizeId;
  orientation: PaperOrientation;
  arrangement: CardArrangement;
  verticalAlign: SheetVerticalAlign;
  scalePct: number;
  copies: number;
  topMarginMm: number;
  cardGapMm: number;
  cutMarks: boolean;
  colorMode: PrintColorMode;
}

function getPaperDimensionsMm(
  spec: PaperSpec,
  orientation: PaperOrientation
): { widthMm: number; heightMm: number } {
  if (spec.isDirectTray) {
    return { widthMm: CARD_W_MM, heightMm: CARD_H_MM };
  }
  return orientation === "portrait"
    ? { widthMm: spec.widthMm, heightMm: spec.heightMm }
    : { widthMm: spec.heightMm, heightMm: spec.widthMm };
}

function computePrintSheetPlan(
  spec: PaperSpec,
  orientation: PaperOrientation,
  arrangement: CardArrangement,
  verticalAlign: SheetVerticalAlign,
  printScalePct: number,
  requestedCopies: number,
  topMarginMm: number,
  gapMm: number
): {
  pages: PrintPagePlan[];
  maxCopies: number;
  effectiveArrangement: CardArrangement;
  effectiveCardWMm: number;
  effectiveCardHMm: number;
} {
  if (spec.isDirectTray) {
    return {
      maxCopies: 1,
      effectiveArrangement: "side-by-side",
      effectiveCardWMm: CARD_W_MM,
      effectiveCardHMm: CARD_H_MM,
      pages: [
        {
          pageIndex: 0,
          label: "Page 1 — Front Card (CR80)",
          widthMm: CARD_W_MM,
          heightMm: CARD_H_MM,
          allowCutMarks: false,
          items: [
            { side: "front", xMm: 0, yMm: 0, wMm: CARD_W_MM, hMm: CARD_H_MM, rotate90: false },
          ],
        },
        {
          pageIndex: 1,
          label: "Page 2 — Back Card (CR80)",
          widthMm: CARD_W_MM,
          heightMm: CARD_H_MM,
          allowCutMarks: false,
          items: [
            { side: "back", xMm: 0, yMm: 0, wMm: CARD_W_MM, hMm: CARD_H_MM, rotate90: false },
          ],
        },
      ],
    };
  }

  const { widthMm, heightMm } = getPaperDimensionsMm(spec, orientation);
  const safeMargin = 6;
  const effectiveGap = Math.max(2, Math.min(gapMm, 20));
  const rawScale = Math.max(0.85, Math.min(2.5, printScalePct / 100));

  // Determine placement mode first at base CR80 size so choosing Top/Bottom or Left/Right always works reliably
  const fitsSideBase =
    CARD_W_MM * 2 + effectiveGap + safeMargin * 2 <= widthMm && CARD_H_MM + safeMargin * 2 <= heightMm;
  const fitsStackedBase =
    CARD_W_MM + safeMargin * 2 <= widthMm && CARD_H_MM * 2 + effectiveGap + safeMargin * 2 <= heightMm;
  const fitsSideRotatedBase =
    CARD_H_MM * 2 + effectiveGap + safeMargin * 2 <= widthMm && CARD_W_MM + safeMargin * 2 <= heightMm;

  let mode: "side-upright" | "stacked-upright" | "side-rotated" = "side-upright";
  if (arrangement === "side-by-side") {
    if (fitsSideBase) mode = "side-upright";
    else if (fitsSideRotatedBase) mode = "side-rotated";
    else if (fitsStackedBase) mode = "stacked-upright";
  } else {
    if (fitsStackedBase) mode = "stacked-upright";
    else if (fitsSideBase) mode = "side-upright";
    else if (fitsSideRotatedBase) mode = "side-rotated";
  }

  // Clamp requested scale cleanly to paper bounds so enlarged normal A4 prints never clip off the sheet
  let maxAllowedScale = rawScale;
  if (mode === "side-upright") {
    const maxWScale = (widthMm - safeMargin * 2 - effectiveGap) / (CARD_W_MM * 2);
    const maxHScale = (heightMm - safeMargin * 2) / CARD_H_MM;
    maxAllowedScale = Math.min(rawScale, maxWScale, maxHScale);
  } else if (mode === "stacked-upright") {
    const maxWScale = (widthMm - safeMargin * 2) / CARD_W_MM;
    const maxHScale = (heightMm - safeMargin * 2 - effectiveGap) / (CARD_H_MM * 2);
    maxAllowedScale = Math.min(rawScale, maxWScale, maxHScale);
  } else {
    const maxWScale = (widthMm - safeMargin * 2 - effectiveGap) / (CARD_H_MM * 2);
    const maxHScale = (heightMm - safeMargin * 2) / CARD_W_MM;
    maxAllowedScale = Math.min(rawScale, maxWScale, maxHScale);
  }

  const finalScale = Math.max(0.85, maxAllowedScale);
  const cardW = CARD_W_MM * finalScale;
  const cardH = CARD_H_MM * finalScale;

  const items: PrintCardPlacement[] = [];
  let maxCopies = 1;

  if (mode === "side-upright") {
    const pairW = cardW * 2 + effectiveGap;
    const rowStep = cardH + effectiveGap;
    const usableH = Math.max(cardH, heightMm - safeMargin * 2);
    maxCopies = Math.max(1, Math.min(4, Math.floor((usableH + effectiveGap) / rowStep)));
    const copies = Math.max(1, Math.min(requestedCopies, maxCopies));
    const totalBlockH = copies * cardH + (copies - 1) * effectiveGap;
    const startX = (widthMm - pairW) / 2;
    const startY =
      verticalAlign === "center"
        ? Math.max(safeMargin, (heightMm - totalBlockH) / 2)
        : Math.max(safeMargin, Math.min(heightMm - safeMargin - totalBlockH, topMarginMm));

    for (let i = 0; i < copies; i++) {
      const y = startY + i * rowStep;
      items.push(
        { side: "front", xMm: startX, yMm: y, wMm: cardW, hMm: cardH, rotate90: false },
        {
          side: "back",
          xMm: startX + cardW + effectiveGap,
          yMm: y,
          wMm: cardW,
          hMm: cardH,
          rotate90: false,
        }
      );
    }
  } else if (mode === "stacked-upright") {
    const pairH = cardH * 2 + effectiveGap;
    const pairStepY = pairH + Math.max(effectiveGap, 8);
    const colsFit = cardW * 2 + effectiveGap + safeMargin * 2 <= widthMm ? 2 : 1;
    const rowsFit = Math.max(1, Math.floor((heightMm - safeMargin * 2 + effectiveGap) / pairStepY));
    maxCopies = Math.max(1, Math.min(4, colsFit * rowsFit));
    const copies = Math.max(1, Math.min(requestedCopies, maxCopies));
    const usedCols = copies > rowsFit ? 2 : 1;
    const usedRows = Math.ceil(copies / usedCols);
    const totalW = usedCols * cardW + (usedCols - 1) * effectiveGap;
    const totalH = usedRows * pairH + (usedRows - 1) * Math.max(effectiveGap, 8);
    const startX = (widthMm - totalW) / 2;
    const centeredY = Math.max(safeMargin, (heightMm - totalH) / 2);
    const startY =
      verticalAlign === "center" || heightMm <= 185
        ? centeredY
        : Math.max(safeMargin, Math.min(heightMm - safeMargin - totalH, topMarginMm));

    for (let i = 0; i < copies; i++) {
      const col = i % usedCols;
      const row = Math.floor(i / usedCols);
      const x = startX + col * (cardW + effectiveGap);
      const y = startY + row * pairStepY;
      items.push(
        { side: "front", xMm: x, yMm: y, wMm: cardW, hMm: cardH, rotate90: false },
        { side: "back", xMm: x, yMm: y + cardH + effectiveGap, wMm: cardW, hMm: cardH, rotate90: false }
      );
    }
  } else {
    // side-rotated (e.g. 4×6 Landscape: both CR80 cards rotated 90° side-by-side)
    const pairW = cardH * 2 + effectiveGap;
    const startX = (widthMm - pairW) / 2;
    const startY = (heightMm - cardW) / 2;
    maxCopies = 1;
    items.push(
      { side: "front", xMm: startX, yMm: startY, wMm: cardH, hMm: cardW, rotate90: true },
      {
        side: "back",
        xMm: startX + cardH + effectiveGap,
        yMm: startY,
        wMm: cardH,
        hMm: cardW,
        rotate90: true,
      }
    );
  }

  return {
    maxCopies,
    effectiveArrangement: mode === "stacked-upright" ? "stacked" : "side-by-side",
    effectiveCardWMm: cardW,
    effectiveCardHMm: cardH,
    pages: [
      {
        pageIndex: 0,
        label: `${spec.shortLabel} (${Math.round(widthMm)} × ${Math.round(heightMm)} mm)`,
        widthMm,
        heightMm,
        allowCutMarks: true,
        items,
      },
    ],
  };
}

function renderPrintPageToCanvas(
  plan: PrintPagePlan,
  frontCanvas: HTMLCanvasElement,
  backCanvas: HTMLCanvasElement,
  pxPerMm: number,
  showCutMarks: boolean,
  offsetXmm = 0,
  offsetYmm = 0,
  batchPairs?: Array<{ front: HTMLCanvasElement; back: HTMLCanvasElement }>,
  scalePct = 100,
  mirrorCards = false
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(100, Math.round(plan.widthMm * pxPerMm));
  canvas.height = Math.max(100, Math.round(plan.heightMm * pxPerMm));
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const calibScale = Math.max(0.95, Math.min(1.05, (scalePct || 100) / 100));
  ctx.save();
  if (Math.abs(calibScale - 1) > 0.0005) {
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(calibScale, calibScale);
    ctx.translate(-canvas.width / 2, -canvas.height / 2);
  }

  let frontCursor = 0;
  let backCursor = 0;
  for (let i = 0; i < plan.items.length; i++) {
    const item = plan.items[i];
    let src = item.side === "front" ? frontCanvas : backCanvas;
    if (batchPairs && batchPairs.length > 0) {
      const pairIdx = item.side === "front" ? frontCursor++ : backCursor++;
      if (pairIdx < batchPairs.length) {
        src = item.side === "front" ? batchPairs[pairIdx].front : batchPairs[pairIdx].back;
      }
    }
    const xPx = (item.xMm + offsetXmm) * pxPerMm;
    const yPx = (item.yMm + offsetYmm) * pxPerMm;
    const wPx = item.wMm * pxPerMm;
    const hPx = item.hMm * pxPerMm;

    if (item.rotate90) {
      ctx.save();
      ctx.translate(xPx + wPx / 2, yPx + hPx / 2);
      if (mirrorCards) ctx.scale(-1, 1);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(src, -hPx / 2, -wPx / 2, hPx, wPx);
      ctx.restore();
    } else if (mirrorCards) {
      ctx.save();
      ctx.translate(xPx + wPx, yPx);
      ctx.scale(-1, 1);
      ctx.drawImage(src, 0, 0, wPx, hPx);
      ctx.restore();
    } else {
      ctx.drawImage(src, xPx, yPx, wPx, hPx);
    }

    if (showCutMarks && plan.allowCutMarks) {
      drawPrecisionCardCutMarks(ctx, xPx, yPx, wPx, hPx, pxPerMm, {
        color: "#0f172a",
        includeMidSideTicks: true,
      });
    }
  }

  ctx.restore();
  return canvas;
}

const AADHAAR_CARD_PAINT_W = 1180;
const AADHAAR_CARD_PAINT_H = 744;

interface PaintAadhaarCardOptions {
  target: HTMLCanvasElement | null;
  src: HTMLCanvasElement;
  box: CropBox;
  side: "front" | "back";
  fitMode: "fill" | "contain";
  colorMode: PrintColorMode;
  maskAadhaar: boolean;
  maskScope: "both" | "front";
  maskOffsetY: number;
  showCardBorder: boolean;
}

/** Paint one flattened CR80 card (1180×744 px, ~350 DPI) with an explicit color mode. */
function paintAadhaarCardCanvas(opts: PaintAadhaarCardOptions): HTMLCanvasElement | null {
  const {
    target,
    src,
    box,
    side,
    fitMode,
    colorMode,
    maskAadhaar,
    maskScope,
    maskOffsetY,
    showCardBorder,
  } = opts;
  if (!target) return null;
  const CR80_W = AADHAAR_CARD_PAINT_W;
  const CR80_H = AADHAAR_CARD_PAINT_H;

  target.width = CR80_W;
  target.height = CR80_H;
  const ctx = target.getContext("2d");
  if (!ctx) return target;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, CR80_W, CR80_H);

  const sx = Math.max(0, Math.min(src.width - 2, (box.x / 100) * src.width));
  const sy = Math.max(0, Math.min(src.height - 2, (box.y / 100) * src.height));
  const sw = Math.max(2, Math.min(src.width - sx, (box.w / 100) * src.width));
  const sh = Math.max(2, Math.min(src.height - sy, (box.h / 100) * src.height));

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (fitMode === "contain") {
    const srcAspect = sw / sh;
    let dw = CR80_W;
    let dh = CR80_H;
    if (srcAspect > CR80_RATIO) {
      dh = CR80_W / srcAspect;
    } else {
      dw = CR80_H * srcAspect;
    }
    const dx = (CR80_W - dw) / 2;
    const dy = (CR80_H - dh) / 2;
    ctx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
  } else {
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, CR80_W, CR80_H);
  }

  if (colorMode !== "color") {
    const imgData = ctx.getImageData(0, 0, CR80_W, CR80_H);
    const data = imgData.data;
    if (colorMode === "bw") {
      for (let i = 0; i < data.length; i += 4) {
        const lum = Math.round(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
        data[i] = lum;
        data[i + 1] = lum;
        data[i + 2] = lum;
      }
    } else {
      // High-contrast Xerox / laser B&W for razor-sharp Aadhaar text & QR code
      for (let i = 0; i < data.length; i += 4) {
        const lum = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
        const boosted = Math.max(0, Math.min(255, Math.round((lum - 128) * 1.38 + 138)));
        data[i] = boosted;
        data[i + 1] = boosted;
        data[i + 2] = boosted;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  if (maskAadhaar && (maskScope === "both" || side === "front")) {
    // UIDAI Masked Aadhaar: cover the first 8 digits (XXXX XXXX) while keeping the last 4 digits intact
    const maskX = Math.round(CR80_W * 0.235);
    const maskW = Math.round(CR80_W * 0.365);
    const maskH = Math.round(CR80_H * 0.095);
    const baseMaskY = CR80_H * 0.775 + (maskOffsetY / 100) * CR80_H;
    const maskY = Math.max(10, Math.min(CR80_H - maskH - 10, Math.round(baseMaskY)));

    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(maskX, maskY, maskW, maskH);
    ctx.fillStyle = "#0f172a";
    ctx.font = `700 ${Math.round(maskH * 0.68)}px "JetBrains Mono", "Courier New", monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("XXXX  XXXX", maskX + maskW / 2, maskY + maskH / 2 + 1);
    ctx.restore();
  }

  if (showCardBorder) {
    ctx.strokeStyle = colorMode === "color" ? "#cbd5e1" : "#94a3b8";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, CR80_W - 2, CR80_H - 2);
  }
  return target;
}

const AADHAAR_PRESETS: CropPreset[] = [
  {
    id: "uidai-auto",
    label: "Auto-Detect Card Cut Lines",
    shortLabel: "Auto-Detect",
    front: { x: 4.5, y: 68.5, w: 44.5, h: 20.5 },
    back: { x: 51.0, y: 68.5, w: 44.5, h: 20.5 },
  },
  {
    id: "uidai-new",
    label: "UIDAI e-Aadhaar (2020–2026 Standard)",
    shortLabel: "UIDAI Standard",
    front: { x: 4.5, y: 69.0, w: 44.5, h: 20.2 },
    back: { x: 51.0, y: 69.0, w: 44.5, h: 20.2 },
  },
  {
    id: "uidai-classic",
    label: "UIDAI Classic e-Aadhaar (2016–2019)",
    shortLabel: "UIDAI Classic",
    front: { x: 5.0, y: 55.0, w: 41.0, h: 19.5 },
    back: { x: 47.0, y: 55.0, w: 41.0, h: 19.5 },
  },
];

const roundTenth = (v: number) => Math.round(v * 10) / 10;

const clampBox = (box: CropBox): CropBox => {
  const w = Math.max(MIN_BOX_W, Math.min(100, box.w));
  const h = Math.max(MIN_BOX_H, Math.min(100, box.h));
  const x = Math.max(0, Math.min(100 - w, box.x));
  const y = Math.max(0, Math.min(100 - h, box.y));
  return {
    x: roundTenth(x),
    y: roundTenth(y),
    w: roundTenth(w),
    h: roundTenth(h),
  };
};

/**
 * Converts a PDF coordinate rectangle [x1, y1, x2, y2] to viewport canvas coordinates [vx1, vy1, vx2, vy2].
 * Compatible with pdfjs-dist v6+ (which removed viewport.convertToViewportRectangle in favor of convertToViewportPoint).
 */
export function pdfRectToViewportRect(
  viewport: { convertToViewportPoint: (x: number, y: number) => number[] },
  rect: number[]
): [number, number, number, number] {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = rect || [];
  const [vx1, vy1] = viewport.convertToViewportPoint(x1, y1);
  const [vx2, vy2] = viewport.convertToViewportPoint(x2, y2);
  return [vx1, vy1, vx2, vy2];
}

/**
 * Word-wraps a string cleanly inside `maxWidth` on a 2D canvas context without truncation ellipses.
 */
function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length >= maxLines - 1) {
        const rest = words.slice(i).join(" ");
        lines.push(rest);
        return lines;
      }
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Draws an exact Adobe Acrobat Reader "Signature valid" stamp onto a 2D canvas context:
 * - Solid opaque white cover matching the exact PDF signature field rectangle
 * - Iconic Adobe Acrobat 3D vivid green (#00A836) checkmark with crisp black outline & black 3D drop-shadow behind the text
 * - Regular-weight (400) black Helvetica/Arial "Signature valid" title + indented compact multi-line black details matching Adobe Reader
 */
export function drawSignatureBadgeOnCanvas(
  ctx: CanvasRenderingContext2D,
  vx1: number,
  vy1: number,
  vx2: number,
  vy2: number,
  sigInfo?: PdfSignature
) {
  const rawX = Math.min(vx1, vx2);
  const rawY = Math.min(vy1, vy2);
  const rawW = Math.abs(vx2 - vx1);
  const rawH = Math.abs(vy2 - vy1);

  const bleed = Math.max(1, Math.min(2.5, rawH * 0.015));
  const sx = rawX - bleed;
  const sy = rawY - bleed;
  const sw = Math.max(rawW + bleed * 2, 110);
  const sh = Math.max(rawH + bleed * 2, 42);

  const signerName = (sigInfo?.signerName || "DS UNIQUE IDENTIFICATION AUTHORITY OF INDIA").trim();
  const signingTime = (sigInfo?.signingTime || "").trim();
  const reason = (sigInfo?.reason || "").trim();
  const location = (sigInfo?.location || "").trim();
  const isTampered = sigInfo?.isTampered === true;

  ctx.save();

  ctx.beginPath();
  ctx.rect(sx, sy, sw, sh);
  ctx.clip();

  // 1. Solid pure opaque white background (completely masks the old yellow "?" and "Signature Not Verified")
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(sx, sy, sw, sh);

  // 2. Classic Adobe Acrobat Reader 3D Vivid Green Checkmark (with black outline + 3D black shadow) behind text
  const iconSize = Math.min(sh * 0.74, sw * 0.56);
  const ix = sx + Math.min(sw * 0.22, sh * 0.42);
  const iy = sy + sh * 0.14;
  const is = iconSize;

  const traceCheckmark = (ox: number, oy: number) => {
    ctx.beginPath();
    ctx.moveTo(ix + is * 0.10 + ox, iy + is * 0.52 + oy);
    ctx.lineTo(ix + is * 0.23 + ox, iy + is * 0.41 + oy);
    ctx.lineTo(ix + is * 0.43 + ox, iy + is * 0.66 + oy);
    ctx.lineTo(ix + is * 0.81 + ox, iy + is * 0.08 + oy);
    ctx.lineTo(ix + is * 0.93 + ox, iy + is * 0.17 + oy);
    ctx.lineTo(ix + is * 0.43 + ox, iy + is * 0.88 + oy);
    ctx.closePath();
  };

  ctx.save();
  if (isTampered) {
    const traceCross = (ox: number, oy: number) => {
      ctx.beginPath();
      ctx.moveTo(ix + is * 0.18 + ox, iy + is * 0.18 + oy);
      ctx.lineTo(ix + is * 0.82 + ox, iy + is * 0.82 + oy);
      ctx.moveTo(ix + is * 0.82 + ox, iy + is * 0.18 + oy);
      ctx.lineTo(ix + is * 0.18 + ox, iy + is * 0.82 + oy);
    };
    ctx.lineCap = "butt";
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = Math.max(2.5, is * 0.17);
    traceCross(is * 0.035, is * 0.04);
    ctx.stroke();
    ctx.strokeStyle = "#dc2626";
    ctx.lineWidth = Math.max(2, is * 0.14);
    traceCross(0, 0);
    ctx.stroke();
  } else {
    ctx.fillStyle = "#000000";
    traceCheckmark(is * 0.036, is * 0.042);
    ctx.fill();

    ctx.fillStyle = "#00a836";
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = Math.max(1.1, is * 0.028);
    ctx.lineJoin = "miter";
    traceCheckmark(0, 0);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();

  // 3. Exact Adobe Acrobat Reader Regular-Weight (400) Black Typography ON TOP of the checkmark
  const titleX = sx + sh * 0.03;
  const detailX = sx + sh * 0.09;
  const maxTitleW = Math.max(40, sw - sh * 0.06);
  const maxDetailW = Math.max(40, Math.min(sw - (detailX - sx) - 2, sh * 1.42));

  let titleSize = Math.max(8, sh * 0.225);
  let detailSize = Math.max(5.2, sh * 0.098);

  const buildDetailLines = (dSize: number): string[] => {
    ctx.font = `400 ${dSize}px Helvetica, Arial, sans-serif`;
    const out: string[] = [];
    out.push(...wrapCanvasLines(ctx, `Digitally signed by ${signerName}`, maxDetailW, 3));
    if (signingTime && signingTime !== "Verified Timestamp") {
      out.push(...wrapCanvasLines(ctx, `Date: ${signingTime}`, maxDetailW, 2));
    }
    if (reason) {
      out.push(...wrapCanvasLines(ctx, `Reason: ${reason}`, maxDetailW, 1));
    }
    if (location) {
      out.push(...wrapCanvasLines(ctx, `Location: ${location}`, maxDetailW, 1));
    }
    return out;
  };

  let detailLines = buildDetailLines(detailSize);
  const topPad = sh * 0.03;
  const titleGap = sh * 0.055;
  const usableH = sh - topPad - sh * 0.03;
  const totalNeeded = titleSize * 1.05 + titleGap + detailLines.length * detailSize * 1.12;
  if (totalNeeded > usableH && totalNeeded > 0) {
    const shrink = Math.max(0.72, usableH / totalNeeded);
    titleSize *= shrink;
    detailSize *= shrink;
    detailLines = buildDetailLines(detailSize);
  }

  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillStyle = "#000000";

  let cursorY = sy + topPad;
  ctx.font = `400 ${titleSize}px Helvetica, Arial, sans-serif`;
  ctx.fillText(isTampered ? "Signature invalid" : "Signature valid", titleX, cursorY, maxTitleW);
  cursorY += titleSize * 1.05 + titleGap;

  ctx.font = `400 ${detailSize}px Helvetica, Arial, sans-serif`;
  const detailStep = detailSize * 1.12;
  for (const line of detailLines) {
    if (cursorY + detailSize * 0.85 > sy + sh) break;
    ctx.fillText(line, detailX, cursorY, maxDetailW);
    cursorY += detailStep;
  }

  ctx.restore();
}

interface DetectedCardCrop {
  front: CropBox;
  back: CropBox;
  confidence: "border" | "ink" | "fallback";
}

/**
 * Smart CR80-aware detector for Front & Back Aadhaar PVC card cut-out rectangles on ANY e-Aadhaar PDF
 * (handles 2020–2026 bottom-aligned e-Aadhaar, 2016–2019 off-center classic e-Aadhaar, and landscape scans).
 */
function autoDetectAadhaarCardBounds(srcCanvas: HTMLCanvasElement): DetectedCardCrop {
  return detectAadhaarBoundsShared(srcCanvas);
}

export const AadhaarCardMaker: React.FC<AadhaarCardMakerProps> = ({
  pdfDoc,
  pageNumber,
  signatures,
  detectedSignatureFields,
  onClose,
}) => {
  const { activeProfile: printerCalib } = usePrinterCalibration();
  const totalPages: number = pdfDoc?.numPages || 1;
  const [activePage, setActivePage] = useState<number>(pageNumber || 1);
  const [presetId, setPresetId] = useState<string>("uidai-auto");

  const [frontBox, setFrontBox] = useState<CropBox>({ ...AADHAAR_PRESETS[0].front });
  const [backBox, setBackBox] = useState<CropBox>({ ...AADHAAR_PRESETS[0].back });
  const [cropUndoStack, setCropUndoStack] = useState<Array<{ front: CropBox; back: CropBox }>>([]);
  const [cropRedoStack, setCropRedoStack] = useState<Array<{ front: CropBox; back: CropBox }>>([]);
  const [activeSide, setActiveSide] = useState<"front" | "back">("front");

  // Multi-Customer PVC Batch Queue (capture up to 4 cards from different PDF pages onto one A4 sheet)
  const [savedBatchPairs, setSavedBatchPairs] = useState<
    Array<{ id: string; label: string; front: HTMLCanvasElement; back: HTMLCanvasElement }>
  >([]);

  const [syncVertical, setSyncVertical] = useState<boolean>(true);
  const [lockAspectRatio, setLockAspectRatio] = useState<boolean>(true);
  const [fitMode, setFitMode] = useState<"fill" | "contain">("fill");

  const [bakeSignature, setBakeSignature] = useState<boolean>(true);
  const [swapSides, setSwapSides] = useState<boolean>(false);
  const [showCardBorder, setShowCardBorder] = useState<boolean>(true);
  const [showCutMarks, setShowCutMarks] = useState<boolean>(true);
  const [mirrorForPvc, setMirrorForPvc] = useState<boolean>(false);
  // 1-Click Masked Aadhaar (UIDAI privacy: masks first 8 digits as XXXX XXXX)
  const [maskAadhaar, setMaskAadhaar] = useState<boolean>(false);
  const [maskScope, setMaskScope] = useState<"both" | "front">("both");
  const [maskOffsetY, setMaskOffsetY] = useState<number>(0);
  const [batchHydrated, setBatchHydrated] = useState<boolean>(false);

  // Integrated Print Preview, Paper Selection & Direct Print state
  const [stageMode, setStageMode] = useState<"crop" | "preview">("crop");
  const [paperSizeId, setPaperSizeId] = useState<PaperSizeId>("a4");
  const [paperOrientation, setPaperOrientation] = useState<PaperOrientation>("portrait");
  const [cardArrangement, setCardArrangement] = useState<CardArrangement>("side-by-side");
  const [verticalAlign, setVerticalAlign] = useState<SheetVerticalAlign>("top");
  const [printScalePct, setPrintScalePct] = useState<number>(100);
  const [colorMode, setColorMode] = useState<PrintColorMode>("color");
  const [printCopies, setPrintCopies] = useState<number>(1);
  const [topMarginMm, setTopMarginMm] = useState<number>(20);
  const [cardGapMm, setCardGapMm] = useState<number>(8);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [printPreviewUrls, setPrintPreviewUrls] = useState<string[]>([]);
  const [cardsVersion, setCardsVersion] = useState<number>(0);
  const [showAdvancedPrint, setShowAdvancedPrint] = useState<boolean>(false);
  const [previewZoom, setPreviewZoom] = useState<"fit" | number>("fit");
  const attachPreviewZoomGestures = useZoomGestures({
    min: 0.5,
    max: 3.0,
    getZoom: () => (previewZoom === "fit" ? 1 : previewZoom),
    onChange: (next) => setPreviewZoom(Math.round(next * 100) / 100),
  });
  const cardZoomTitleId = useId();
  const [cardInspectorSide, setCardInspectorSide] = useState<"front" | "back" | "both" | null>(null);
  const [cardInspectorZoom, setCardInspectorZoom] = useState<number>(1.5);
  const [cardInspectorUrls, setCardInspectorUrls] = useState<{ front: string; back: string } | null>(null);
  const printStudio = useSimplePrintStudio();
  const printCtxRef = useRef<AadhaarPrintCtx | null>(null);

  const cropUndoStackRef = useRef(cropUndoStack);
  const cropRedoStackRef = useRef(cropRedoStack);
  cropUndoStackRef.current = cropUndoStack;
  cropRedoStackRef.current = cropRedoStack;

  const pushCropUndoSnapshot = useCallback(() => {
    setCropUndoStack((u) => [
      ...u.slice(-24),
      { front: { ...frontBoxRef.current }, back: { ...backBoxRef.current } },
    ]);
    setCropRedoStack([]);
  }, []);

  const handleCropUndo = useCallback(() => {
    const u = cropUndoStackRef.current;
    if (u.length === 0) return;
    const prev = u[u.length - 1];
    setCropUndoStack(u.slice(0, -1));
    setCropRedoStack((r) => [
      ...r.slice(-24),
      { front: { ...frontBoxRef.current }, back: { ...backBoxRef.current } },
    ]);
    setFrontBox(prev.front);
    setBackBox(prev.back);
  }, []);

  const handleCropRedo = useCallback(() => {
    const r = cropRedoStackRef.current;
    if (r.length === 0) return;
    const next = r[r.length - 1];
    setCropRedoStack(r.slice(0, -1));
    setCropUndoStack((u) => [
      ...u.slice(-24),
      { front: { ...frontBoxRef.current }, back: { ...backBoxRef.current } },
    ]);
    setFrontBox(next.front);
    setBackBox(next.back);
  }, []);

  const handleAddCurrentCardToBatch = useCallback(() => {
    const fSrc = frontCanvasRef.current;
    const bSrc = backCanvasRef.current;
    if (!fSrc || !bSrc) return;
    if (savedBatchPairs.length >= 4) return;
    const cloneCanvas = (src: HTMLCanvasElement) => {
      const c = document.createElement("canvas");
      c.width = src.width;
      c.height = src.height;
      c.getContext("2d")?.drawImage(src, 0, 0);
      return c;
    };
    const nextCount = savedBatchPairs.length + 1;
    const newEntry = {
      id: `pvc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      label: `Card #${nextCount} (P${activePage})`,
      front: cloneCanvas(fSrc),
      back: cloneCanvas(bSrc),
    };
    batchDirtyRef.current = true;
    setSavedBatchPairs((prev) => [...prev, newEntry]);
    setPrintCopies(Math.min(4, nextCount));
  }, [savedBatchPairs.length, activePage]);

  const pvcMakerAutosaveTimerRef = useRef<number | null>(null);
  const batchDirtyRef = useRef<boolean>(false);

  // Clear local PVC batch state and cancel pending autosave immediately on global privacy wipe
  useEffect(() => {
    const onGlobalWipe = () => {
      if (pvcMakerAutosaveTimerRef.current !== null) {
        window.clearTimeout(pvcMakerAutosaveTimerRef.current);
        pvcMakerAutosaveTimerRef.current = null;
      }
      batchDirtyRef.current = false;
      setSavedBatchPairs([]);
      setPrintCopies(1);
    };
    window.addEventListener(DRAFT_WIPE_EVENT, onGlobalWipe);
    return () => window.removeEventListener(DRAFT_WIPE_EVENT, onGlobalWipe);
  }, []);

  // Auto-restore saved Multi-Customer PVC Batch from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const draft = await loadWorkspaceDraft<
          Array<{ id: string; label: string; frontBlob: Blob; backBlob: Blob }>
        >("pvc-maker-batch");
        if (!draft || !Array.isArray(draft.payload) || draft.payload.length === 0 || cancelled) {
          setBatchHydrated(true);
          return;
        }
        const blobToCanvas = async (blob: Blob): Promise<HTMLCanvasElement> => {
          const url = URL.createObjectURL(blob);
          try {
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = () => reject(new Error("decode failed"));
              el.src = url;
            });
            const c = document.createElement("canvas");
            c.width = img.naturalWidth || 1011;
            c.height = img.naturalHeight || 638;
            c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
            return c;
          } finally {
            URL.revokeObjectURL(url);
          }
        };
        const restored: Array<{
          id: string;
          label: string;
          front: HTMLCanvasElement;
          back: HTMLCanvasElement;
        }> = [];
        for (const entry of draft.payload.slice(0, 4)) {
          const front = await blobToCanvas(entry.frontBlob);
          const back = await blobToCanvas(entry.backBlob);
          restored.push({ id: entry.id, label: entry.label, front, back });
        }
        if (!cancelled && restored.length > 0) {
          setSavedBatchPairs(restored);
          setPrintCopies(Math.min(4, restored.length));
        }
      } catch {
        // ignore IndexedDB restore failures
      } finally {
        if (!cancelled) setBatchHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-save Multi-Customer PVC Batch to IndexedDB only when user mutates pairs (never on initial hydration)
  useEffect(() => {
    if (!batchHydrated || !batchDirtyRef.current) return;
    if (savedBatchPairs.length === 0) {
      void clearWorkspaceDraft("pvc-maker-batch");
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      pvcMakerAutosaveTimerRef.current = null;
      const writeToken = getDraftWriteToken("pvc-maker-batch");
      try {
        const canvasToBlob = (canvas: HTMLCanvasElement) =>
          new Promise<Blob>((resolve, reject) =>
            canvas.toBlob(
              (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
              "image/png"
            )
          );
        const serialized = await Promise.all(
          savedBatchPairs.slice(0, 4).map(async (pair) => ({
            id: pair.id,
            label: pair.label,
            frontBlob: await canvasToBlob(pair.front),
            backBlob: await canvasToBlob(pair.back),
          }))
        );
        if (cancelled) return;
        await saveWorkspaceDraft(
          "pvc-maker-batch",
          `PDF-to-PVC Batch (${serialized.length} card${serialized.length > 1 ? "s" : ""})`,
          serialized.length,
          serialized,
          { writeToken }
        );
      } catch {
        // ignore quota errors
      }
    }, 900);
    pvcMakerAutosaveTimerRef.current = timer;
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (pvcMakerAutosaveTimerRef.current === timer) {
        pvcMakerAutosaveTimerRef.current = null;
      }
    };
  }, [savedBatchPairs, batchHydrated]);

  useStudioShortcuts({
    onPrint: () => setStageMode((m) => (m === "preview" ? "crop" : "preview")),
    onUndo: stageMode === "crop" ? handleCropUndo : undefined,
    onRedo: stageMode === "crop" ? handleCropRedo : undefined,
  });

  useRegisterStudioHistory(
    stageMode === "crop"
      ? {
          canUndo: cropUndoStack.length > 0,
          canRedo: cropRedoStack.length > 0,
          undo: handleCropUndo,
          redo: handleCropRedo,
          label: "PVC Crop",
        }
      : null
  );

  const [canvasZoom, setCanvasZoom] = useState<number>(1.35);
  const [stageBaseWidth, setStageBaseWidth] = useState<number>(680);

  const [isRendering, setIsRendering] = useState<boolean>(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [autoDetectStatus, setAutoDetectStatus] = useState<string>("");
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [activeDragInfo, setActiveDragInfo] = useState<{ side: "front" | "back"; mode: DragHandle } | null>(null);

  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const frontCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const backCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageScrollRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<any>(null);
  const hasAutoDetectedRef = useRef<boolean>(false);

  const [sourceReady, setSourceReady] = useState<number>(0);
  const [sourceDims, setSourceDims] = useState<{ w: number; h: number }>({ w: 595, h: 842 });
  const frontBoxRef = useRef<CropBox>(frontBox);
  const backBoxRef = useRef<CropBox>(backBox);
  frontBoxRef.current = frontBox;
  backBoxRef.current = backBox;

  const selectedPaper = useMemo(
    () => PAPER_SPECS.find((p) => p.id === paperSizeId) || PAPER_SPECS[0],
    [paperSizeId]
  );

  const printPlan = useMemo(
    () =>
      computePrintSheetPlan(
        selectedPaper,
        paperOrientation,
        cardArrangement,
        verticalAlign,
        printScalePct,
        printCopies,
        topMarginMm,
        cardGapMm
      ),
    [
      selectedPaper,
      paperOrientation,
      cardArrangement,
      verticalAlign,
      printScalePct,
      printCopies,
      topMarginMm,
      cardGapMm,
    ]
  );

  const handleSelectPaper = (id: PaperSizeId) => {
    const spec = PAPER_SPECS.find((p) => p.id === id) || PAPER_SPECS[0];
    setPaperSizeId(id);
    setPaperOrientation(spec.defaultOrientation);
    setCardArrangement(spec.defaultArrangement);
    if (spec.isDirectTray || id === "4x6" || id === "5x7") {
      setPrintCopies(1);
      setPrintScalePct(100);
    }
  };

  const handleSelectArrangement = (next: CardArrangement) => {
    setCardArrangement(next);
    if (next === "stacked") {
      // Normal print: Front centered on top, Back centered right underneath in the center of the page
      setVerticalAlign("center");
    }
  };

  const handleSelectPrintScale = (pct: number) => {
    setPrintScalePct(pct);
    // When picking Large normal print (165% / 210%) on Portrait sheets, auto-switch to Top/Bottom centered so cards can grow full-width
    if (pct >= 150 && !selectedPaper.isDirectTray && paperOrientation === "portrait" && cardArrangement === "side-by-side") {
      setCardArrangement("stacked");
      setVerticalAlign("center");
      setPrintCopies(1);
    }
  };

  const applyQuickPrintPreset = (preset: "pvc-a4" | "a4-large" | "photo-4x6" | "pvc-tray") => {
    if (preset === "pvc-a4") {
      setPaperSizeId("a4");
      setPaperOrientation("portrait");
      setCardArrangement("side-by-side");
      setVerticalAlign("top");
      setPrintScalePct(100);
      setPrintCopies(1);
      setShowCutMarks(true);
      setShowCardBorder(true);
    } else if (preset === "a4-large") {
      setPaperSizeId("a4");
      setPaperOrientation("portrait");
      setCardArrangement("stacked");
      setVerticalAlign("center");
      setPrintScalePct(210);
      setPrintCopies(1);
      setShowCutMarks(false);
      setShowCardBorder(true);
    } else if (preset === "photo-4x6") {
      setPaperSizeId("4x6");
      setPaperOrientation("portrait");
      setCardArrangement("stacked");
      setVerticalAlign("center");
      setPrintScalePct(100);
      setPrintCopies(1);
      setShowCutMarks(true);
      setShowCardBorder(true);
    } else {
      setPaperSizeId("pvc-tray");
      setPaperOrientation("landscape");
      setCardArrangement("side-by-side");
      setPrintScalePct(100);
      setPrintCopies(1);
      setShowCutMarks(false);
    }
  };

  const dragRef = useRef<{
    side: "front" | "back";
    mode: DragHandle;
    startClientX: number;
    startClientY: number;
    startFront: CropBox;
    startBack: CropBox;
    rectW: number;
    rectH: number;
  } | null>(null);

  // Measure available stage width for responsive full-page sizing
  useEffect(() => {
    const updateWidth = () => {
      const el = stageScrollRef.current;
      if (!el) return;
      const avail = Math.max(460, el.clientWidth - 48);
      setStageBaseWidth(avail);
    };
    updateWidth();
    window.addEventListener("resize", updateWidth);
    return () => window.removeEventListener("resize", updateWidth);
  }, []);

  // Scroll the big PDF canvas directly onto the Aadhaar card crop area (referentially stable via refs)
  const focusOnCardRegion = useCallback(
    (targetZoom?: number, customFront?: CropBox, customBack?: CropBox) => {
      const f = customFront || frontBoxRef.current;
      const b = customBack || backBoxRef.current;
      const nextZoom = targetZoom ?? 1.45;
      setCanvasZoom(nextZoom);

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const scroller = stageScrollRef.current;
          if (!scroller) return;
          const centerXPct = (Math.min(f.x, b.x) + Math.max(f.x + f.w, b.x + b.w)) / 2;
          const centerYPct = (Math.min(f.y, b.y) + Math.max(f.y + f.h, b.y + b.h)) / 2;
          const targetScrollLeft = (centerXPct / 100) * scroller.scrollWidth - scroller.clientWidth / 2;
          const targetScrollTop = (centerYPct / 100) * scroller.scrollHeight - scroller.clientHeight / 2;
          scroller.scrollTo({
            left: Math.max(0, targetScrollLeft),
            top: Math.max(0, targetScrollTop),
            behavior: "smooth",
          });
        });
      });
    },
    []
  );

  // Fit full PDF page height cleanly inside the stage viewport
  const fitFullPage = useCallback(() => {
    const scroller = stageScrollRef.current;
    if (!scroller) {
      setCanvasZoom(1.0);
      return;
    }
    const availH = Math.max(300, scroller.clientHeight - 48);
    const availW = Math.max(400, scroller.clientWidth - 48);
    const aspect = sourceDims.h / Math.max(1, sourceDims.w);
    const idealW = Math.min(availW, availH / aspect);
    const nextZoom = Math.max(0.45, Math.min(1.5, idealW / Math.max(1, stageBaseWidth)));
    setCanvasZoom(Math.round(nextZoom * 100) / 100);
    requestAnimationFrame(() => {
      scroller.scrollTo({ left: 0, top: 0, behavior: "smooth" });
    });
  }, [sourceDims, stageBaseWidth]);

  // Snap a box's height to exact CR80 85.6×54mm ratio based on its current width
  const snapBoxToCr80Height = useCallback(
    (box: CropBox): CropBox => {
      const pageAspect = sourceDims.w / Math.max(1, sourceDims.h);
      const exactH = (box.w * pageAspect) / CR80_RATIO;
      return clampBox({ ...box, h: exactH });
    },
    [sourceDims]
  );

  const handleSnapActiveToCr80 = () => {
    setPresetId("custom");
    if (activeSide === "front") {
      const snapped = snapBoxToCr80Height(frontBox);
      setFrontBox(snapped);
      if (syncVertical) {
        setBackBox((prev) => clampBox({ ...prev, y: snapped.y, h: snapped.h }));
      }
    } else {
      const snapped = snapBoxToCr80Height(backBox);
      setBackBox(snapped);
      if (syncVertical) {
        setFrontBox((prev) => clampBox({ ...prev, y: snapped.y, h: snapped.h }));
      }
    }
  };

  // Update a single field of the active box (with optional vertical sync)
  const updateBoxField = useCallback(
    (side: "front" | "back", patch: Partial<CropBox>) => {
      setPresetId("custom");
      setAutoDetectStatus("");
      if (side === "front") {
        setFrontBox((prev) => {
          const next = clampBox({ ...prev, ...patch });
          if (syncVertical && (patch.y !== undefined || patch.h !== undefined)) {
            setBackBox((bPrev) => clampBox({ ...bPrev, y: next.y, h: next.h }));
          }
          return next;
        });
      } else {
        setBackBox((prev) => {
          const next = clampBox({ ...prev, ...patch });
          if (syncVertical && (patch.y !== undefined || patch.h !== undefined)) {
            setFrontBox((fPrev) => clampBox({ ...fPrev, y: next.y, h: next.h }));
          }
          return next;
        });
      }
    },
    [syncVertical]
  );

  // Keyboard shortcuts: Escape closes; Arrow keys micro-nudge selected Front/Back crop box!
  useEffect(() => {
    const handleKeyDown = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (ev.key === "Escape") {
        onClose();
        return;
      }

      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(ev.key)) {
        ev.preventDefault();
        const step = ev.shiftKey ? 0.5 : 0.1;
        const dx = ev.key === "ArrowLeft" ? -step : ev.key === "ArrowRight" ? step : 0;
        const dy = ev.key === "ArrowUp" ? -step : ev.key === "ArrowDown" ? step : 0;

        if (activeSide === "front") {
          setFrontBox((prev) => {
            const next = clampBox({ ...prev, x: prev.x + dx, y: prev.y + dy });
            if (syncVertical && dy !== 0) {
              setBackBox((b) => clampBox({ ...b, y: next.y }));
            }
            return next;
          });
        } else {
          setBackBox((prev) => {
            const next = clampBox({ ...prev, x: prev.x + dx, y: prev.y + dy });
            if (syncVertical && dy !== 0) {
              setFrontBox((f) => clampBox({ ...f, y: next.y }));
            }
            return next;
          });
        }
        setPresetId("custom");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, activeSide, syncVertical]);

  const runAutoDetectOnSource = useCallback(() => {
    const src = sourceCanvasRef.current;
    if (!src) return;
    const detected = autoDetectAadhaarCardBounds(src);
    setPresetId("uidai-auto");
    setFrontBox(detected.front);
    setBackBox(detected.back);
    setAutoDetectStatus(
      detected.confidence === "border"
        ? "Auto-aligned to e-Aadhaar card cut lines"
        : detected.confidence === "ink"
        ? "Auto-aligned to card content area"
        : "Using standard UIDAI cut preset"
    );
    focusOnCardRegion(1.35, detected.front, detected.back);
  }, [focusOnCardRegion]);

  // Render high-res PDF page (300 DPI safe) + optional authentic Adobe green-tick signature overlay
  useEffect(() => {
    let cancelled = false;
    if (!pdfDoc) return;

    const renderSource = async () => {
      if (renderTaskRef.current) {
        const prev = renderTaskRef.current;
        renderTaskRef.current = null;
        try {
          prev.cancel();
          await prev.promise;
        } catch {
          // ignore expected cancellation
        }
      }
      if (cancelled) return;

      setIsRendering(true);
      setRenderError(null);
      try {
        const page = await pdfDoc.getPage(activePage);
        if (cancelled) return;

        const unscaled = page.getViewport({ scale: 1.0 });
        const maxSideScale = 4500 / Math.max(unscaled.width, unscaled.height, 1);
        const targetScale = Math.min(4.8, Math.max(2.4, 2850 / Math.max(1, unscaled.width)), maxSideScale);
        const viewport = page.getViewport({ scale: targetScale });

        const offscreen = document.createElement("canvas");
        offscreen.width = Math.round(viewport.width);
        offscreen.height = Math.round(viewport.height);
        const ctx = offscreen.getContext("2d");
        if (!ctx) throw new Error("Canvas 2D context unavailable.");

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, offscreen.width, offscreen.height);

        const task = page.render({ canvas: offscreen, canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
        if (cancelled) return;

        if (bakeSignature) {
          const pageSigs = detectedSignatureFields.filter((s) => s.page === activePage);
          for (const sigField of pageSigs) {
            const [vx1, vy1, vx2, vy2] = pdfRectToViewportRect(viewport, sigField.rect);
            drawSignatureBadgeOnCanvas(ctx, vx1, vy1, vx2, vy2, signatures[0]);
          }
        }

        if (!cancelled) {
          sourceCanvasRef.current = offscreen;
          setSourceDims({ w: offscreen.width, h: offscreen.height });

          if (!hasAutoDetectedRef.current) {
            hasAutoDetectedRef.current = true;
            const detected = autoDetectAadhaarCardBounds(offscreen);
            setPresetId("uidai-auto");
            setFrontBox(detected.front);
            setBackBox(detected.back);
            setAutoDetectStatus(
              detected.confidence === "border"
                ? "Auto-aligned to e-Aadhaar card cut lines"
                : detected.confidence === "ink"
                ? "Auto-aligned to card content area"
                : "Using standard UIDAI cut preset"
            );
            // Smoothly zoom and center directly on the detected Front & Back cards
            focusOnCardRegion(1.35, detected.front, detected.back);
          }

          setSourceReady((v) => v + 1);
        }
      } catch (err: any) {
        if (err?.name !== "RenderingCancelledException" && !cancelled) {
          console.error("Failed rendering Aadhaar source page:", err);
          setRenderError("Could not render this PDF page for PVC cropping. Please close and reopen.");
        }
      } finally {
        if (!cancelled) setIsRendering(false);
      }
    };

    renderSource();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, activePage, bakeSignature, detectedSignatureFields, signatures, focusOnCardRegion]);

  // Paint the BIG interactive PDF canvas whenever source updates
  useEffect(() => {
    const src = sourceCanvasRef.current;
    const canvas = pageCanvasRef.current;
    if (!src || !canvas) return;
    const targetW = Math.min(src.width, 2800);
    const targetH = Math.max(120, Math.round(targetW * (src.height / Math.max(1, src.width))));
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, targetW, targetH);
  }, [sourceReady, isRendering]);

  // Paint crisp 350-DPI Front & Back CR80 previews (1180 × 744 px) in real time
  useEffect(() => {
    const src = sourceCanvasRef.current;
    if (!src) return;

    const effFront = swapSides ? backBox : frontBox;
    const effBack = swapSides ? frontBox : backBox;
    const common = {
      src,
      fitMode,
      colorMode,
      maskAadhaar,
      maskScope,
      maskOffsetY,
      showCardBorder,
    } as const;

    paintAadhaarCardCanvas({
      ...common,
      target: frontCanvasRef.current,
      box: effFront,
      side: "front",
    });
    paintAadhaarCardCanvas({
      ...common,
      target: backCanvasRef.current,
      box: effBack,
      side: "back",
    });
    setCardsVersion((v) => v + 1);
  }, [
    sourceReady,
    isRendering,
    frontBox,
    backBox,
    swapSides,
    showCardBorder,
    fitMode,
    colorMode,
    maskAadhaar,
    maskScope,
    maskOffsetY,
  ]);

  // Keep Print Preview sheet images live whenever cards or paper setup changes
  useEffect(() => {
    if (stageMode !== "preview") return;
    const front = frontCanvasRef.current;
    const back = backCanvasRef.current;
    if (!front || !back || isRendering) return;

    // Render crisp high-DPI preview (~267–300 DPI so zoomed font/color/QR inspection stays razor sharp)
    const previewPxPerMm = selectedPaper.isDirectTray ? 11.811 : 10.5;
    const urls = printPlan.pages.map((page) =>
      renderPrintPageToCanvas(
        page,
        front,
        back,
        previewPxPerMm,
        showCutMarks,
        printerCalib.offsetXmm,
        printerCalib.offsetYmm,
        savedBatchPairs.length > 0 ? savedBatchPairs : undefined,
        printerCalib.scalePct,
        mirrorForPvc
      ).toDataURL("image/png")
    );
    setPrintPreviewUrls(urls);
  }, [
    stageMode,
    cardsVersion,
    printPlan,
    showCutMarks,
    mirrorForPvc,
    isRendering,
    selectedPaper.isDirectTray,
    printerCalib.offsetXmm,
    printerCalib.offsetYmm,
    printerCalib.scalePct,
    savedBatchPairs,
  ]);

  // Direct pointer drag & 8-handle resize engine on the big PDF canvas
  const startBoxInteraction = (
    e: React.PointerEvent,
    side: "front" | "back",
    mode: DragHandle
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const overlay = overlayRef.current;
    if (!overlay) return;
    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    pushCropUndoSnapshot();
    setActiveSide(side);
    setActiveDragInfo({ side, mode });
    dragRef.current = {
      side,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startFront: { ...frontBox },
      startBack: { ...backBox },
      rectW: rect.width,
      rectH: rect.height,
    };
  };

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;

      const dxPct = ((e.clientX - drag.startClientX) / drag.rectW) * 100;
      const dyPct = ((e.clientY - drag.startClientY) / drag.rectH) * 100;
      const startBox = drag.side === "front" ? drag.startFront : drag.startBack;
      const pageAspect = sourceDims.w / Math.max(1, sourceDims.h);
      const isCorner = drag.mode === "nw" || drag.mode === "ne" || drag.mode === "sw" || drag.mode === "se";

      let x = startBox.x;
      let y = startBox.y;
      let w = startBox.w;
      let h = startBox.h;

      if (drag.mode === "move") {
        x = Math.max(0, Math.min(100 - startBox.w, startBox.x + dxPct));
        y = Math.max(0, Math.min(100 - startBox.h, startBox.y + dyPct));
      } else {
        const right0 = startBox.x + startBox.w;
        const bottom0 = startBox.y + startBox.h;

        if (drag.mode.includes("e")) {
          w = Math.max(MIN_BOX_W, Math.min(100 - startBox.x, startBox.w + dxPct));
        }
        if (drag.mode.includes("w")) {
          const nextX = Math.max(0, Math.min(right0 - MIN_BOX_W, startBox.x + dxPct));
          w = right0 - nextX;
          x = nextX;
        }
        if (drag.mode.includes("s")) {
          h = Math.max(MIN_BOX_H, Math.min(100 - startBox.y, startBox.h + dyPct));
        }
        if (drag.mode.includes("n")) {
          const nextY = Math.max(0, Math.min(bottom0 - MIN_BOX_H, startBox.y + dyPct));
          h = bottom0 - nextY;
          y = nextY;
        }

        // Preserve exact CR80 ratio when dragging any corner with Lock CR80 Ratio ON
        if (lockAspectRatio && isCorner) {
          const lockedH = (w * pageAspect) / CR80_RATIO;
          if (drag.mode.includes("n")) {
            const nextY = Math.max(0, bottom0 - lockedH);
            h = bottom0 - nextY;
            y = nextY;
            w = (h * CR80_RATIO) / pageAspect;
            if (drag.mode.includes("w")) {
              x = Math.max(0, right0 - w);
            }
          } else {
            const maxH = 100 - y;
            h = Math.max(MIN_BOX_H, Math.min(maxH, lockedH));
            w = (h * CR80_RATIO) / pageAspect;
            if (drag.mode.includes("w")) {
              x = Math.max(0, right0 - w);
            }
          }
        }
      }

      const nextBox = clampBox({ x, y, w, h });
      setPresetId("custom");
      setAutoDetectStatus("");

      if (drag.side === "front") {
        setFrontBox(nextBox);
        if (syncVertical) {
          setBackBox(clampBox({ ...drag.startBack, y: nextBox.y, h: nextBox.h }));
        }
      } else {
        setBackBox(nextBox);
        if (syncVertical) {
          setFrontBox(clampBox({ ...drag.startFront, y: nextBox.y, h: nextBox.h }));
        }
      }
    };

    const handlePointerUp = () => {
      if (dragRef.current) {
        dragRef.current = null;
        setActiveDragInfo(null);
      }
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [lockAspectRatio, syncVertical, sourceDims]);

  const applyPreset = (preset: CropPreset) => {
    if (preset.id === "uidai-auto") {
      runAutoDetectOnSource();
      return;
    }
    setPresetId(preset.id);
    setFrontBox({ ...preset.front });
    setBackBox({ ...preset.back });
    setAutoDetectStatus("");
    focusOnCardRegion(1.35, preset.front, preset.back);
  };

  const downloadCardPng = (side: "front" | "back") => {
    const canvas = side === "front" ? frontCanvasRef.current : backCanvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `Aadhaar_PVC_${side.toUpperCase()}_CR80_300DPI.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const openCardClarityZoom = (side: "front" | "back" | "both") => {
    const f = frontCanvasRef.current;
    const b = backCanvasRef.current;
    if (!f || !b) return;
    setCardInspectorUrls({
      front: f.toDataURL("image/png"),
      back: b.toDataURL("image/png"),
    });
    setCardInspectorZoom(side === "both" ? 1.25 : 1.75);
    setCardInspectorSide(side);
  };

  /**
   * Render 300 DPI print pages for an explicit Print Studio layout snapshot.
   * Used for both the initial sheet and every live paper/orientation/cut-mark/tone
   * change inside PrintStudioModal so the printed sheet always matches the dialog.
   */
  const buildAadhaarPagesForLayout = (
    layout: SimplePrintLayoutSnapshot,
    frontCanvas: HTMLCanvasElement,
    backCanvas: HTMLCanvasElement
  ): SimplePrintPage[] => {
    const liveCtx = printCtxRef.current;
    const fallbackPaper: PaperSizeId = liveCtx?.paperSizeId ?? paperSizeId;
    const nextPaperId: PaperSizeId =
      layout.paperSizeId === "a6" ||
      layout.paperSizeId === "4x6" ||
      layout.paperSizeId === "a4"
        ? layout.paperSizeId
        : fallbackPaper;
    const spec = PAPER_SPECS.find((p) => p.id === nextPaperId) || PAPER_SPECS[0];
    const currentColor: PrintColorMode = liveCtx?.colorMode ?? colorMode;
    const nextColorMode: PrintColorMode =
      layout.colorMode === "color"
        ? "color"
        : currentColor === "bw-sharp"
          ? "bw-sharp"
          : "bw";

    let pageFront = frontCanvas;
    let pageBack = backCanvas;
    const src = sourceCanvasRef.current;
    if (src) {
      const tonedFront = document.createElement("canvas");
      const tonedBack = document.createElement("canvas");
      const effFront = swapSides ? backBox : frontBox;
      const effBack = swapSides ? frontBox : backBox;
      paintAadhaarCardCanvas({
        target: tonedFront,
        src,
        box: effFront,
        side: "front",
        fitMode,
        colorMode: nextColorMode,
        maskAadhaar,
        maskScope,
        maskOffsetY,
        showCardBorder,
      });
      paintAadhaarCardCanvas({
        target: tonedBack,
        src,
        box: effBack,
        side: "back",
        fitMode,
        colorMode: nextColorMode,
        maskAadhaar,
        maskScope,
        maskOffsetY,
        showCardBorder,
      });
      pageFront = tonedFront;
      pageBack = tonedBack;
    }

    const plan = computePrintSheetPlan(
      spec,
      layout.orientation,
      liveCtx?.arrangement ?? cardArrangement,
      liveCtx?.verticalAlign ?? verticalAlign,
      liveCtx?.scalePct ?? printScalePct,
      liveCtx?.copies ?? printCopies,
      liveCtx?.topMarginMm ?? topMarginMm,
      liveCtx?.cardGapMm ?? cardGapMm
    );
    // Exact 300 DPI print raster (300 / 25.4 = 11.811 px/mm) with saved printer ±mm calibration
    const printPxPerMm = 300 / 25.4;
    return plan.pages.map((page) => ({
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      dataUrl: renderPrintPageToCanvas(
        page,
        pageFront,
        pageBack,
        printPxPerMm,
        layout.cutMarks,
        printerCalib.offsetXmm,
        printerCalib.offsetYmm,
        savedBatchPairs.length > 0 ? savedBatchPairs : undefined,
        printerCalib.scalePct,
        mirrorForPvc
      ).toDataURL("image/png"),
    }));
  };

  // Direct Print via Print Studio (exposes Paper Type, Paper Source, Driver Properties & 100% Scale)
  const handleDirectPrint = async () => {
    const front = frontCanvasRef.current;
    const back = backCanvasRef.current;
    if (!front || !back) return;

    setIsPrinting(true);
    setExportError(null);
    try {
      const initialCtx: AadhaarPrintCtx = {
        paperSizeId,
        orientation: selectedPaper.isDirectTray ? "landscape" : paperOrientation,
        arrangement: cardArrangement,
        verticalAlign,
        scalePct: printScalePct,
        copies: printCopies,
        topMarginMm,
        cardGapMm,
        cutMarks: showCutMarks,
        colorMode,
      };
      printCtxRef.current = initialCtx;

      const initialLayout: SimplePrintLayoutSnapshot = {
        paperSizeId:
          paperSizeId === "a6" || paperSizeId === "4x6" || paperSizeId === "a4"
            ? paperSizeId
            : "custom",
        orientation: initialCtx.orientation,
        cutMarks: initialCtx.cutMarks,
        borderless: true,
        colorMode: initialCtx.colorMode === "color" ? "color" : "grayscale",
      };
      const renderedPages = buildAadhaarPagesForLayout(initialLayout, front, back);
      const firstW = Number(renderedPages[0]?.widthMm) || 210;
      const firstH = Number(renderedPages[0]?.heightMm) || 297;

      await printStudio.openPrintStudio({
        pages: renderedPages,
        paperId: paperSizeId,
        paperShortName: selectedPaper.shortLabel,
        paperWidthMm: firstW,
        paperHeightMm: firstH,
        orientation: initialLayout.orientation,
        totalPhotosCount: Math.max(1, savedBatchPairs.length || printCopies),
        photoSizeLabel: "85.6×54 mm PVC",
        title: `e-Aadhaar PVC Smart Card Print (${selectedPaper.shortLabel})`,
        initialColorMode: initialLayout.colorMode,
        initialPaperTypePreset: mirrorForPvc ? "pvc" : "glossy",
        initialCutMarks: initialLayout.cutMarks,
        initialMirrorHorizontal: false,
        hasBakedCutMarks: initialLayout.cutMarks,
        calibration: {
          offsetXmm: printerCalib.offsetXmm,
          offsetYmm: printerCalib.offsetYmm,
          scalePct: printerCalib.scalePct,
        },
        onLayoutChange: (layout) => {
          const prev = printCtxRef.current || initialCtx;
          const nextPaperId: PaperSizeId =
            layout.paperSizeId === "a6" ||
            layout.paperSizeId === "4x6" ||
            layout.paperSizeId === "a4"
              ? layout.paperSizeId
              : prev.paperSizeId;
          const nextSpec = PAPER_SPECS.find((p) => p.id === nextPaperId) || PAPER_SPECS[0];
          const paperChanged = nextPaperId !== prev.paperSizeId;
          let nextArrangement = prev.arrangement;
          let nextCopies = prev.copies;
          let nextScalePct = prev.scalePct;
          if (paperChanged) {
            nextArrangement = nextSpec.defaultArrangement;
            if (nextSpec.isDirectTray || nextPaperId === "4x6" || nextPaperId === "5x7") {
              nextCopies = 1;
              nextScalePct = 100;
            }
          }
          const nextColor: PrintColorMode =
            layout.colorMode === "color"
              ? "color"
              : prev.colorMode === "bw-sharp"
                ? "bw-sharp"
                : "bw";
          printCtxRef.current = {
            ...prev,
            paperSizeId: nextPaperId,
            orientation: layout.orientation,
            arrangement: nextArrangement,
            copies: nextCopies,
            scalePct: nextScalePct,
            cutMarks: layout.cutMarks,
            colorMode: nextColor,
          };
          setPaperSizeId(nextPaperId);
          setPaperOrientation(layout.orientation);
          if (paperChanged) {
            setCardArrangement(nextArrangement);
            setPrintCopies(nextCopies);
            setPrintScalePct(nextScalePct);
          }
          setShowCutMarks(layout.cutMarks);
          setColorMode(nextColor);
        },
        renderPagesForLayout: (layout) => buildAadhaarPagesForLayout(layout, front, back),
        onError: setExportError,
        onAfterPrint: (pages) => {
          const ctxNow = printCtxRef.current || initialCtx;
          const paperNow = PAPER_SPECS.find((p) => p.id === ctxNow.paperSizeId) || selectedPaper;
          const safePaper = paperNow.shortLabel.replace(/[^a-zA-Z0-9]+/g, "_");
          const printFilename = `Aadhaar_PVC_${maskAadhaar ? "Masked_" : ""}${safePaper}_PrintReady.pdf`;
          void buildSheetPdfBlob(pages)
            .then((blob) =>
              saveReprintJob({
                category: "pvc-sheet",
                title: `Aadhaar PVC ${maskAadhaar ? "(Masked) " : ""}${
                  savedBatchPairs.length > 0
                    ? `Batch (${savedBatchPairs.length})`
                    : "Card"
                }`,
                subtitle: `${paperNow.shortLabel} · ${pages.length} page${
                  pages.length > 1 ? "s" : ""
                }`,
                filename: printFilename,
                mimeType: "application/pdf",
                blob,
              })
            )
            .catch(() => {
              // Reprint filing is non-fatal; printing continues normally.
            });
        },
      });
    } catch (err) {
      console.error("Direct print failed:", err);
      setExportError("Direct print could not prepare the print sheet. Use Download Print PDF instead.");
    } finally {
      setIsPrinting(false);
    }
  };

  const downloadPrintSheetPdf = async () => {
    const front = frontCanvasRef.current;
    const back = backCanvasRef.current;
    if (!front || !back) return;

    setIsExporting(true);
    setExportError(null);
    try {
      const pdf = await PDFDocument.create();
      const ptPerMm = 72 / 25.4;

      const frontBytes = Uint8Array.from(atob(front.toDataURL("image/png").split(",")[1]), (c) =>
        c.charCodeAt(0)
      );
      const backBytes = Uint8Array.from(atob(back.toDataURL("image/png").split(",")[1]), (c) =>
        c.charCodeAt(0)
      );

      const frontImg = await pdf.embedPng(frontBytes);
      const backImg = await pdf.embedPng(backBytes);

      const embeddedBatch = await Promise.all(
        savedBatchPairs.map(async (bp) => {
          const fB = Uint8Array.from(atob(bp.front.toDataURL("image/png").split(",")[1]), (c) =>
            c.charCodeAt(0)
          );
          const bB = Uint8Array.from(atob(bp.back.toDataURL("image/png").split(",")[1]), (c) =>
            c.charCodeAt(0)
          );
          return {
            front: await pdf.embedPng(fB),
            back: await pdf.embedPng(bB),
          };
        })
      );

      const calibScale = Math.max(0.95, Math.min(1.05, (printerCalib.scalePct || 100) / 100));

      for (const pagePlan of printPlan.pages) {
        const pageW = pagePlan.widthMm * ptPerMm;
        const pageH = pagePlan.heightMm * ptPerMm;
        const page = pdf.addPage([pageW, pageH]);
        const cx = pageW / 2;
        const cy = pageH / 2;

        let frontCursor = 0;
        let backCursor = 0;
        for (let idx = 0; idx < pagePlan.items.length; idx++) {
          const item = pagePlan.items[idx];
          let img = item.side === "front" ? frontImg : backImg;
          if (embeddedBatch.length > 0) {
            const pairIdx = item.side === "front" ? frontCursor++ : backCursor++;
            if (pairIdx < embeddedBatch.length) {
              img = item.side === "front" ? embeddedBatch[pairIdx].front : embeddedBatch[pairIdx].back;
            }
          }
          const rawBx = (item.xMm + printerCalib.offsetXmm) * ptPerMm;
          const rawBy = pageH - (item.yMm + printerCalib.offsetYmm + item.hMm) * ptPerMm;
          const rawBw = item.wMm * ptPerMm;
          const rawBh = item.hMm * ptPerMm;

          // Apply fine printer calibration scale around the exact center of the sheet
          const bx = cx + (rawBx - cx) * calibScale;
          const by = cy + (rawBy - cy) * calibScale;
          const bw = rawBw * calibScale;
          const bh = rawBh * calibScale;

          if (item.rotate90) {
            page.drawImage(img, {
              x: bx + bw,
              y: by,
              width: bh,
              height: bw,
              rotate: degrees(90),
            });
          } else {
            page.drawImage(img, { x: bx, y: by, width: bw, height: bh });
          }

          if (showCutMarks && pagePlan.allowCutMarks) {
            const markLen = 4.0 * ptPerMm * calibScale;
            const markGap = 1.0 * ptPerMm * calibScale;
            const midTick = 2.4 * ptPerMm * calibScale;
            const markColor = rgb(0.06, 0.09, 0.16);
            const markThickness = 0.95; // Crisp ~2.5-4px at 300 DPI
            const corners = [
              { x: bx, y: by, dx: -1, dy: -1 },
              { x: bx + bw, y: by, dx: 1, dy: -1 },
              { x: bx, y: by + bh, dx: -1, dy: 1 },
              { x: bx + bw, y: by + bh, dx: 1, dy: 1 },
            ];
            for (const c of corners) {
              page.drawLine({
                start: { x: c.x + c.dx * markGap, y: c.y },
                end: { x: c.x + c.dx * (markGap + markLen), y: c.y },
                thickness: markThickness,
                color: markColor,
              });
              page.drawLine({
                start: { x: c.x, y: c.y + c.dy * markGap },
                end: { x: c.x, y: c.y + c.dy * (markGap + markLen) },
                thickness: markThickness,
                color: markColor,
              });
            }
            // Mid-side exterior ticks (top, bottom, left, right)
            const midX = bx + bw / 2;
            const midY = by + bh / 2;
            page.drawLine({
              start: { x: midX, y: by - markGap },
              end: { x: midX, y: by - markGap - midTick },
              thickness: markThickness,
              color: markColor,
            });
            page.drawLine({
              start: { x: midX, y: by + bh + markGap },
              end: { x: midX, y: by + bh + markGap + midTick },
              thickness: markThickness,
              color: markColor,
            });
            page.drawLine({
              start: { x: bx - markGap, y: midY },
              end: { x: bx - markGap - midTick, y: midY },
              thickness: markThickness,
              color: markColor,
            });
            page.drawLine({
              start: { x: bx + bw + markGap, y: midY },
              end: { x: bx + bw + markGap + midTick, y: midY },
              thickness: markThickness,
              color: markColor,
            });
          }
        }
      }

      const pdfBytes = await pdf.save();
      const blob = new Blob([pdfBytes as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safePaper = selectedPaper.shortLabel.replace(/[^a-zA-Z0-9]+/g, "_");
      const filename = `Aadhaar_PVC_${maskAadhaar ? "Masked_" : ""}${safePaper}_PrintReady.pdf`;
      link.download = filename;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      void saveReprintJob({
        category: "pvc-sheet",
        title: `Aadhaar PVC ${maskAadhaar ? "(Masked) " : ""}${
          savedBatchPairs.length > 0 ? `Batch (${savedBatchPairs.length})` : "Card"
        }`,
        subtitle: `${selectedPaper.shortLabel} · ${printPlan.pages.length} page${
          printPlan.pages.length > 1 ? "s" : ""
        }`,
        filename,
        mimeType: "application/pdf",
        blob,
      });
    } catch (err) {
      console.error("Aadhaar PVC print PDF export failed:", err);
      setExportError("Could not generate Print PDF. Please try downloading Front/Back PNGs.");
    } finally {
      setIsExporting(false);
    }
  };

  // Compute physical aspect ratio of a crop box so user sees whether it matches CR80 (1.585:1)
  const getBoxAspect = (box: CropBox) => {
    const pxW = (box.w / 100) * sourceDims.w;
    const pxH = Math.max(1, (box.h / 100) * sourceDims.h);
    return pxW / pxH;
  };

  const activeBox = activeSide === "front" ? frontBox : backBox;
  const frontAspect = getBoxAspect(swapSides ? backBox : frontBox);
  const backAspect = getBoxAspect(swapSides ? frontBox : backBox);
  const displayCanvasW = Math.round(stageBaseWidth * canvasZoom);
  const displayCanvasH = Math.round(displayCanvasW * (sourceDims.h / Math.max(1, sourceDims.w)));

  const renderInteractiveBox = (side: "front" | "back", box: CropBox) => {
    const isActive = activeSide === side;
    const isDraggingThis = activeDragInfo?.side === side;
    const isFrontLabel = swapSides ? side === "back" : side === "front";
    const accentBorder = isFrontLabel ? "border-amber-500" : "border-emerald-500";
    const accentBg = isFrontLabel ? "bg-amber-500" : "bg-emerald-500";
    const handleBg = isFrontLabel ? "bg-amber-400 border-amber-950" : "bg-emerald-400 border-emerald-950";
    const labelText = isFrontLabel ? "FRONT" : "BACK";
    const ratio = getBoxAspect(box);
    const ratioOk = Math.abs(ratio - CR80_RATIO) <= 0.14;

    return (
      <div
        key={side}
        onPointerDown={(e) => startBoxInteraction(e, side, "move")}
        style={{
          left: `${box.x}%`,
          top: `${box.y}%`,
          width: `${box.w}%`,
          height: `${box.h}%`,
          touchAction: "none",
        }}
        className={`absolute select-none cursor-move transition-shadow ${
          isActive
            ? `z-20 border-[2.5px] ${accentBorder} shadow-[0_0_0_1px_rgba(255,255,255,0.85)]`
            : `z-10 border-2 ${accentBorder}/80 hover:${accentBorder}`
        }`}
      >
        {/* Top Tag Pill */}
        <div
          className={`absolute -top-6 left-0 flex items-center gap-1.5 px-2 py-0.5 rounded-t-md text-[11px] font-bold tracking-wide text-white shadow-sm whitespace-nowrap ${accentBg}`}
        >
          <span>{labelText}</span>
          <span className="font-mono font-normal opacity-90 text-[11px]">
            {ratio.toFixed(2)}:1 {ratioOk ? "✓" : ""}
          </span>
        </div>

        {/* Rule-of-thirds + Center Crosshair Guides when active or dragging */}
        {(isActive || isDraggingThis) && (
          <div className="absolute inset-0 pointer-events-none">
            <div className="absolute left-1/3 top-0 bottom-0 border-l border-dashed border-white/50" />
            <div className="absolute left-2/3 top-0 bottom-0 border-l border-dashed border-white/50" />
            <div className="absolute top-1/3 left-0 right-0 border-t border-dashed border-white/50" />
            <div className="absolute top-2/3 left-0 right-0 border-t border-dashed border-white/50" />
          </div>
        )}

        {/* 4 Corner Handles (NW, NE, SW, SE) */}
        <div
          onPointerDown={(e) => startBoxInteraction(e, side, "nw")}
          title="Drag top-left corner"
          style={{ touchAction: "none" }}
          className={`absolute -top-2 -left-2 w-4 h-4 rounded-sm border-2 shadow cursor-nwse-resize ${handleBg}`}
        />
        <div
          onPointerDown={(e) => startBoxInteraction(e, side, "ne")}
          title="Drag top-right corner"
          style={{ touchAction: "none" }}
          className={`absolute -top-2 -right-2 w-4 h-4 rounded-sm border-2 shadow cursor-nesw-resize ${handleBg}`}
        />
        <div
          onPointerDown={(e) => startBoxInteraction(e, side, "sw")}
          title="Drag bottom-left corner"
          style={{ touchAction: "none" }}
          className={`absolute -bottom-2 -left-2 w-4 h-4 rounded-sm border-2 shadow cursor-nesw-resize ${handleBg}`}
        />
        <div
          onPointerDown={(e) => startBoxInteraction(e, side, "se")}
          title="Drag bottom-right corner"
          style={{ touchAction: "none" }}
          className={`absolute -bottom-2 -right-2 w-4 h-4 rounded-sm border-2 shadow cursor-nwse-resize ${handleBg}`}
        />

        {/* 4 Edge Midpoint Handles (N, S, W, E) for exact border line alignment */}
        <div
          onPointerDown={(e) => startBoxInteraction(e, side, "n")}
          title="Drag top edge"
          style={{ touchAction: "none" }}
          className={`absolute -top-1.5 left-1/2 -translate-x-1/2 w-9 h-3 rounded-full border shadow cursor-ns-resize ${handleBg}`}
        />
        <div
          onPointerDown={(e) => startBoxInteraction(e, side, "s")}
          title="Drag bottom edge"
          style={{ touchAction: "none" }}
          className={`absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-9 h-3 rounded-full border shadow cursor-ns-resize ${handleBg}`}
        />
        <div
          onPointerDown={(e) => startBoxInteraction(e, side, "w")}
          title="Drag left edge"
          style={{ touchAction: "none" }}
          className={`absolute -left-1.5 top-1/2 -translate-y-1/2 w-3 h-9 rounded-full border shadow cursor-ew-resize ${handleBg}`}
        />
        <div
          onPointerDown={(e) => startBoxInteraction(e, side, "e")}
          title="Drag right edge"
          style={{ touchAction: "none" }}
          className={`absolute -right-1.5 top-1/2 -translate-y-1/2 w-3 h-9 rounded-full border shadow cursor-ew-resize ${handleBg}`}
        />
      </div>
    );
  };

  const activeQuickPreset =
    paperSizeId === "pvc-tray"
      ? "pvc-tray"
      : paperSizeId === "4x6" && printScalePct === 100
      ? "photo-4x6"
      : paperSizeId === "a4" &&
        printPlan.effectiveArrangement === "stacked" &&
        printScalePct >= 190
      ? "a4-large"
      : paperSizeId === "a4" &&
        printPlan.effectiveArrangement === "side-by-side" &&
        printScalePct === 100
      ? "pvc-a4"
      : null;

  return (
    <div className="fixed inset-0 z-50 w-screen h-[100dvh] bg-slate-100 dark:bg-zinc-950 flex flex-col overflow-hidden">
      {/* RESPONSIVE STUDIO HEADER (Adapts cleanly across 360px Mobile, Tablet & 1440px Desktop — Zero Button Clipping) */}
      <header className="min-h-12 py-1.5 px-2.5 sm:px-4 bg-white dark:bg-zinc-900 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
        {/* Zone 1: Back + Title */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to PDF Studio"
            className="flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Back</span>
          </button>
          <div className="hidden sm:flex w-7 h-7 rounded-lg bg-amber-600/15 text-amber-600 dark:text-amber-400 items-center justify-center shrink-0">
            <CreditCard className="w-4 h-4" />
          </div>
          <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-100 truncate whitespace-nowrap">
            <span className="sm:hidden">Aadhaar PVC</span>
            <span className="hidden sm:inline">e-Aadhaar PVC Card Maker</span>
          </h2>
        </div>

        {/* Zone 2: Clear 2-Step Workflow Switcher (1. Crop ↔ 2. Print Preview) */}
        <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-950 p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setStageMode("crop")}
            className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] sm:text-xs font-semibold flex items-center gap-1 sm:gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              stageMode === "crop"
                ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
            <span>1. Crop</span>
          </button>
          <button
            type="button"
            onClick={() => setStageMode("preview")}
            className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] sm:text-xs font-semibold flex items-center gap-1 sm:gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              stageMode === "preview"
                ? "bg-white dark:bg-zinc-800 text-emerald-600 dark:text-emerald-400 shadow-xs"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span className="sm:hidden">2. Print</span>
            <span className="hidden sm:inline">2. Print Preview</span>
          </button>
        </div>

        {/* Zone 3: Undo/Redo, Multi-Card Batch, Print & Save Actions */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 flex-wrap justify-end">
          {stageMode === "crop" && (
            <div className="inline-flex items-center gap-0.5 mr-0.5">
              <button
                type="button"
                disabled={cropUndoStack.length === 0}
                onClick={handleCropUndo}
                aria-label="Undo crop change"
                data-tip="Undo Crop (Ctrl+Z)"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={cropRedoStack.length === 0}
                onClick={handleCropRedo}
                aria-label="Redo crop change"
                data-tip="Redo Crop (Ctrl+Y)"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={isRendering || savedBatchPairs.length >= 4}
            onClick={handleAddCurrentCardToBatch}
            data-tip="Add Card to 4-Card A4 Batch"
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
          >
            <Users className="w-3.5 h-3.5 text-amber-600" />
            <span>+ Batch ({savedBatchPairs.length}/4)</span>
          </button>

          <button
            type="button"
            disabled={isRendering || isExporting || !!renderError}
            onClick={downloadPrintSheetPdf}
            className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-amber-600/40 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/60 disabled:opacity-50 text-amber-700 dark:text-amber-300 text-[11px] sm:text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors"
          >
            {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
            <span>Download PDF</span>
          </button>
          <button
            type="button"
            disabled={isRendering || isPrinting || !!renderError}
            onClick={handleDirectPrint}
            className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-[11px] sm:text-xs font-bold shadow-xs cursor-pointer whitespace-nowrap transition-colors"
          >
            {isPrinting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
            <span>Print Now</span>
          </button>
        </div>
      </header>

      {/* MAIN STUDIO WORKSPACE: UNOBSTRUCTED CANVAS / SHEET PREVIEW (LEFT) + COMPACT CONTEXT INSPECTOR (RIGHT) */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        {/* LEFT STAGE */}
        <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-slate-200/70 dark:bg-zinc-950 border-b md:border-b-0 md:border-r border-slate-200 dark:border-zinc-800">
          {/* Ultra-Compact Single-Row Stage Bar */}
          {stageMode === "crop" ? (
            <div className="h-11 px-3 bg-white dark:bg-zinc-900/95 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-2 shrink-0 overflow-x-auto md:overflow-visible no-scrollbar">
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setActiveSide("front")}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                      activeSide === "front"
                        ? "bg-amber-700 text-white shadow-xs"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    Front
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSide("back")}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                      activeSide === "back"
                        ? "bg-emerald-700 text-white shadow-xs"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    Back
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSyncVertical((v) => !v)}
                  data-tip="Align Front & Back Top/Height Together"
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
                    syncVertical
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  {syncVertical ? <Link2 className="w-3.5 h-3.5" /> : <Link2Off className="w-3.5 h-3.5" />}
                  <span>Sync Y/H</span>
                </button>

                <button
                  type="button"
                  onClick={() => setLockAspectRatio((v) => !v)}
                  data-tip="Lock Exact CR80 Card Ratio (85.6×54mm)"
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
                    lockAspectRatio
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  {lockAspectRatio ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  <span>CR80 Lock</span>
                </button>

                {totalPages > 1 && (
                  <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                    <button
                      type="button"
                      disabled={activePage <= 1}
                      onClick={() => setActivePage((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                      data-tip="Previous Page"
                      className="p-0.5 hover:text-amber-500 disabled:opacity-30 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-1 text-slate-700 dark:text-zinc-300">
                      {activePage}/{totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={activePage >= totalPages}
                      onClick={() => setActivePage((p) => Math.min(totalPages, p + 1))}
                      aria-label="Next page"
                      data-tip="Next Page"
                      className="p-0.5 hover:text-amber-500 disabled:opacity-30 cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => focusOnCardRegion(1.45)}
                  data-tip="Zoom Directly Onto Card Area"
                  className="px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-100 dark:bg-zinc-800 hover:bg-amber-700 hover:text-white text-slate-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>Focus Card</span>
                </button>
                <button
                  type="button"
                  onClick={fitFullPage}
                  data-tip="Fit Full PDF Page"
                  className="px-2 py-1 rounded-md text-[11px] font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>Fit</span>
                </button>
                <div className="flex items-center rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950">
                  <button
                    type="button"
                    onClick={() => setCanvasZoom((z) => Math.max(0.45, Math.round((z - 0.2) * 100) / 100))}
                    aria-label="Zoom out"
                    data-tip="Zoom Out"
                    className="p-1 text-slate-600 dark:text-zinc-300 hover:text-amber-500 cursor-pointer"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1 text-[11px] font-mono tabular-nums text-slate-700 dark:text-zinc-200 min-w-[40px] text-center">
                    {Math.round(canvasZoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setCanvasZoom((z) => Math.min(2.8, Math.round((z + 0.2) * 100) / 100))}
                    aria-label="Zoom in"
                    data-tip="Zoom In"
                    data-tip-align="right"
                    className="p-1 text-slate-600 dark:text-zinc-300 hover:text-amber-500 cursor-pointer"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="h-11 px-3 bg-white dark:bg-zinc-900/95 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0 overflow-x-auto">
              {/* 1-Click Smart Print Presets */}
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Quick Setup:</span>
                <div className="inline-flex rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                  {(
                    [
                      { id: "pvc-a4", label: "PVC Card (A4)" },
                      { id: "a4-large", label: "A4 Large Print" },
                      { id: "photo-4x6", label: "4×6 Photo" },
                      { id: "pvc-tray", label: "PVC Tray" },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyQuickPrintPreset(p.id)}
                      className={`px-2.5 py-1 rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                        activeQuickPreset === p.id
                          ? "bg-emerald-700 text-white shadow-xs"
                          : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Print Preview Canvas Zoom & Clarity Controls */}
              <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                <span className="hidden lg:inline text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400 mr-1">
                  {selectedPaper.shortLabel} ·{" "}
                  {printPlan.effectiveCardWMm.toFixed(0)}×{printPlan.effectiveCardHMm.toFixed(0)} mm (
                  {Math.round((printPlan.effectiveCardWMm / CARD_W_MM) * 100)}%)
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewZoom("fit")}
                  data-tip="Fit Sheet to Screen"
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
                    previewZoom === "fit"
                      ? "bg-emerald-700 text-white"
                      : "text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>Fit</span>
                </button>
                <div className="flex items-center rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewZoom((z) => {
                        const cur = z === "fit" ? 1.0 : z;
                        return Math.max(0.5, Math.round((cur - 0.25) * 100) / 100);
                      })
                    }
                    disabled={previewZoom !== "fit" && previewZoom <= 0.5}
                    aria-label="Zoom preview out"
                    data-tip="Zoom Out Preview"
                    className="p-1 text-slate-600 dark:text-zinc-300 hover:text-amber-500 cursor-pointer disabled:opacity-35"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewZoom("fit")}
                    aria-label="Reset preview zoom to fit"
                    data-tip="Reset to Fit"
                    className="px-1.5 text-[11px] font-mono tabular-nums text-slate-700 dark:text-zinc-200 min-w-[44px] text-center cursor-pointer"
                  >
                    {previewZoom === "fit" ? "Fit" : `${Math.round(previewZoom * 100)}%`}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewZoom((z) => {
                        const cur = z === "fit" ? 1.0 : z;
                        return Math.min(3.0, Math.round((cur + 0.25) * 100) / 100);
                      })
                    }
                    disabled={previewZoom !== "fit" && previewZoom >= 3.0}
                    aria-label="Zoom preview in"
                    data-tip="Zoom In Preview"
                    data-tip-align="right"
                    className="p-1 text-slate-600 dark:text-zinc-300 hover:text-amber-500 cursor-pointer disabled:opacity-35"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewZoom(2.0)}
                  title="Zoom 200% to check Aadhaar fonts & colors"
                  className={`hidden sm:inline-flex px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                    previewZoom === 2.0
                      ? "bg-amber-700 text-white"
                      : "bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 hover:bg-amber-700 hover:text-white"
                  }`}
                >
                  200%
                </button>
              </div>
            </div>
          )}

          {/* BIG Scrollable Interactive PDF Crop Canvas Stage (kept mounted so zoom/bitmap stay instant) */}
          <div
            ref={stageScrollRef}
            className={`flex-1 min-h-0 overflow-auto relative ${stageMode === "crop" ? "block" : "hidden"}`}
          >
            {renderError && (
              <div className="m-4 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs font-medium text-red-700 dark:text-red-300">
                {renderError}
              </div>
            )}

            <div className="w-max min-w-full min-h-full flex items-start justify-center p-6 sm:p-8">
              <div
                ref={overlayRef}
                style={{
                  width: `${displayCanvasW}px`,
                  height: `${displayCanvasH}px`,
                }}
                className="relative bg-white shadow-2xl ring-1 ring-slate-300 dark:ring-zinc-700 shrink-0 select-none"
              >
                {/* Crisp High-Res Rendered PDF Page */}
                <canvas
                  ref={pageCanvasRef}
                  className="w-full h-full block pointer-events-none"
                />

                {/* Subtle Dark Scrim Mask OUTSIDE Front & Back Crop Boxes */}
                {!isRendering && !renderError && (
                  <svg
                    className="absolute inset-0 w-full h-full pointer-events-none"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                  >
                    <defs>
                      <mask id="pvc-crop-cutout-mask">
                        <rect x="0" y="0" width="100" height="100" fill="white" />
                        <rect x={frontBox.x} y={frontBox.y} width={frontBox.w} height={frontBox.h} fill="black" />
                        <rect x={backBox.x} y={backBox.y} width={backBox.w} height={backBox.h} fill="black" />
                      </mask>
                    </defs>
                    <rect
                      x="0"
                      y="0"
                      width="100"
                      height="100"
                      fill="rgba(9, 9, 11, 0.45)"
                      mask="url(#pvc-crop-cutout-mask)"
                    />
                  </svg>
                )}

                {/* Interactive Draggable & Resizable FRONT and BACK Crop Boxes */}
                {!isRendering && !renderError && (
                  <>
                    {renderInteractiveBox("front", frontBox)}
                    {renderInteractiveBox("back", backBox)}
                  </>
                )}

                {/* Loading overlay */}
                {isRendering && (
                  <div className="absolute inset-0 bg-white/85 dark:bg-zinc-950/80 flex flex-col items-center justify-center gap-2 text-xs font-semibold text-slate-700 dark:text-zinc-200 z-30">
                    <Loader2 className="w-6 h-6 text-amber-600 animate-spin" />
                    <span>Rendering 300 DPI e-Aadhaar PDF for precision cropping...</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* CLEAN, UNOBSTRUCTED LIVE REAL-SCALE PRINT SHEET PREVIEW STAGE (WITH ZOOM FOR CLARITY CHECK) */}
          {stageMode === "preview" && (
            <div
              ref={attachPreviewZoomGestures}
              className="flex-1 min-h-0 overflow-auto p-5 sm:p-7"
            >
              <div className="w-max min-w-full min-h-full flex flex-wrap items-start justify-center gap-6 pb-4">
                {printPlan.pages.map((pagePlan, idx) => {
                  const previewUrl = printPreviewUrls[idx];
                  const isLandscapeSheet = pagePlan.widthMm > pagePlan.heightMm;
                  const zoomWidthPx =
                    previewZoom === "fit"
                      ? undefined
                      : Math.round(pagePlan.widthMm * (96 / 25.4) * previewZoom);
                  return (
                    <div key={pagePlan.pageIndex} className="flex flex-col items-center gap-2 shrink-0">
                      <div className="flex items-center justify-between w-full text-[11px] font-mono tabular-nums text-slate-600 dark:text-zinc-400 px-0.5 gap-3">
                        <span className="font-sans font-semibold text-slate-700 dark:text-zinc-200">
                          {pagePlan.label}
                        </span>
                        <span>
                          {pagePlan.widthMm.toFixed(0)} × {pagePlan.heightMm.toFixed(0)} mm
                          {previewZoom !== "fit" ? ` · ${Math.round(previewZoom * 100)}%` : ""}
                        </span>
                      </div>
                      <div
                        className="bg-white rounded-md shadow-2xl ring-1 ring-slate-300 dark:ring-zinc-700 overflow-hidden"
                        style={{
                          width: zoomWidthPx
                            ? `${zoomWidthPx}px`
                            : selectedPaper.isDirectTray
                            ? "min(440px, 85vw)"
                            : isLandscapeSheet
                            ? "min(720px, 85vw)"
                            : "min(540px, 82vw)",
                          aspectRatio: `${pagePlan.widthMm} / ${pagePlan.heightMm}`,
                        }}
                      >
                        {previewUrl ? (
                          <img
                            src={previewUrl}
                            alt={pagePlan.label}
                            className="w-full h-full object-contain block"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                            <Loader2 className="w-5 h-5 animate-spin mr-2" />
                            Building print preview...
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quiet Bottom Hint Line */}
          <div className="px-3 py-1.5 bg-white dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-zinc-400 shrink-0">
            <span className="truncate">
              {stageMode === "preview"
                ? "Printer tip: Choose Scale 100% (Actual Size) and Margins: None for accurate dimensions."
                : "Drag boxes or edges on the PDF · Use arrow keys to fine-nudge 0.1%."}
            </span>
            {autoDetectStatus && (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1 shrink-0">
                <ScanLine className="w-3.5 h-3.5" />
                {autoDetectStatus}
              </span>
            )}
          </div>
        </section>

        {/* COMPACT, CONTEXT-AWARE RIGHT INSPECTOR (Zero Duplication · Side-by-Side Live Cards) */}
        <aside className="w-full max-h-[42dvh] md:max-h-none md:w-[316px] lg:w-[352px] xl:w-[388px] shrink-0 bg-white dark:bg-zinc-900 flex flex-col overflow-y-auto pb-safe">
          <div className="p-4 space-y-4">
            {exportError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {exportError}
              </div>
            )}

            {/* COMPACT SIDE-BY-SIDE LIVE FRONT & BACK PREVIEWS (Always mounted for instant 350-DPI export!) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 dark:text-zinc-100">
                  Live Card Preview
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isRendering || !!renderError}
                    onClick={() => openCardClarityZoom("both")}
                    title="Zoom Front & Back cards to inspect font, color & QR clarity"
                    className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <ZoomIn className="w-3 h-3" />
                    <span>Zoom F/B</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSwapSides((s) => !s)}
                    title="Swap Front & Back sides"
                    className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 hover:text-amber-600 dark:hover:text-amber-400 flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>Swap F/B</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {/* Front Live Card */}
                <div className="space-y-1">
                  <div
                    onClick={() => setActiveSide(swapSides ? "back" : "front")}
                    className={`group relative rounded-lg overflow-hidden bg-white shadow-sm cursor-pointer transition-all ${
                      stageMode === "crop" && (swapSides ? activeSide === "back" : activeSide === "front")
                        ? "ring-2 ring-amber-500"
                        : "ring-1 ring-slate-200 dark:ring-zinc-700 hover:ring-amber-500/60"
                    }`}
                  >
                    <canvas ref={frontCanvasRef} className="w-full h-auto block aspect-[85.6/54]" />
                    <button
                      type="button"
                      disabled={isRendering || !!renderError}
                      onClick={(e) => {
                        e.stopPropagation();
                        openCardClarityZoom("front");
                      }}
                      aria-label="Zoom Front card"
                      title="Zoom Front card for clarity check"
                      className="absolute top-1 right-1 p-1 rounded-md bg-slate-900/75 text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-amber-700 transition-opacity cursor-pointer disabled:hidden"
                    >
                      <ZoomIn className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between px-0.5 text-[11px]">
                    <span className="font-semibold text-slate-700 dark:text-zinc-300">
                      Front{" "}
                      <span
                        className={`font-mono text-[11px] ${
                          Math.abs(frontAspect - CR80_RATIO) <= 0.14
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        {Math.abs(frontAspect - CR80_RATIO) <= 0.14 ? "✓" : "·"}
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isRendering || !!renderError}
                        onClick={() => openCardClarityZoom("front")}
                        title="Zoom Front card"
                        className="text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-0.5 disabled:opacity-40 cursor-pointer"
                      >
                        <ZoomIn className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={isRendering || !!renderError}
                        onClick={() => downloadCardPng("front")}
                        title="Download Front PNG (350 DPI)"
                        className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 hover:text-amber-600 dark:hover:text-amber-400 flex items-center gap-0.5 disabled:opacity-40 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>PNG</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Back Live Card */}
                <div className="space-y-1">
                  <div
                    onClick={() => setActiveSide(swapSides ? "front" : "back")}
                    className={`group relative rounded-lg overflow-hidden bg-white shadow-sm cursor-pointer transition-all ${
                      stageMode === "crop" && (swapSides ? activeSide === "front" : activeSide === "back")
                        ? "ring-2 ring-emerald-500"
                        : "ring-1 ring-slate-200 dark:ring-zinc-700 hover:ring-emerald-500/60"
                    }`}
                  >
                    <canvas ref={backCanvasRef} className="w-full h-auto block aspect-[85.6/54]" />
                    <button
                      type="button"
                      disabled={isRendering || !!renderError}
                      onClick={(e) => {
                        e.stopPropagation();
                        openCardClarityZoom("back");
                      }}
                      aria-label="Zoom Back card"
                      title="Zoom Back card for clarity check"
                      className="absolute top-1 right-1 p-1 rounded-md bg-slate-900/75 text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-emerald-700 transition-opacity cursor-pointer disabled:hidden"
                    >
                      <ZoomIn className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between px-0.5 text-[11px]">
                    <span className="font-semibold text-slate-700 dark:text-zinc-300">
                      Back{" "}
                      <span
                        className={`font-mono text-[11px] ${
                          Math.abs(backAspect - CR80_RATIO) <= 0.14
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        {Math.abs(backAspect - CR80_RATIO) <= 0.14 ? "✓" : "·"}
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isRendering || !!renderError}
                        onClick={() => openCardClarityZoom("back")}
                        title="Zoom Back card"
                        className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-0.5 disabled:opacity-40 cursor-pointer"
                      >
                        <ZoomIn className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={isRendering || !!renderError}
                        onClick={() => downloadCardPng("back")}
                        title="Download Back PNG (350 DPI)"
                        className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 flex items-center gap-0.5 disabled:opacity-40 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>PNG</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 dark:border-zinc-800" />

            {/* CONTEXT-FOCUSED CONTROLS: CROP MODE vs PRINT MODE */}
            {stageMode === "crop" ? (
              <div className="space-y-4">
                {/* 1. Auto-Detect & UIDAI Presets */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 dark:text-zinc-100">
                      Card Detection
                    </span>
                    <button
                      type="button"
                      onClick={runAutoDetectOnSource}
                      className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-3 rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                    {AADHAAR_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        disabled={isRendering}
                        onClick={() => applyPreset(p)}
                        className={`py-1.5 px-1.5 rounded-md cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                          presetId === p.id
                            ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                        }`}
                      >
                        {p.id === "uidai-auto" && <Sparkles className="w-3 h-3 shrink-0" />}
                        <span className="truncate">
                          {p.id === "uidai-auto"
                            ? "Auto"
                            : p.id === "uidai-standard"
                            ? "UIDAI New"
                            : "UIDAI Old"}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 2. Precision Manual Crop Sliders */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setActiveSide("front")}
                        className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                          activeSide === "front"
                            ? "bg-amber-700 text-white shadow-xs"
                            : "text-slate-600 dark:text-zinc-400"
                        }`}
                      >
                        Front Box
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveSide("back")}
                        className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                          activeSide === "back"
                            ? "bg-emerald-700 text-white shadow-xs"
                            : "text-slate-600 dark:text-zinc-400"
                        }`}
                      >
                        Back Box
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleSnapActiveToCr80}
                      title="Snap Height to exact 85.6 × 54 mm CR80 ratio"
                      className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Match CR80
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                    {(
                      [
                        { key: "x", label: "Left (X)", min: 0, max: 90, val: activeBox.x },
                        { key: "y", label: "Top (Y)", min: 0, max: 90, val: activeBox.y },
                        { key: "w", label: "Width (W)", min: MIN_BOX_W, max: 95, val: activeBox.w },
                        { key: "h", label: "Height (H)", min: MIN_BOX_H, max: 60, val: activeBox.h },
                      ] as const
                    ).map((ctrl) => (
                      <div key={ctrl.key} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-600 dark:text-zinc-400">{ctrl.label}</span>
                          <div className="flex items-center gap-1 font-mono tabular-nums">
                            <button
                              type="button"
                              onClick={() =>
                                updateBoxField(activeSide, { [ctrl.key]: roundTenth(ctrl.val - 0.2) })
                              }
                              className="w-4 h-4 rounded bg-slate-100 dark:bg-zinc-800 hover:bg-amber-700 hover:text-white flex items-center justify-center cursor-pointer"
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                            <span className="text-slate-800 dark:text-zinc-200 min-w-[34px] text-center text-[11px]">
                              {ctrl.val.toFixed(1)}%
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateBoxField(activeSide, { [ctrl.key]: roundTenth(ctrl.val + 0.2) })
                              }
                              className="w-4 h-4 rounded bg-slate-100 dark:bg-zinc-800 hover:bg-amber-700 hover:text-white flex items-center justify-center cursor-pointer"
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={ctrl.min}
                          max={ctrl.max}
                          step={0.1}
                          value={ctrl.val}
                          onChange={(e) =>
                            updateBoxField(activeSide, { [ctrl.key]: Number(e.target.value) })
                          }
                          className={`w-full h-1.5 cursor-pointer block ${
                            activeSide === "front" ? "accent-amber-600" : "accent-emerald-600"
                          }`}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border-t border-slate-200 dark:border-zinc-800" />

                {/* 3. Essential Card Options */}
                <div className="space-y-2.5">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-xs font-medium text-slate-700 dark:text-zinc-200">
                      Validated Green-Tick Signature
                    </span>
                    <input
                      type="checkbox"
                      checked={bakeSignature}
                      onChange={(e) => setBakeSignature(e.target.checked)}
                      className="w-4 h-4 accent-emerald-600 cursor-pointer"
                    />
                  </label>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-zinc-200">
                      Card Fit
                    </span>
                    <div className="inline-flex rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setFitMode("fill")}
                        className={`px-2.5 py-1 rounded-md cursor-pointer ${
                          fitMode === "fill"
                            ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                            : "text-slate-600 dark:text-zinc-400"
                        }`}
                      >
                        Fill CR80
                      </button>
                      <button
                        type="button"
                        onClick={() => setFitMode("contain")}
                        className={`px-2.5 py-1 rounded-md cursor-pointer ${
                          fitMode === "contain"
                            ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                            : "text-slate-600 dark:text-zinc-400"
                        }`}
                      >
                        No Stretch
                      </button>
                    </div>
                  </div>
                  {/* 1-Click UIDAI Masked Aadhaar Privacy Toggle */}
                  <div className="pt-2 border-t border-slate-100 dark:border-zinc-800 space-y-2">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-800 dark:text-zinc-200">
                        <Shield className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>Masked Aadhaar (XXXX-XXXX-1234)</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={maskAadhaar}
                        onChange={(e) => setMaskAadhaar(e.target.checked)}
                        className="rounded accent-emerald-600 cursor-pointer"
                      />
                    </label>
                    {maskAadhaar && (
                      <div className="space-y-2 pl-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                            Apply Mask To
                          </span>
                          <div className="inline-flex rounded-md bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                            <button
                              type="button"
                              onClick={() => setMaskScope("both")}
                              className={`px-2 py-0.5 rounded cursor-pointer ${
                                maskScope === "both"
                                  ? "bg-white dark:bg-zinc-800 text-emerald-600 dark:text-emerald-400 shadow-xs"
                                  : "text-slate-500 dark:text-zinc-400"
                              }`}
                            >
                              Front + Back
                            </button>
                            <button
                              type="button"
                              onClick={() => setMaskScope("front")}
                              className={`px-2 py-0.5 rounded cursor-pointer ${
                                maskScope === "front"
                                  ? "bg-white dark:bg-zinc-800 text-emerald-600 dark:text-emerald-400 shadow-xs"
                                  : "text-slate-500 dark:text-zinc-400"
                              }`}
                            >
                              Front Only
                            </button>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400">
                            <span>Mask Vertical Position</span>
                            <span className="font-mono tabular-nums font-semibold">
                              {maskOffsetY > 0 ? `+${maskOffsetY}%` : `${maskOffsetY}%`}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={-15}
                            max={12}
                            step={0.5}
                            value={maskOffsetY}
                            onChange={(e) => setMaskOffsetY(Number(e.target.value))}
                            className="w-full accent-emerald-600"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Clear Next Step Button to Print Preview */}
                <button
                  type="button"
                  disabled={isRendering || !!renderError}
                  onClick={() => setStageMode("preview")}
                  className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-zinc-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-zinc-900 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-40"
                >
                  <span>Continue to Print Preview</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Printer Calibration & Batch Reset Utility Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <PrinterCalibrationControl compact align="left" />
                  {savedBatchPairs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        batchDirtyRef.current = true;
                        setSavedBatchPairs([]);
                        setPrintCopies(1);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-950/30 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear Batch ({savedBatchPairs.length})</span>
                    </button>
                  )}
                </div>

                {/* 1. Paper Size & Orientation (Clean Single Row!) */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="pvc-paper-select"
                    className="text-xs font-bold text-slate-800 dark:text-zinc-100 block"
                  >
                    Paper &amp; Orientation
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      id="pvc-paper-select"
                      value={paperSizeId}
                      onChange={(e) => handleSelectPaper(e.target.value as PaperSizeId)}
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs font-semibold text-slate-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                    >
                      {PAPER_SPECS.map((spec) => (
                        <option key={spec.id} value={spec.id}>
                          {spec.shortLabel} ({Math.round(spec.widthMm)}×{Math.round(spec.heightMm)} mm)
                        </option>
                      ))}
                    </select>

                    {!selectedPaper.isDirectTray && (
                      <div className="inline-flex rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold shrink-0">
                        <button
                          type="button"
                          onClick={() => setPaperOrientation("portrait")}
                          className={`px-2 py-1 rounded-md cursor-pointer ${
                            paperOrientation === "portrait"
                              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                              : "text-slate-600 dark:text-zinc-400"
                          }`}
                        >
                          Port
                        </button>
                        <button
                          type="button"
                          onClick={() => setPaperOrientation("landscape")}
                          className={`px-2 py-1 rounded-md cursor-pointer ${
                            paperOrientation === "landscape"
                              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                              : "text-slate-600 dark:text-zinc-400"
                          }`}
                        >
                          Land
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. Layout & Alignment (Hidden for Direct 1:1 PVC Tray) */}
                {!selectedPaper.isDirectTray && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
                        Card Layout
                      </span>
                      <div className="grid grid-cols-2 rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => handleSelectArrangement("side-by-side")}
                          className={`py-1 rounded-md cursor-pointer whitespace-nowrap ${
                            printPlan.effectiveArrangement === "side-by-side"
                              ? "bg-amber-700 text-white shadow-xs"
                              : "text-slate-600 dark:text-zinc-400"
                          }`}
                        >
                          Left ↔ Right
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectArrangement("stacked")}
                          className={`py-1 rounded-md cursor-pointer whitespace-nowrap ${
                            printPlan.effectiveArrangement === "stacked"
                              ? "bg-amber-700 text-white shadow-xs"
                              : "text-slate-600 dark:text-zinc-400"
                          }`}
                        >
                          Top ↕ Bottom
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
                        Page Position
                      </span>
                      <div className="grid grid-cols-2 rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setVerticalAlign("top")}
                          className={`py-1 rounded-md cursor-pointer ${
                            verticalAlign === "top"
                              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                              : "text-slate-600 dark:text-zinc-400"
                          }`}
                        >
                          Top
                        </button>
                        <button
                          type="button"
                          onClick={() => setVerticalAlign("center")}
                          className={`py-1 rounded-md cursor-pointer ${
                            verticalAlign === "center"
                              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                              : "text-slate-600 dark:text-zinc-400"
                          }`}
                        >
                          Center
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* 3. Card Print Size (CR80 to Large A4 Normal Print) */}
                {!selectedPaper.isDirectTray && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-600 dark:text-zinc-400">Card Size</span>
                      <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                        {printPlan.effectiveCardWMm.toFixed(0)} × {printPlan.effectiveCardHMm.toFixed(0)} mm (
                        {Math.round((printPlan.effectiveCardWMm / CARD_W_MM) * 100)}%)
                      </span>
                    </div>
                    <div className="grid grid-cols-4 rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                      {(
                        [
                          { pct: 100, label: "CR80" },
                          { pct: 130, label: "130%" },
                          { pct: 165, label: "165%" },
                          { pct: 210, label: "Large" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.pct}
                          type="button"
                          onClick={() => handleSelectPrintScale(opt.pct)}
                          className={`py-1 rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                            printScalePct === opt.pct
                              ? "bg-emerald-700 text-white shadow-xs"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="range"
                      min={100}
                      max={220}
                      step={5}
                      value={printScalePct}
                      aria-label="Card print scale percentage"
                      onChange={(e) => setPrintScalePct(Number(e.target.value))}
                      className="w-full h-1.5 accent-emerald-600 cursor-pointer block"
                    />
                  </div>
                )}

                {/* 4. Color / B&W Print Mode */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
                    Print Color
                  </span>
                  <div className="grid grid-cols-3 rounded-lg bg-slate-100 dark:bg-zinc-950 p-0.5 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                    {(
                      [
                        { id: "color", label: "Color" },
                        { id: "bw", label: "Black & White" },
                        { id: "bw-sharp", label: "B&W Sharp" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setColorMode(m.id)}
                        className={`py-1.5 rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                          colorMode === m.id
                            ? m.id === "color"
                              ? "bg-amber-700 text-white shadow-xs"
                              : "bg-slate-800 dark:bg-zinc-200 text-white dark:text-zinc-900 shadow-xs"
                            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 5. Clean Marks & Signature Toggles */}
                <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-zinc-800">
                  <div className="grid grid-cols-2 gap-2">
                    {!selectedPaper.isDirectTray && (
                      <button
                        type="button"
                        onClick={() => setShowCutMarks((v) => !v)}
                        className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                          showCutMarks
                            ? "border-amber-500/60 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300"
                            : "border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-800"
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <Scissors className="w-3.5 h-3.5" />
                          <span>Cut Marks</span>
                        </span>
                        <span className="text-[11px] font-mono">{showCutMarks ? "ON" : "OFF"}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowCardBorder((v) => !v)}
                      className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                        selectedPaper.isDirectTray ? "col-span-2" : ""
                      } ${
                        showCardBorder
                          ? "border-emerald-500/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300"
                          : "border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-800"
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Square className="w-3.5 h-3.5" />
                        <span>Border</span>
                      </span>
                      <span className="text-[11px] font-mono">{showCardBorder ? "ON" : "OFF"}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setMirrorForPvc((v) => !v)}
                    className={`w-full px-2.5 py-2 rounded-lg border text-[11px] font-semibold flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                      mirrorForPvc
                        ? "border-violet-500/60 bg-violet-50 dark:bg-violet-950/30 text-violet-700 dark:text-violet-300"
                        : "border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-800"
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>PVC Dragon Sheet Mirror Print</span>
                    </span>
                    <span className="text-[11px] font-mono">{mirrorForPvc ? "ON" : "OFF"}</span>
                  </button>

                  <label className="flex items-center justify-between gap-2 px-1 py-1 cursor-pointer">
                    <span className="text-xs font-medium text-slate-700 dark:text-zinc-200">
                      Validated Green-Tick Signature
                    </span>
                    <input
                      type="checkbox"
                      checked={bakeSignature}
                      onChange={(e) => setBakeSignature(e.target.checked)}
                      className="w-4 h-4 accent-emerald-600 cursor-pointer"
                    />
                  </label>
                </div>

                {/* 6. Collapsible Spacing & Copies (Keeps main inspector calm & uncluttered!) */}
                {!selectedPaper.isDirectTray && (
                  <div className="border-t border-slate-200 dark:border-zinc-800 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedPrint((v) => !v)}
                      className="w-full flex items-center justify-between py-1 text-xs font-semibold text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>Copies &amp; Spacing</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums">
                        <span>
                          {Math.min(printCopies, printPlan.maxCopies)}× · {cardGapMm}mm
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${showAdvancedPrint ? "rotate-180" : ""}`}
                        />
                      </span>
                    </button>

                    {showAdvancedPrint && (
                      <div className="pt-2.5 space-y-3">
                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 block">
                            Card Pairs per Sheet (Max {printPlan.maxCopies})
                          </span>
                          <div className="grid grid-cols-4 gap-1.5">
                            {[1, 2, 3, 4].map((num) => (
                              <button
                                key={num}
                                type="button"
                                disabled={num > printPlan.maxCopies}
                                onClick={() => setPrintCopies(num)}
                                className={`py-1 rounded-md border text-[11px] font-bold cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                                  Math.min(printCopies, printPlan.maxCopies) === num
                                    ? "border-emerald-700 bg-emerald-700 text-white"
                                    : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300"
                                }`}
                              >
                                {num}×
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <div className="flex justify-between text-[11px] text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                              <span className="font-sans">Gap</span>
                              <span>{cardGapMm} mm</span>
                            </div>
                            <input
                              type="range"
                              min={2}
                              max={16}
                              step={1}
                              value={cardGapMm}
                              onChange={(e) => setCardGapMm(Number(e.target.value))}
                              className="w-full h-1.5 accent-emerald-600 cursor-pointer block"
                            />
                          </div>
                          <div className="space-y-1">
                            <div className="flex justify-between text-[11px] text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                              <span className="font-sans">Top Margin</span>
                              <span>{topMarginMm} mm</span>
                            </div>
                            <input
                              type="range"
                              min={8}
                              max={60}
                              step={2}
                              value={topMarginMm}
                              onChange={(e) => setTopMarginMm(Number(e.target.value))}
                              className="w-full h-1.5 accent-emerald-600 cursor-pointer block"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {printStudio.printToast && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-semibold shadow-lg flex items-center gap-2"
        >
          <span>{printStudio.printToast}</span>
          <button
            type="button"
            onClick={() => printStudio.setPrintToast(null)}
            aria-label="Dismiss print notification"
            className="text-emerald-100 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <PrintStudioModal {...printStudio.modalProps} />

      {/* FRONT & BACK CLARITY ZOOM INSPECTOR MODAL */}
      {cardInspectorSide && cardInspectorUrls && (
      <Modal
        open
        onClose={() => setCardInspectorSide(null)}
        labelledBy={cardZoomTitleId}
        initialFocus="panel"
        overlayClassName="items-center justify-center bg-slate-950/80 p-3 sm:p-5 backdrop-blur-xs"
        panelClassName="w-full max-w-5xl max-h-[92dvh] flex flex-col rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
      >
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-zinc-950 shrink-0">
              <div className="flex items-center gap-2">
                <h2 id={cardZoomTitleId} className="text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-100">
                  Card Clarity Zoom (350 DPI)
                </h2>
                <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-zinc-800 p-0.5 text-[11px] font-semibold">
                  {(
                    [
                      { id: "both", label: "Front + Back" },
                      { id: "front", label: "Front" },
                      { id: "back", label: "Back" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCardInspectorSide(tab.id)}
                      aria-pressed={cardInspectorSide === tab.id}
                      className={`min-h-[44px] sm:min-h-[32px] px-2.5 py-1 rounded-md cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                        cardInspectorSide === tab.id
                          ? "bg-white dark:bg-zinc-900 text-amber-700 dark:text-amber-300 shadow-xs"
                          : "text-slate-600 dark:text-zinc-400"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {([1, 1.5, 2, 3] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setCardInspectorZoom(z)}
                    aria-pressed={cardInspectorZoom === z}
                    className={`min-h-[44px] sm:min-h-[32px] px-2.5 sm:px-2 py-1 rounded-md text-[11px] font-mono font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                      cardInspectorZoom === z
                        ? "bg-amber-700 text-white"
                        : "bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
                    }`}
                  >
                    {Math.round(z * 100)}%
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setCardInspectorSide(null)}
                  aria-label="Close clarity zoom"
                  className="ml-1 w-11 h-11 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center text-slate-600 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:text-slate-300 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-auto p-5 bg-slate-100 dark:bg-zinc-950">
              <div className="w-max min-w-full flex flex-wrap items-start justify-center gap-6">
                {(cardInspectorSide === "both" || cardInspectorSide === "front") && (
                  <div className="flex flex-col items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-600 dark:text-zinc-400">
                      Front Side · {Math.round(cardInspectorZoom * 100)}%
                    </span>
                    <img
                      src={cardInspectorUrls.front}
                      alt="Front e-Aadhaar Card Zoom"
                      style={{ width: `${Math.round(420 * cardInspectorZoom)}px` }}
                      className="rounded-lg bg-white shadow-xl ring-1 ring-slate-300 dark:ring-zinc-700 block"
                    />
                  </div>
                )}
                {(cardInspectorSide === "both" || cardInspectorSide === "back") && (
                  <div className="flex flex-col items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-600 dark:text-zinc-400">
                      Back Side · {Math.round(cardInspectorZoom * 100)}%
                    </span>
                    <img
                      src={cardInspectorUrls.back}
                      alt="Back e-Aadhaar Card Zoom"
                      style={{ width: `${Math.round(420 * cardInspectorZoom)}px` }}
                      className="rounded-lg bg-white shadow-xl ring-1 ring-slate-300 dark:ring-zinc-700 block"
                    />
                  </div>
                )}
              </div>
            </div>
      </Modal>
      )}
    </div>
  );
};

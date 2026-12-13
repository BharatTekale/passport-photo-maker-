/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useEffect, useState, useMemo, useCallback } from "react";
import { PDFDocument } from "@cantoo/pdf-lib";
import {
  PassportSize,
  SheetSize,
  PhotoFilters,
  SHEET_SIZES,
  SheetPhotoItem,
} from "../types";
import { SinglePhotoExport } from "./SinglePhotoExport";
import type { ImageExifMetadata } from "../utils/exifMetadata";
import { usePrinterCalibration } from "../utils/printerCalibration";
import { PrinterCalibrationControl } from "./PrinterCalibrationControl";
import { useStudioShortcuts } from "../utils/useStudioShortcuts";
import { saveReprintJob } from "../utils/draftStorage";
import { useRegisterStudioHistory } from "../utils/studioUndoBus";
import {
  Printer,
  Scissors,
  Eye,
  Minus,
  Plus,
  FileText,
  FileImage,
  ArrowLeft,
  ImagePlus,
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Loader2,
  ArrowRight,
  RotateCcw,
  Sparkles,
  Pencil,
} from "lucide-react";
import {
  compositeCutoutOnBackground,
  loadImageElement,
  readFileAsDataUrl,
  recolorFlatBackground,
  renderPhotoWithSolidBackground,
  renderPhotoWithStudioBackground,
  replaceStudioBackgroundWithCutout,
  resolveAutoBackgroundFromCutout,
} from "../utils/autoBackground";
import { detectPortraitFramingBox } from "../utils/neuralSegmentation";
import { getStudioBgDisplayName } from "../utils/dressColor";
import type { AutoHdTier } from "../utils/autoHdEnhance";
import { DEFAULT_BG_COLOR, PRINT_BG_COLORS } from "../constants/passportStudio";

interface PrintLayoutPreviewProps {
  processedImage: string;
  selectedSize: PassportSize;
  customSize: { widthMm: number; heightMm: number };
  sheetSize: SheetSize;
  customSheetSize: { widthMm: number; heightMm: number };
  borderWidthPx: number;
  borderColor: string;
  gapMm: number;
  showCuttingLines: boolean;
  /** Current global backdrop colour, used by quick switchers and new photos. */
  backgroundColor: string;
  onChangeBackgroundColor: (color: string) => void;
  bgAutoMode: boolean;
  onChangeBgAutoMode: (auto: boolean) => void;
  autoHdEnhance?: boolean;
  filters: PhotoFilters;
  cropScale: number;
  cropRotate: number;
  cropX: number;
  cropY: number;

  sheetPhotos: SheetPhotoItem[];
  activeSheetPhotoId: string | null;
  onUpdateSheetPhotos: React.Dispatch<React.SetStateAction<SheetPhotoItem[]>>;
  onSaveCurrentAndAddNext: () => void;
  onEditSheetPhoto: (photoId: string) => void;
  onRemoveSheetPhoto: (photoId: string) => void;

  photoMetadata?: ImageExifMetadata | null;
  onApplyOptimalSize?: (target: {
    preset?: PassportSize | null;
    widthMm: number;
    heightMm: number;
  }) => void;
  onBackToFilters?: () => void;
  onBackToCrop?: () => void;
  dopStripEnabled?: boolean;
  onRequestEnableDopStrip?: () => void;
  mobileToolsOpen?: boolean;
  onSetMobileToolsOpen?: (open: boolean) => void;

  onChangeConfig: (updates: {
    sheetSize?: SheetSize;
    borderWidthPx?: number;
    borderColor?: string;
    gapMm?: number;
    showCuttingLines?: boolean;
    customSheetSize?: { widthMm: number; heightMm: number };
  }) => void;
}

interface ComputedGridLayout {
  marginMm: number;
  actualGapMm: number;
  cellWidthMm: number;
  cellHeightMm: number;
  cols: number;
  rows: number;
  maxCols: number;
  maxRows: number;
  renderedCount: number;
}

type SheetColorMode = "color" | "bw" | "bw-sharp";
type SheetOrientation = "portrait" | "landscape";
type SheetVerticalAlign = "top" | "center";
type PreviewZoomMode = "fit" | 75 | 100 | 125;

const SHEET_COMPACT_LABELS: Record<string, string> = {
  a4: "A4",
  a6: "A6",
  "4x6": "4×6",
  custom: "Custom",
};

function defaultOrientationForSheet(sheetId: string): SheetOrientation {
  if (sheetId === "a6" || sheetId === "4x6") return "landscape";
  return "portrait";
}

function makePhotoLabel(index: number): string {
  if (index < 26) {
    return `Photo ${String.fromCharCode(65 + index)}`;
  }
  return `Photo ${index + 1}`;
}

function nextUniquePhotoLabel(existing: SheetPhotoItem[], offset = 0): string {
  const used = new Set(existing.map((p) => p.label.trim().toLowerCase()));
  let idx = 0;
  let skipped = 0;
  while (idx < 200) {
    const candidate = makePhotoLabel(idx);
    if (!used.has(candidate.toLowerCase())) {
      if (skipped === offset) return candidate;
      skipped++;
    }
    idx++;
  }
  return `Photo ${existing.length + offset + 1}`;
}

/**
 * Evenly distribute the sheet capacity across all photos. With the default
 * 8-photo A6 sheet this yields the requested 4+4 / 3+3+2 / 2+2+2+2 splits.
 */
function applyEvenSplit(photos: SheetPhotoItem[], capacity: number): SheetPhotoItem[] {
  if (photos.length === 0) return photos;
  const slots = Math.max(1, Math.floor(capacity) || photos.length);
  const base = Math.max(1, Math.floor(slots / photos.length));
  const remainder = Math.max(0, slots - base * photos.length);
  return photos.map((photo, idx) => ({
    ...photo,
    copies: base + (idx < remainder ? 1 : 0),
  }));
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  verticalAnchor = 0.5
) {
  if (!img.naturalWidth || !img.naturalHeight) return;
  const imgRatio = img.naturalWidth / img.naturalHeight;
  const boxRatio = w / h;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (Math.abs(imgRatio - boxRatio) > 0.015) {
    if (imgRatio > boxRatio) {
      sw = img.naturalHeight * boxRatio;
      sx = (img.naturalWidth - sw) / 2;
    } else {
      sh = img.naturalWidth / boxRatio;
      sy = (img.naturalHeight - sh) * verticalAnchor;
    }
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

/**
 * Lightweight quick-crop used by "+ Add Photo (Multi)". Shows the selected
 * photo inside the exact 35×45 mm passport frame and offers one action:
 * "Add to Sheet →" (auto BG removal + border + even sheet split happen on add).
 */
function QuickCropModal({
  sourceUrl,
  photoWmm,
  photoHmm,
  bgColor,
  bgAutoMode,
  autoHdEnhance,
  borderWidthPx,
  onCancel,
  onAdd,
}: {
  sourceUrl: string;
  photoWmm: number;
  photoHmm: number;
  bgColor: string;
  bgAutoMode: boolean;
  autoHdEnhance: boolean;
  borderWidthPx: number;
  onCancel: () => void;
  onAdd: (payload: {
    dataUrl: string;
    rawSourceUrl: string;
    cutoutUrl?: string;
    bgColor: string;
    bgMode: "auto" | "manual";
    hdTier?: AutoHdTier;
  }) => void;
}) {
  const [zoom, setZoom] = useState(100);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [isPreparing, setIsPreparing] = useState(false);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const userAdjustedRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseOffsetX: number;
    baseOffsetY: number;
  } | null>(null);

  const clampOffset = (v: number) => Math.max(-120, Math.min(120, Math.round(v)));

  // Auto-frame wide / full-body portraits around the person's head & upper shoulders.
  useEffect(() => {
    let cancelled = false;
    userAdjustedRef.current = false;
    const probe = new Image();
    probe.onload = async () => {
      if (cancelled || userAdjustedRef.current || !probe.naturalWidth || !probe.naturalHeight) return;
      try {
        const box = await detectPortraitFramingBox(probe);
        if (cancelled || userAdjustedRef.current || !box) return;
        const coverScale = Math.max(photoWmm / probe.naturalWidth, photoHmm / probe.naturalHeight);
        // Overscan tight passport scans by >= 106% to automatically trim printed outer borders
        const baseZoomPct = 106;
        const baseDrawH = probe.naturalHeight * coverScale;
        const targetDrawH =
          box.headHeightRatio >= 0.52
            ? baseDrawH * (baseZoomPct / 100)
            : (0.38 * photoHmm) / Math.max(0.08, box.headHeightRatio);
        const idealZoom = Math.min(
          225,
          Math.max(baseZoomPct, Math.round((targetDrawH / baseDrawH) * 100))
        );
        const drawW = probe.naturalWidth * coverScale * (idealZoom / 100);
        const drawH = baseDrawH * (idealZoom / 100);
        const panX = (0.5 - box.faceCenterX) * drawW;
        const panY =
          box.headHeightRatio >= 0.52
            ? 0
            : 0.12 * photoHmm - (photoHmm - drawH) * 0.42 - box.headTop * drawH;
        setZoom(idealZoom);
        setOffsetX(clampOffset(panX / (0.005 * Math.max(1, photoWmm))));
        setOffsetY(clampOffset(panY / (0.005 * Math.max(1, photoHmm))));
      } catch {
        // Keep default framing if neural face detection is unavailable offline.
      }
    };
    probe.src = sourceUrl;
    return () => {
      cancelled = true;
    };
  }, [sourceUrl, photoWmm, photoHmm]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    userAdjustedRef.current = true;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseOffsetX: offsetX,
      baseOffsetY: offsetY,
    };
    try {
      frameRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const frame = frameRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !frame) return;
    const dxPct = ((e.clientX - drag.startX) / Math.max(1, frame.clientWidth)) * 200;
    const dyPct = ((e.clientY - drag.startY) / Math.max(1, frame.clientHeight)) * 200;
    setOffsetX(clampOffset(drag.baseOffsetX + dxPct));
    setOffsetY(clampOffset(drag.baseOffsetY + dyPct));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  };

  const handleAdd = async () => {
    if (isPreparing) return;
    setIsPreparing(true);
    try {
      const processed = await renderPhotoWithStudioBackground({
        sourceUrl,
        widthMm: photoWmm,
        heightMm: photoHmm,
        color: bgColor,
        smartAuto: bgAutoMode,
        autoHdEnhance,
        zoom: zoom / 100,
        offsetX,
        offsetY,
        verticalAnchor: 0.42,
      });
      onAdd({
        dataUrl: processed?.dataUrl || sourceUrl,
        rawSourceUrl: sourceUrl,
        cutoutUrl: processed?.cutoutUrl,
        bgColor: processed?.appliedColor || bgColor,
        bgMode: bgAutoMode ? "auto" : "manual",
        hdTier: processed?.hdTier,
      });
    } finally {
      setIsPreparing(false);
    }
  };

  const isFramedDefault = zoom === 100 && offsetX === 0 && offsetY === 0;

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Quick crop photo for the print sheet"
    >
      <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Quick Crop</h3>
            <p className="text-[10.5px] text-slate-500 dark:text-zinc-400">
              {photoWmm} × {photoHmm} mm frame · {bgAutoMode ? "Smart Auto BG" : "auto BG"}
              {borderWidthPx > 0 ? ` & ${borderWidthPx}px black border` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close quick crop"
            className="w-7 h-7 rounded-lg border border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex items-center justify-center">
            <div
              ref={frameRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="relative rounded-lg overflow-hidden ring-1 ring-slate-300 dark:ring-zinc-700 cursor-grab active:cursor-grabbing touch-none"
              style={{
                width: 210,
                height: Math.round((210 * photoHmm) / Math.max(1, photoWmm)),
                backgroundColor: bgColor,
              }}
              title="Drag photo to adjust framing"
            >
              <img
                src={sourceUrl}
                alt="Quick crop preview"
                draggable={false}
                className="absolute inset-0 w-full h-full object-cover select-none pointer-events-none"
                style={{
                  objectPosition: "50% 42%",
                  transform: `translate(${offsetX * 0.5}%, ${offsetY * 0.5}%) scale(${zoom / 100})`,
                }}
              />
              <div className="absolute inset-0 pointer-events-none border-2 border-dashed border-white/60" />
              <span className="absolute bottom-1 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/60 text-white text-[9px] font-mono tabular-nums whitespace-nowrap">
                {photoWmm} × {photoHmm} mm · Drag to frame
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold text-slate-600 dark:text-zinc-400">
                Zoom ({zoom}%)
              </span>
              {!isFramedDefault && (
                <button
                  type="button"
                  onClick={() => {
                    setZoom(100);
                    setOffsetX(0);
                    setOffsetY(0);
                  }}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
            <input
              type="range"
              aria-label="Quick crop zoom"
              min={100}
              max={280}
              value={zoom}
              onChange={(e) => {
                userAdjustedRef.current = true;
                setZoom(parseInt(e.target.value, 10));
              }}
              className="w-full h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
            />
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-zinc-400">
                Left / Right
                <input
                  type="range"
                  min={-120}
                  max={120}
                  value={offsetX}
                  onChange={(e) => {
                    userAdjustedRef.current = true;
                    setOffsetX(parseInt(e.target.value, 10));
                  }}
                  className="mt-1 w-full h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                />
              </label>
              <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-zinc-400">
                Up / Down
                <input
                  type="range"
                  min={-120}
                  max={120}
                  value={offsetY}
                  onChange={(e) => {
                    userAdjustedRef.current = true;
                    setOffsetY(parseInt(e.target.value, 10));
                  }}
                  className="mt-1 w-full h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                />
              </label>
            </div>
          </div>

          <button
            type="button"
            onClick={handleAdd}
            disabled={isPreparing}
            className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-70 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            {isPreparing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Removing background...</span>
              </>
            ) : (
              <>
                <span>Add to Sheet</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function computeSheetLayout(
  paperW: number,
  paperH: number,
  photoW: number,
  photoH: number,
  sheetId: string,
  requestedGapMm: number,
  requestedCount: number,
  verticalAlign: SheetVerticalAlign = "center"
): ComputedGridLayout {
  let marginMm = 6;
  let actualGapMm = requestedGapMm;
  let cellWidthMm = photoW;
  let cellHeightMm = photoH;

  if (sheetId === "a6" || sheetId === "4x6") {
    // A6 needs a 1.0 mm margin so 4 × 35 mm columns + three 2 mm gaps (146 mm)
    // fit inside 148 mm exactly. 4×6 photo paper keeps a 1.5 mm margin.
    marginMm = sheetId === "a6" ? 1.0 : 1.5;
    actualGapMm = Math.min(2.5, requestedGapMm);
    if (photoW === 35 && photoH === 45) {
      actualGapMm = Math.min(2, requestedGapMm);
    }

    // True photo-lab 2x2 inch (50.8mm) packing on 4x6" (152.4x101.6mm -> 6 photos 3x2) & A6 (148x105mm -> 4 photos 2x2)
    const isTwoByTwo = Math.abs(photoW - 51) <= 0.5 && Math.abs(photoH - 51) <= 0.5;
    if (isTwoByTwo && sheetId === "4x6") {
      // Exact 2.00" = 50.8mm fits 3x2 (or 2x3 portrait) cleanly edge-to-edge on 4x6 photo paper
      cellWidthMm = 50.8;
      cellHeightMm = 50.8;
      marginMm = 0;
      actualGapMm = 0;
    } else if (isTwoByTwo && sheetId === "a6") {
      marginMm = 1.0;
      actualGapMm = Math.min(1.0, requestedGapMm);
    } else {
      // For any other photo size on small photo paper, tighten margin/gap if doing so fits more photos cleanly
      const baseCols = Math.max(1, Math.floor((Math.max(photoW, paperW - 2 * marginMm) + actualGapMm) / (photoW + actualGapMm)));
      const baseRows = Math.max(1, Math.floor((Math.max(photoH, paperH - 2 * marginMm) + actualGapMm) / (photoH + actualGapMm)));
      const tightMargin = 0.8;
      const tightGap = Math.min(1.0, requestedGapMm);
      const tightCols = Math.max(1, Math.floor((Math.max(photoW, paperW - 2 * tightMargin) + tightGap) / (photoW + tightGap)));
      const tightRows = Math.max(1, Math.floor((Math.max(photoH, paperH - 2 * tightMargin) + tightGap) / (photoH + tightGap)));
      if (tightCols * tightRows > baseCols * baseRows) {
        marginMm = tightMargin;
        actualGapMm = tightGap;
      }
    }
  }

  const availableWidth = Math.max(cellWidthMm, paperW - 2 * marginMm);
  const availableHeight = Math.max(cellHeightMm, paperH - 2 * marginMm);

  const maxCols = Math.max(1, Math.floor((availableWidth + actualGapMm + 0.05) / (cellWidthMm + actualGapMm)));
  const maxRows = Math.max(1, Math.floor((availableHeight + actualGapMm + 0.05) / (cellHeightMm + actualGapMm)));
  const maxCapacity = maxCols * maxRows;

  let cols = maxCols;
  let rows = maxRows;
  const safeRequested = Math.max(1, requestedCount);

  if (safeRequested < maxCapacity) {
    if (verticalAlign === "top") {
      // Paper-saver packing: fill full rows across the top to leave maximum reusable bottom sheet area
      cols = Math.min(maxCols, safeRequested);
      rows = Math.min(maxRows, Math.ceil(safeRequested / cols));
    } else {
      let bestCols = maxCols;
      let bestRows = maxRows;
      let minUnused = Infinity;
      let bestAspectDiff = Infinity;
      const sheetRatio = availableWidth / availableHeight;

      for (let c = 1; c <= maxCols; c++) {
        for (let r = 1; r <= maxRows; r++) {
          const capacity = c * r;
          if (capacity >= safeRequested) {
            const unused = capacity - safeRequested;
            const gridRatio = (c * cellWidthMm) / (r * cellHeightMm);
            const aspectDiff = Math.abs(gridRatio - sheetRatio);
            if (unused < minUnused || (unused === minUnused && aspectDiff < bestAspectDiff)) {
              minUnused = unused;
              bestCols = c;
              bestRows = r;
              bestAspectDiff = aspectDiff;
            }
          }
        }
      }
      cols = bestCols;
      rows = bestRows;
    }
  }

  return {
    marginMm,
    actualGapMm,
    cellWidthMm,
    cellHeightMm,
    cols,
    rows,
    maxCols,
    maxRows,
    renderedCount: Math.min(requestedCount, cols * rows),
  };
}

export const PrintLayoutPreview: React.FC<PrintLayoutPreviewProps> = ({
  processedImage,
  selectedSize,
  customSize,
  sheetSize,
  customSheetSize,
  borderWidthPx,
  borderColor,
  gapMm,
  showCuttingLines,
  backgroundColor,
  onChangeBackgroundColor,
  bgAutoMode,
  onChangeBgAutoMode,
  autoHdEnhance = true,
  cropScale: _cropScale,
  sheetPhotos,
  activeSheetPhotoId,
  onUpdateSheetPhotos,
  onEditSheetPhoto,
  onRemoveSheetPhoto,
  onBackToFilters,
  onBackToCrop,
  dopStripEnabled = false,
  onRequestEnableDopStrip,
  mobileToolsOpen: controlledMobileToolsOpen,
  onSetMobileToolsOpen,
  onChangeConfig,
}) => {
  const { activeProfile: printerCalib } = usePrinterCalibration();
  const fullPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sheetViewportRef = useRef<HTMLDivElement | null>(null);
  const [sheetBox, setSheetBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);
  const drawSeqRef = useRef<number>(0);
  const prevSheetIdRef = useRef<string>(sheetSize.id);

  const [exportMode, setExportMode] = useState<"preview" | "single">("preview");
  const [internalMobileSheetToolsOpen, setInternalMobileSheetToolsOpen] = useState<boolean>(false);
  const mobileSheetToolsOpen =
    controlledMobileToolsOpen !== undefined ? controlledMobileToolsOpen : internalMobileSheetToolsOpen;
  const setMobileSheetToolsOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(mobileSheetToolsOpen) : next;
    if (onSetMobileToolsOpen) onSetMobileToolsOpen(resolved);
    else setInternalMobileSheetToolsOpen(resolved);
  };
  const [orientation, setOrientation] = useState<SheetOrientation>(() =>
    defaultOrientationForSheet(sheetSize.id)
  );
  const [verticalAlign, setVerticalAlign] = useState<SheetVerticalAlign>("center");
  const [colorMode, setColorMode] = useState<SheetColorMode>("color");
  const [previewZoom, setPreviewZoom] = useState<PreviewZoomMode>("fit");
  const [activePageIndex, setActivePageIndex] = useState<number>(0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isAddingPhotos, setIsAddingPhotos] = useState(false);
  const [quickCropQueue, setQuickCropQueue] = useState<string[]>([]);
  const [quickCropActive, setQuickCropActive] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    if (exportMode !== "preview") return;
    const el = sheetViewportRef.current;
    if (!el) return;
    const update = () => {
      const cs = window.getComputedStyle(el);
      const w =
        el.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0");
      const h =
        el.clientHeight - parseFloat(cs.paddingTop || "0") - parseFloat(cs.paddingBottom || "0");
      setSheetBox({ w: Math.max(0, Math.floor(w)), h: Math.max(0, Math.floor(h)) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("orientationchange", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("orientationchange", update);
    };
  }, [exportMode, sheetPhotos.length]);

  const photoW = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
  const photoH = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;

  const paperDetails = useMemo(() => {
    let baseW = 148;
    let baseH = 105;
    let baseName = "A6";
    if (sheetSize.id === "a4") {
      baseW = 210;
      baseH = 297;
      baseName = "A4";
    } else if (sheetSize.id === "4x6") {
      baseW = 152.4;
      baseH = 101.6;
      baseName = "4×6 Photo";
    } else if (sheetSize.id === "custom") {
      baseW = Math.max(50, customSheetSize.widthMm || 210);
      baseH = Math.max(50, customSheetSize.heightMm || 297);
      baseName = "Custom";
    }

    const shortSide = Math.min(baseW, baseH);
    const longSide = Math.max(baseW, baseH);
    const widthMm = orientation === "landscape" ? longSide : shortSide;
    const heightMm = orientation === "landscape" ? shortSide : longSide;
    const orientLabel = orientation === "landscape" ? "Landscape" : "Portrait";
    return {
      widthMm,
      heightMm,
      name: `${baseName} ${orientLabel}`,
      shortName: baseName,
    };
  }, [sheetSize.id, customSheetSize.widthMm, customSheetSize.heightMm, orientation]);

  // Always resolve the live active photo's latest 300-DPI image seamlessly
  const resolvedPhotos = useMemo<SheetPhotoItem[]>(() => {
    if (sheetPhotos.length === 0) {
      return [
        {
          id: activeSheetPhotoId || "live-photo",
          label: "Photo A",
          dataUrl: processedImage,
          copies: sheetSize.id === "a4" ? 30 : 8,
        },
      ];
    }
    return sheetPhotos.map((item, idx) => ({
      ...item,
      label: item.label || makePhotoLabel(idx),
      dataUrl:
        item.id === activeSheetPhotoId && !item.bgColor
          ? processedImage || item.dataUrl
          : item.dataUrl,
    }));
  }, [sheetPhotos, activeSheetPhotoId, processedImage, sheetSize.id]);

  // Expand each photo by its manual copy count into the ordered print slot list
  const slotEntries = useMemo<Array<{ url: string; label: string }>>(() => {
    const slots: Array<{ url: string; label: string }> = [];
    for (const item of resolvedPhotos) {
      const count = Math.max(0, Math.min(200, Math.floor(Number(item.copies) || 0)));
      if (!item.dataUrl || count <= 0) continue;
      for (let i = 0; i < count; i++) {
        slots.push({ url: item.dataUrl, label: item.label });
      }
    }
    return slots;
  }, [resolvedPhotos]);

  const slotUrls = useMemo<string[]>(
    () => slotEntries.map((s) => s.url),
    [slotEntries]
  );

  const capacityProbe = computeSheetLayout(
    paperDetails.widthMm,
    paperDetails.heightMm,
    photoW,
    photoH,
    sheetSize.id,
    gapMm,
    9999,
    verticalAlign
  );
  const maxAllowedPhotos = Math.max(1, capacityProbe.maxCols * capacityProbe.maxRows);

  const totalRequestedPhotos = slotUrls.length;
  const totalSheets = Math.max(1, Math.ceil(totalRequestedPhotos / maxAllowedPhotos));
  const safePageIndex = Math.min(activePageIndex, totalSheets - 1);

  const pageSlotUrls = useMemo(() => {
    const start = safePageIndex * maxAllowedPhotos;
    return slotUrls.slice(start, start + maxAllowedPhotos);
  }, [slotUrls, safePageIndex, maxAllowedPhotos]);

  const layout = computeSheetLayout(
    paperDetails.widthMm,
    paperDetails.heightMm,
    photoW,
    photoH,
    sheetSize.id,
    gapMm,
    pageSlotUrls.length,
    verticalAlign
  );

  // Keep page index valid when copy counts or sheet size shrink total sheets
  useEffect(() => {
    if (activePageIndex > totalSheets - 1) {
      setActivePageIndex(Math.max(0, totalSheets - 1));
    }
  }, [activePageIndex, totalSheets]);

  const skipNextAutoSheetDefaultsRef = useRef<boolean>(false);

  // Sync smart default orientation when switching sheet size; adjust single-photo default count only if 1 photo
  useEffect(() => {
    if (prevSheetIdRef.current === sheetSize.id) return;
    prevSheetIdRef.current = sheetSize.id;
    if (skipNextAutoSheetDefaultsRef.current) {
      skipNextAutoSheetDefaultsRef.current = false;
      return;
    }

    const nextOrient = defaultOrientationForSheet(sheetSize.id);
    setOrientation(nextOrient);

    // Compute capacity under the new orientation so single-photo count matches immediately
    const nextW =
      sheetSize.id === "a4"
        ? 210
        : sheetSize.id === "4x6"
        ? 152.4
        : sheetSize.id === "custom"
        ? Math.max(50, customSheetSize.widthMm || 210)
        : 148;
    const nextH =
      sheetSize.id === "a4"
        ? 297
        : sheetSize.id === "4x6"
        ? 101.6
        : sheetSize.id === "custom"
        ? Math.max(50, customSheetSize.heightMm || 297)
        : 105;
    const probe = computeSheetLayout(nextW, nextH, photoW, photoH, sheetSize.id, gapMm, 9999);
    const nextMax = Math.max(1, probe.maxCols * probe.maxRows);

    if (sheetPhotos.length === 1) {
      const targetDefault =
        sheetSize.id === "a6" || sheetSize.id === "4x6"
          ? Math.min(8, nextMax)
          : sheetSize.id === "a4"
          ? Math.min(30, nextMax)
          : Math.min(12, nextMax);
      onUpdateSheetPhotos((prev) =>
        prev.length === 1 ? [{ ...prev[0], copies: targetDefault }] : prev
      );
    }
  }, [sheetSize.id, customSheetSize.widthMm, customSheetSize.heightMm, photoW, photoH, gapMm, sheetPhotos.length, onUpdateSheetPhotos]);

  // Universal Top-Navbar Undo/Redo History for Print Sheet Setup
  interface PrintSheetHistorySnapshot {
    sheetSizeId: string;
    customSheetSize: { widthMm: number; heightMm: number };
    orientation: SheetOrientation;
    verticalAlign: SheetVerticalAlign;
    colorMode: SheetColorMode;
    borderWidthPx: number;
    borderColor: string;
    gapMm: number;
    showCuttingLines: boolean;
    photoCopies: Array<{ id: string; copies: number }>;
  }

  const sheetHistoryRef = useRef<{
    past: PrintSheetHistorySnapshot[];
    present: PrintSheetHistorySnapshot | null;
    future: PrintSheetHistorySnapshot[];
  }>({ past: [], present: null, future: [] });
  const isRestoringSheetHistoryRef = useRef<boolean>(false);
  const [, setSheetHistoryTick] = useState(0);

  const photoCopiesSignature = useMemo(
    () => sheetPhotos.map((p) => `${p.id}:${p.copies}`).join(","),
    [sheetPhotos]
  );

  const sheetSnapshotKey = `${sheetSize.id}|${customSheetSize.widthMm}x${customSheetSize.heightMm}|${orientation}|${verticalAlign}|${colorMode}|${borderWidthPx}|${borderColor}|${gapMm}|${showCuttingLines ? 1 : 0}|${photoCopiesSignature}`;

  const latestSheetSnapshotRef = useRef<PrintSheetHistorySnapshot>({
    sheetSizeId: sheetSize.id,
    customSheetSize: { ...customSheetSize },
    orientation,
    verticalAlign,
    colorMode,
    borderWidthPx,
    borderColor,
    gapMm,
    showCuttingLines,
    photoCopies: sheetPhotos.map((p) => ({ id: p.id, copies: p.copies })),
  });
  latestSheetSnapshotRef.current = {
    sheetSizeId: sheetSize.id,
    customSheetSize: { ...customSheetSize },
    orientation,
    verticalAlign,
    colorMode,
    borderWidthPx,
    borderColor,
    gapMm,
    showCuttingLines,
    photoCopies: sheetPhotos.map((p) => ({ id: p.id, copies: p.copies })),
  };

  const sheetSnapKeyOf = (s: PrintSheetHistorySnapshot) =>
    `${s.sheetSizeId}|${s.customSheetSize.widthMm}x${s.customSheetSize.heightMm}|${s.orientation}|${s.verticalAlign}|${s.colorMode}|${s.borderWidthPx}|${s.borderColor}|${s.gapMm}|${s.showCuttingLines ? 1 : 0}|${s.photoCopies.map((p) => `${p.id}:${p.copies}`).join(",")}`;

  useEffect(() => {
    if (isRestoringSheetHistoryRef.current) {
      isRestoringSheetHistoryRef.current = false;
      return;
    }
    const snap = latestSheetSnapshotRef.current;
    const h = sheetHistoryRef.current;
    if (!h.present) {
      h.present = snap;
      return;
    }
    if (sheetSnapKeyOf(h.present) === sheetSnapshotKey) return;

    const timer = window.setTimeout(() => {
      const curr = latestSheetSnapshotRef.current;
      const hist = sheetHistoryRef.current;
      if (!hist.present) {
        hist.present = curr;
        return;
      }
      if (sheetSnapKeyOf(hist.present) === sheetSnapKeyOf(curr)) return;
      hist.past = [...hist.past.slice(-39), hist.present];
      hist.present = curr;
      hist.future = [];
      setSheetHistoryTick((t) => t + 1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [sheetSnapshotKey]);

  const applySheetHistorySnapshot = useCallback(
    (snap: PrintSheetHistorySnapshot) => {
      isRestoringSheetHistoryRef.current = true;
      const targetSheet = SHEET_SIZES.find((s) => s.id === snap.sheetSizeId);
      if (targetSheet && targetSheet.id !== sheetSize.id) {
        skipNextAutoSheetDefaultsRef.current = true;
      }
      setOrientation(snap.orientation);
      setVerticalAlign(snap.verticalAlign);
      setColorMode(snap.colorMode);
      onChangeConfig({
        ...(targetSheet ? { sheetSize: targetSheet } : {}),
        customSheetSize: { ...snap.customSheetSize },
        borderWidthPx: snap.borderWidthPx,
        borderColor: snap.borderColor,
        gapMm: snap.gapMm,
        showCuttingLines: snap.showCuttingLines,
      });
      if (snap.photoCopies.length > 0) {
        const copiesById = new Map(snap.photoCopies.map((p) => [p.id, p.copies]));
        onUpdateSheetPhotos((prev) =>
          prev.map((item) =>
            copiesById.has(item.id) ? { ...item, copies: copiesById.get(item.id)! } : item
          )
        );
      }
    },
    [sheetSize.id, onChangeConfig, onUpdateSheetPhotos]
  );

  const handleSheetUndo = useCallback(() => {
    const h = sheetHistoryRef.current;
    if (h.past.length === 0 || !h.present) return;
    const previous = h.past[h.past.length - 1];
    h.past = h.past.slice(0, -1);
    h.future = [h.present, ...h.future.slice(0, 39)];
    h.present = previous;
    applySheetHistorySnapshot(previous);
    setSheetHistoryTick((t) => t + 1);
  }, [applySheetHistorySnapshot]);

  const handleSheetRedo = useCallback(() => {
    const h = sheetHistoryRef.current;
    if (h.future.length === 0 || !h.present) return;
    const next = h.future[0];
    h.future = h.future.slice(1);
    h.past = [...h.past.slice(-39), h.present];
    h.present = next;
    applySheetHistorySnapshot(next);
    setSheetHistoryTick((t) => t + 1);
  }, [applySheetHistorySnapshot]);

  useRegisterStudioHistory(
    exportMode !== "single"
      ? {
          canUndo: sheetHistoryRef.current.past.length > 0,
          canRedo: sheetHistoryRef.current.future.length > 0,
          undo: handleSheetUndo,
          redo: handleSheetRedo,
          label: "Print Sheet",
        }
      : null
  );

  const setPhotoCopies = (photoId: string, nextCopies: number) => {
    const clamped = Math.max(0, Math.min(99, Math.floor(Number.isFinite(nextCopies) ? nextCopies : 0)));
    onUpdateSheetPhotos((prev) => {
      const base = prev.length > 0 ? prev : resolvedPhotos;
      return base.map((item) => (item.id === photoId ? { ...item, copies: clamped } : item));
    });
  };

  const handleEqualSplit = () => {
    if (resolvedPhotos.length === 0) return;
    onUpdateSheetPhotos((prev) => {
      const base = prev.length > 0 ? prev : resolvedPhotos;
      return applyEvenSplit(base, maxAllowedPhotos);
    });
  };

  const handleQuickAddFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length === 0) return;

    setStatusNotice(null);

    // Never silently spill extra photos onto a second sheet: this mode keeps a
    // single proofing sheet, so cap the pick at the remaining free slots.
    const remaining = Math.max(0, maxAllowedPhotos - resolvedPhotos.length);
    if (remaining <= 0) {
      setStatusNotice(
        `This ${SHEET_COMPACT_LABELS[sheetSize.id] || sheetSize.name} sheet already fits ${maxAllowedPhotos} photos. Remove one or switch to A4 to add more.`
      );
      return;
    }

    const sources: string[] = [];
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      const dataUrl = await readFileAsDataUrl(file);
      if (dataUrl) sources.push(dataUrl);
    }

    if (sources.length === 0) {
      setStatusNotice("Could not load the selected image(s). Please choose JPG or PNG files.");
      return;
    }

    const accepted = sources.slice(0, remaining);
    if (accepted.length < sources.length) {
      setStatusNotice(
        `Only ${remaining} more photo${remaining === 1 ? "" : "s"} fit on this sheet — added the first ${remaining}.`
      );
    }

    // Open the 35×45 mm Quick Crop modal for the first photo. Confirming it
    // auto-advances through the rest of the selected files.
    setQuickCropQueue(accepted);
    setQuickCropActive(accepted[0]);
  };

  /** Commit the Quick Crop modal result, auto-BG-remove + even-split the sheet. */
  const handleQuickCropAdd = (payload: {
    dataUrl: string;
    rawSourceUrl: string;
    cutoutUrl?: string;
    bgColor: string;
    bgMode: "auto" | "manual";
    hdTier?: AutoHdTier;
  }) => {
    setIsAddingPhotos(true);
    try {
      onUpdateSheetPhotos((prev) => {
        const existing =
          prev.length > 0
            ? prev
            : [
                {
                  id: activeSheetPhotoId || `photo-${Date.now()}`,
                  label: "Photo A",
                  dataUrl: processedImage,
                  copies: Math.min(8, maxAllowedPhotos),
                  bgColor: backgroundColor,
                  bgMode: (bgAutoMode ? "auto" : "manual") as "auto" | "manual",
                },
              ];

        const newItem: SheetPhotoItem = {
          id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          label: nextUniquePhotoLabel(existing),
          dataUrl: payload.dataUrl,
          rawSourceUrl: payload.rawSourceUrl,
          cutoutUrl: payload.cutoutUrl,
          bgColor: payload.bgColor,
          bgMode: payload.bgMode,
          hdTier: payload.hdTier,
          copies: 1,
        };

        return applyEvenSplit([...existing, newItem], maxAllowedPhotos);
      });
    } catch (err) {
      console.error("Failed adding sheet photo:", err);
      setStatusNotice("Could not add the photo. Please try again.");
    } finally {
      setIsAddingPhotos(false);
      setQuickCropQueue((queue) => {
        const rest = queue.slice(1);
        setQuickCropActive(rest[0] ?? null);
        return rest;
      });
    }
  };

  const handleQuickCropCancel = () => {
    setQuickCropQueue([]);
    setQuickCropActive(null);
  };

  /**
   * Re-generate a single photo with a new solid backdrop colour.
   * Always recolour the photo's existing 35×45 crop first so the user's
   * zoom/pan framing survives the colour swap; only fall back to re-rendering
   * the raw file when the current pixels have no detectable flat backdrop.
   */
  const handlePhotoBgChange = async (photoId: string, color: string) => {
    const target = resolvedPhotos.find((photo) => photo.id === photoId);
    if (!target) return;
    await recolorPhotos([target], color, { smartAuto: false });
  };

  /** Re-run Smart Dress-Aware Auto Background for a single photo on the sheet. */
  const handlePhotoAutoBg = async (photoId: string) => {
    const target = resolvedPhotos.find((photo) => photo.id === photoId);
    if (!target) return;
    await recolorPhotos([target], target.bgColor || backgroundColor || DEFAULT_BG_COLOR, {
      smartAuto: true,
    });
  };

  /**
   * Apply one backdrop colour to every photo on the sheet. Used by the quick BG
   * switcher so the whole print sheet stays visually consistent; individual
   * pills can still override a single photo afterwards.
   */
  const handleSheetBgChange = async (color: string) => {
    onChangeBgAutoMode(false);
    onChangeBackgroundColor(color);
    await recolorPhotos(resolvedPhotos, color, { smartAuto: false });
  };

  /** Run Smart Dress-Aware Auto Background independently for each photo on the sheet. */
  const handleSheetAutoBg = async () => {
    onChangeBgAutoMode(true);
    await recolorPhotos(resolvedPhotos, backgroundColor || DEFAULT_BG_COLOR, { smartAuto: true });
  };

  /** Recolour photos in place (reusable cutout first, existing crop second, raw source as fallback). */
  const recolorPhotos = async (
    photos: SheetPhotoItem[],
    color: string,
    options?: { smartAuto?: boolean }
  ) => {
    const useSmartAuto = Boolean(options?.smartAuto);
    const updates = await Promise.all(
      photos.map(async (photo) => {
        let nextUrl: string | null = null;
        let nextCutout = photo.cutoutUrl;
        let appliedColor = color;
        let nextHdTier = photo.hdTier;

        if (useSmartAuto) {
          if (photo.cutoutUrl) {
            const resolved = await resolveAutoBackgroundFromCutout(photo.cutoutUrl);
            if (resolved) {
              nextUrl = resolved.dataUrl;
              nextCutout = resolved.cutoutUrl;
              appliedColor = resolved.appliedColor || color;
            }
          }
          if (!nextUrl && photo.rawSourceUrl) {
            const rendered = await renderPhotoWithStudioBackground({
              sourceUrl: photo.rawSourceUrl,
              widthMm: photoW,
              heightMm: photoH,
              color,
              smartAuto: true,
              autoHdEnhance,
            });
            if (rendered) {
              nextUrl = rendered.dataUrl;
              if (rendered.cutoutUrl) nextCutout = rendered.cutoutUrl;
              appliedColor = rendered.appliedColor || color;
              if (rendered.hdTier) nextHdTier = rendered.hdTier;
            }
          }
          if (!nextUrl && photo.dataUrl) {
            const replaced = await replaceStudioBackgroundWithCutout(photo.dataUrl, color, 48, {
              smartAuto: true,
              autoHdEnhance,
              widthMm: photoW,
              heightMm: photoH,
            });
            if (replaced) {
              nextUrl = replaced.dataUrl;
              nextCutout = replaced.cutoutUrl;
              appliedColor = replaced.appliedColor || color;
              if (replaced.hdTier) nextHdTier = replaced.hdTier;
            }
          }
        } else {
          if (photo.cutoutUrl) {
            nextUrl = await compositeCutoutOnBackground(photo.cutoutUrl, color);
          }
          if (!nextUrl) {
            const img = await loadImageElement(photo.dataUrl);
            if (img) {
              const canvas = recolorFlatBackground(img, color);
              if (canvas) nextUrl = canvas.toDataURL("image/png");
            }
          }
          if (!nextUrl && photo.rawSourceUrl) {
            const rendered = await renderPhotoWithStudioBackground({
              sourceUrl: photo.rawSourceUrl,
              widthMm: photoW,
              heightMm: photoH,
              color,
              autoHdEnhance,
            });
            nextUrl = rendered?.dataUrl ?? null;
            if (rendered?.cutoutUrl) nextCutout = rendered.cutoutUrl;
            if (rendered?.hdTier) nextHdTier = rendered.hdTier;
          }
        }
        return { id: photo.id, nextUrl, nextCutout, appliedColor, nextHdTier };
      })
    );

    if (useSmartAuto && updates.length === 1 && resolvedPhotos.length === 1 && updates[0]?.nextUrl) {
      onChangeBackgroundColor(updates[0].appliedColor);
    }

    onUpdateSheetPhotos((prev) => {
      const base = prev.length > 0 ? prev : resolvedPhotos;
      return base.map((item) => {
        const update = updates.find((u) => u.id === item.id);
        return update?.nextUrl
          ? {
              ...item,
              dataUrl: update.nextUrl,
              cutoutUrl: update.nextCutout ?? item.cutoutUrl,
              bgColor: update.appliedColor,
              bgMode: useSmartAuto ? "auto" : "manual",
              hdTier: update.nextHdTier ?? item.hdTier,
            }
          : item;
      });
    });
  };

  useEffect(() => {
    if (exportMode === "preview") {
      drawSheetOnCanvas({ mode: "proof", pageIndex: safePageIndex });
    }
  }, [
    exportMode,
    slotUrls,
    safePageIndex,
    photoW,
    photoH,
    paperDetails.widthMm,
    paperDetails.heightMm,
    borderWidthPx,
    borderColor,
    gapMm,
    showCuttingLines,
    sheetSize.id,
    verticalAlign,
    colorMode,
    printerCalib.offsetXmm,
    printerCalib.offsetYmm,
    printerCalib.scalePct,
    slotEntries,
  ]);

  useStudioShortcuts({
    onPrint: exportMode === "preview" ? () => void handlePrint() : undefined,
    onUndo: exportMode !== "single" ? handleSheetUndo : undefined,
    onRedo: exportMode !== "single" ? handleSheetRedo : undefined,
    onPrevPage:
      exportMode === "preview" && totalSheets > 1
        ? () => setActivePageIndex((p) => Math.max(0, p - 1))
        : undefined,
    onNextPage:
      exportMode === "preview" && totalSheets > 1
        ? () => setActivePageIndex((p) => Math.min(totalSheets - 1, p + 1))
        : undefined,
  });

  const drawSheetOnCanvas = async (options: {
    mode: "proof" | "export";
    pageIndex?: number;
  }): Promise<HTMLCanvasElement | null> => {
    const { mode, pageIndex = safePageIndex } = options;
    const isHighResExport = mode === "export";
    const canvas = isHighResExport
      ? document.createElement("canvas")
      : fullPreviewCanvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const currentSeq = isHighResExport ? 0 : ++drawSeqRef.current;

    const pageStart = pageIndex * maxAllowedPhotos;
    const pageSlots = slotUrls.slice(pageStart, pageStart + maxAllowedPhotos);
    const pageLayout = computeSheetLayout(
      paperDetails.widthMm,
      paperDetails.heightMm,
      photoW,
      photoH,
      sheetSize.id,
      gapMm,
      pageSlots.length,
      verticalAlign
    );

    const uniqueUrls: string[] = Array.from(new Set<string>(pageSlots));
    const loadedMap = new Map<string, HTMLImageElement>();
    await Promise.all(
      uniqueUrls.map(
        (url) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.crossOrigin = "anonymous";
            img.onload = () => {
              loadedMap.set(url, img);
              resolve();
            };
            img.onerror = () => resolve();
            img.src = url;
          })
      )
    );

    if (!isHighResExport && currentSeq !== drawSeqRef.current) {
      return null;
    }

    const dpi = isHighResExport ? 300 : 240;
    const pxPerMm = dpi / 25.4;

    const canvasWidth = Math.round(paperDetails.widthMm * pxPerMm);
    const canvasHeight = Math.round(paperDetails.heightMm * pxPerMm);

    canvas.width = canvasWidth;
    canvas.height = canvasHeight;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    if (pageSlots.length === 0) {
      ctx.save();
      ctx.fillStyle = "#94a3b8";
      ctx.font = `600 ${Math.round(canvasWidth * 0.028)}px "Plus Jakarta Sans", Arial, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Set at least 1 copy for a photo to preview print sheet", canvasWidth / 2, canvasHeight / 2);
      ctx.restore();
      return canvas;
    }

    const photoWidthPx = pageLayout.cellWidthMm * pxPerMm;
    const photoHeightPx = pageLayout.cellHeightMm * pxPerMm;
    const gapPx = pageLayout.actualGapMm * pxPerMm;
    const borderPx =
      borderWidthPx > 0 ? Math.max(1, Math.round(borderWidthPx * (dpi / 96))) : 0;

    const gridWidth = pageLayout.cols * photoWidthPx + (pageLayout.cols - 1) * gapPx;
    const gridHeight = pageLayout.rows * photoHeightPx + (pageLayout.rows - 1) * gapPx;
    const calibShiftX = printerCalib.offsetXmm * pxPerMm;
    const calibShiftY = printerCalib.offsetYmm * pxPerMm;
    const startX = (canvasWidth - gridWidth) / 2 + calibShiftX;

    const minTopMarginMm = showCuttingLines
      ? Math.max(pageLayout.marginMm, 5.5)
      : Math.max(pageLayout.marginMm, 3.5);
    const startY =
      (verticalAlign === "top"
        ? Math.min(minTopMarginMm * pxPerMm, Math.max(0, (canvasHeight - gridHeight) / 2))
        : (canvasHeight - gridHeight) / 2) + calibShiftY;

    const toneFilter =
      colorMode === "bw"
        ? "grayscale(100%)"
        : colorMode === "bw-sharp"
        ? "grayscale(100%) contrast(116%) brightness(103%)"
        : "none";

    const calibScale = Math.max(0.95, Math.min(1.05, (printerCalib.scalePct || 100) / 100));
    ctx.save();
    if (Math.abs(calibScale - 1) > 0.0005) {
      ctx.translate(canvasWidth / 2, canvasHeight / 2);
      ctx.scale(calibScale, calibScale);
      ctx.translate(-canvasWidth / 2, -canvasHeight / 2);
    }

    let drawnCount = 0;
    for (let r = 0; r < pageLayout.rows; r++) {
      for (let c = 0; c < pageLayout.cols; c++) {
        if (drawnCount >= pageSlots.length) break;
        const slotUrl = pageSlots[drawnCount];
        const img = loadedMap.get(slotUrl);
        const x = startX + c * (photoWidthPx + gapPx);
        const y = startY + r * (photoHeightPx + gapPx);

        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, photoWidthPx, photoHeightPx);
        ctx.clip();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        if (img && img.naturalWidth > 0) {
          ctx.filter = toneFilter;
          drawImageCover(ctx, img, x, y, photoWidthPx, photoHeightPx, 0.5);
          ctx.filter = "none";
        }

        ctx.restore();

        if (borderPx > 0 && borderColor !== "none") {
          ctx.save();
          ctx.strokeStyle = "#000000";
          ctx.lineWidth = borderPx;
          ctx.strokeRect(x, y, photoWidthPx, photoHeightPx);
          ctx.restore();
        }

        drawnCount++;
      }
    }

    if (showCuttingLines) {
      ctx.save();
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = isHighResExport ? 1.5 : 1.1;
      ctx.setLineDash([6, 5]);
      const lineExt = 4 * pxPerMm;

      for (let c = 0; c < pageLayout.cols - 1; c++) {
        const gapCenterX = startX + (c + 1) * photoWidthPx + c * gapPx + gapPx / 2;
        ctx.beginPath();
        ctx.moveTo(gapCenterX, startY - lineExt);
        ctx.lineTo(gapCenterX, startY + gridHeight + lineExt);
        ctx.stroke();

        ctx.save();
        ctx.setLineDash([]);
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = isHighResExport ? 2.5 : 1.8;
        ctx.beginPath();
        ctx.moveTo(gapCenterX, startY - lineExt);
        ctx.lineTo(gapCenterX, startY);
        ctx.moveTo(gapCenterX, startY + gridHeight);
        ctx.lineTo(gapCenterX, startY + gridHeight + lineExt);
        ctx.stroke();
        ctx.restore();
      }

      for (let r = 0; r < pageLayout.rows - 1; r++) {
        const gapCenterY = startY + (r + 1) * photoHeightPx + r * gapPx + gapPx / 2;
        ctx.beginPath();
        ctx.moveTo(startX - lineExt, gapCenterY);
        ctx.lineTo(startX + gridWidth + lineExt, gapCenterY);
        ctx.stroke();

        ctx.save();
        ctx.setLineDash([]);
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = isHighResExport ? 2.5 : 1.8;
        ctx.beginPath();
        ctx.moveTo(startX - lineExt, gapCenterY);
        ctx.lineTo(startX, gapCenterY);
        ctx.moveTo(startX + gridWidth, gapCenterY);
        ctx.lineTo(startX + gridWidth + lineExt, gapCenterY);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.setLineDash([]);
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = isHighResExport ? 2.5 : 1.8;
      [startX, startX + gridWidth].forEach((bx) => {
        ctx.beginPath();
        ctx.moveTo(bx, startY - lineExt);
        ctx.lineTo(bx, startY);
        ctx.moveTo(bx, startY + gridHeight);
        ctx.lineTo(bx, startY + gridHeight + lineExt);
        ctx.stroke();
      });
      [startY, startY + gridHeight].forEach((by) => {
        ctx.beginPath();
        ctx.moveTo(startX - lineExt, by);
        ctx.lineTo(startX, by);
        ctx.moveTo(startX + gridWidth, by);
        ctx.lineTo(startX + gridWidth + lineExt, by);
        ctx.stroke();
      });
      ctx.restore();
      ctx.restore();
    }

    ctx.restore();
    return canvas;
  };

  const handleDownloadPdf = async () => {
    if (totalRequestedPhotos === 0) {
      setStatusNotice("Please set at least 1 copy before exporting.");
      return;
    }
    setIsGenerating(true);
    setStatusNotice(null);
    try {
      const pdfDoc = await PDFDocument.create();
      const ptPerMm = 72 / 25.4;
      const pageW = paperDetails.widthMm * ptPerMm;
      const pageH = paperDetails.heightMm * ptPerMm;

      for (let p = 0; p < totalSheets; p++) {
        const exportCanvas = await drawSheetOnCanvas({ mode: "export", pageIndex: p });
        if (!exportCanvas) continue;
        const jpegUrl = exportCanvas.toDataURL("image/jpeg", 0.96);
        const base64 = jpegUrl.split(",")[1];
        const imgBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const page = pdfDoc.addPage([pageW, pageH]);
        const embedded = await pdfDoc.embedJpg(imgBytes);
        page.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
      }

      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const pagesTag = totalSheets > 1 ? `_${totalSheets}sheets` : "";
      const toneSuffix = colorMode !== "color" ? "_BW" : "";
      const filename = `PassportSheet_${sheetSize.id.toUpperCase()}_${totalRequestedPhotos}photos${pagesTag}${toneSuffix}_PrintReady.pdf`;
      link.download = filename;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      void saveReprintJob({
        category: "passport-sheet",
        title: `Passport Sheet (${totalRequestedPhotos} photos)`,
        subtitle: `${paperDetails.shortName} · ${totalSheets} ${totalSheets === 1 ? "page" : "pages"}`,
        filename,
        mimeType: "application/pdf",
        blob,
      });
    } catch (err) {
      console.error("Print-ready PDF export failed:", err);
      setStatusNotice("PDF export failed. Please try PNG download.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handlePrint = async () => {
    if (totalRequestedPhotos === 0) {
      setStatusNotice("Please set at least 1 copy before printing.");
      return;
    }
    setIsGenerating(true);
    setStatusNotice(null);
    try {
      const pageUrls: string[] = [];
      for (let p = 0; p < totalSheets; p++) {
        const exportCanvas = await drawSheetOnCanvas({ mode: "export", pageIndex: p });
        if (exportCanvas) {
          pageUrls.push(exportCanvas.toDataURL("image/png"));
        }
      }
      if (pageUrls.length === 0) return;

      const safeW = Number(paperDetails.widthMm) || 148;
      const safeH = Number(paperDetails.heightMm) || 105;

      const iframe = document.createElement("iframe");
      iframe.setAttribute("aria-hidden", "true");
      iframe.style.position = "fixed";
      iframe.style.left = "-9999px";
      iframe.style.top = "-9999px";
      iframe.style.width = `${safeW}mm`;
      iframe.style.height = `${safeH}mm`;
      iframe.style.opacity = "0";
      iframe.style.pointerEvents = "none";
      iframe.style.border = "0";
      document.body.appendChild(iframe);

      const doc = iframe.contentWindow?.document;
      if (!doc || !iframe.contentWindow) {
        document.body.removeChild(iframe);
        setStatusNotice(
          "Direct print is restricted by your browser. Download the Print-Ready PDF to print at 100% scale."
        );
        setIsGenerating(false);
        return;
      }

      doc.head.replaceChildren();
      doc.body.replaceChildren();

      const titleEl = doc.createElement("title");
      titleEl.textContent = "Print Passport Photos";
      doc.head.appendChild(titleEl);

      const styleEl = doc.createElement("style");
      styleEl.textContent = `
        @page { size: ${safeW}mm ${safeH}mm; margin: 0; }
        html, body { margin: 0; padding: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .sheet-page { width: ${safeW}mm; height: ${safeH}mm; page-break-after: always; break-after: page; overflow: hidden; }
        .sheet-page:last-child { page-break-after: auto; break-after: auto; }
        .sheet-page img { display: block; width: ${safeW}mm; height: ${safeH}mm; object-fit: contain; }
      `;
      doc.head.appendChild(styleEl);

      const imgElements: HTMLImageElement[] = [];
      pageUrls.forEach((imgUrl, idx) => {
        const wrapper = doc.createElement("div");
        wrapper.className = "sheet-page";
        const imgEl = doc.createElement("img");
        imgEl.alt = `Passport photo print sheet ${idx + 1}`;
        imgEl.src = imgUrl;
        wrapper.appendChild(imgEl);
        doc.body.appendChild(wrapper);
        imgElements.push(imgEl);
      });

      const waitImages = Promise.all(
        imgElements.map((imgEl) =>
          imgEl.complete
            ? Promise.resolve()
            : new Promise<void>((res) => {
                imgEl.onload = () => res();
                imgEl.onerror = () => res();
              })
        )
      );

      await waitImages;
      let cleaned = false;
      let fallbackTimer = 0;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        window.clearTimeout(fallbackTimer);
        window.setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 500);
      };

      window.setTimeout(() => {
        try {
          iframe.contentWindow?.addEventListener("afterprint", cleanup, { once: true });
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          fallbackTimer = window.setTimeout(cleanup, 60_000);
        } catch {
          setStatusNotice("Could not launch print dialog. Use Print-Ready PDF download instead.");
          cleanup();
        }
      }, 120);
    } catch (err) {
      console.error(err);
      setStatusNotice("Could not prepare print sheet. Try Download Print-Ready PDF.");
    } finally {
      setIsGenerating(false);
    }
  };

  const primarySheetPhoto =
    resolvedPhotos.find((photo) => photo.id === activeSheetPhotoId) ||
    resolvedPhotos[0] ||
    null;
  const isPresetBgColor = PRINT_BG_COLORS.some(
    (c) => c.val.toLowerCase() === backgroundColor.toLowerCase()
  );

  const cyclePreviewZoom = (dir: -1 | 1) => {
    const steps: PreviewZoomMode[] = ["fit", 75, 100, 125];
    const idx = steps.indexOf(previewZoom);
    const nextIdx = Math.max(0, Math.min(steps.length - 1, idx + dir));
    setPreviewZoom(steps[nextIdx]);
  };

  const modeSwitcher = (
    <div className="inline-flex p-0.5 bg-slate-100 dark:bg-zinc-950 rounded-lg border border-slate-200 dark:border-zinc-800">
      <button
        type="button"
        onClick={() => setExportMode("preview")}
        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          exportMode === "preview"
            ? "bg-emerald-600 text-white shadow-xs"
            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
        }`}
      >
        <Eye className="w-3 h-3" />
        <span>Sheet Preview</span>
      </button>
      <button
        type="button"
        onClick={() => setExportMode("single")}
        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          exportMode === "single"
            ? "bg-amber-700 text-white shadow-xs"
            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
        }`}
      >
        <FileImage className="w-3 h-3" />
        <span>Single Photo &amp; KB</span>
      </button>
    </div>
  );

  if (exportMode === "single") {
    return (
      <div id="print-layout-component" className="w-full flex-1 h-full min-h-0 flex flex-col overflow-hidden">
        <SinglePhotoExport
          processedImage={processedImage}
          headerSwitcher={modeSwitcher}
          onBackToFilters={onBackToFilters}
          dopStripEnabled={dopStripEnabled}
          onRequestEnableDopStrip={onRequestEnableDopStrip}
          mobileToolsOpen={mobileSheetToolsOpen}
          onSetMobileToolsOpen={setMobileSheetToolsOpen}
        />
      </div>
    );
  }

  // =========================================================================
  // DEDICATED FULL-STAGE PRINT PREVIEW MODE (100% WYSIWYG 300-DPI PROOFING)
  // =========================================================================
  const fitScale =
    previewZoom === "fit" && sheetBox.w > 0 && sheetBox.h > 0
      ? Math.min(sheetBox.w / paperDetails.widthMm, sheetBox.h / paperDetails.heightMm)
      : 0;
  const fitCanvasStyle =
    previewZoom === "fit" && fitScale > 0
      ? {
          width: `${Math.max(120, Math.floor(paperDetails.widthMm * fitScale))}px`,
          height: `${Math.max(80, Math.floor(paperDetails.heightMm * fitScale))}px`,
        }
      : previewZoom !== "fit"
      ? {
          width: `${Math.round(paperDetails.widthMm * 3.2 * (previewZoom / 100))}px`,
          height: "auto",
        }
      : undefined;

  return (
      <div
        id="print-layout-component"
        className="w-full flex-1 h-full min-h-0 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex flex-col"
      >
        {/* Hidden multi-file picker for 1-click multi-photo mode */}
        <input
          ref={quickAddInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={handleQuickAddFiles}
        />

        {/* Top Proofing Toolbar: Mode Switcher + Quick Paper/BG/Copies/Border/CutMarks + Multi-Add + Zoom */}
        <div className="px-3.5 py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white dark:bg-zinc-900">
          <div className="flex items-center gap-2 flex-wrap">
            {modeSwitcher}

            {/* Quick Paper Selector */}
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
              {SHEET_SIZES.map((sheet) => {
                const active = sheetSize.id === sheet.id;
                return (
                  <button
                    key={sheet.id}
                    type="button"
                    onClick={() => onChangeConfig({ sheetSize: sheet })}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                        : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                    }`}
                  >
                    {SHEET_COMPACT_LABELS[sheet.id] || sheet.name}
                  </button>
                );
              })}
            </div>

            {sheetSize.id === "custom" && (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-mono tabular-nums">
                <input
                  type="number"
                  min={50}
                  max={420}
                  aria-label="Custom paper width mm"
                  value={customSheetSize.widthMm}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    onChangeConfig({
                      customSheetSize: {
                        ...customSheetSize,
                        widthMm: Number.isFinite(parsed) ? Math.max(50, Math.min(420, parsed)) : 105,
                      },
                    });
                  }}
                  className="w-11 px-1 py-0.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-center font-bold text-slate-800 dark:text-zinc-100 outline-none focus:border-amber-500"
                />
                <span className="text-slate-400">×</span>
                <input
                  type="number"
                  min={50}
                  max={594}
                  aria-label="Custom paper height mm"
                  value={customSheetSize.heightMm}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    onChangeConfig({
                      customSheetSize: {
                        ...customSheetSize,
                        heightMm: Number.isFinite(parsed) ? Math.max(50, Math.min(594, parsed)) : 148,
                      },
                    });
                  }}
                  className="w-11 px-1 py-0.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-center font-bold text-slate-800 dark:text-zinc-100 outline-none focus:border-amber-500"
                />
                <span className="text-[10px] font-sans text-slate-500 dark:text-zinc-400">mm</span>
              </div>
            )}

            {/* Background Quick Switcher (Smart Auto default + Red/White/Blue/Grey + Custom) */}
            <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
              <span className="pl-1 text-[10px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                BG
              </span>
              <button
                type="button"
                onClick={() => void handleSheetAutoBg()}
                aria-label="Smart Auto background"
                aria-pressed={bgAutoMode}
                title="Smart Auto: detects dress colour per photo and picks contrasting Studio Blue or Red"
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border transition-all cursor-pointer whitespace-nowrap ${
                  bgAutoMode
                    ? "border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 shadow-xs"
                    : "border-transparent text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800"
                }`}
              >
                <Sparkles className="w-2.5 h-2.5 shrink-0" />
                <span>
                  {bgAutoMode
                    ? (() => {
                        const autoColors = Array.from(
                          new Set(
                            resolvedPhotos
                              .filter((p) => p.bgMode === "auto" || resolvedPhotos.length === 1)
                              .map((p) => getStudioBgDisplayName(p.bgColor || backgroundColor))
                          )
                        );
                        return autoColors.length > 1
                          ? "Auto (Multi)"
                          : `Auto (${autoColors[0] || getStudioBgDisplayName(backgroundColor)})`;
                      })()
                    : "Auto"}
                </span>
                {bgAutoMode && (
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-white/80 dark:border-zinc-900 shrink-0"
                    style={{
                      backgroundColor: resolvedPhotos[0]?.bgColor || backgroundColor,
                    }}
                  />
                )}
              </button>
              {PRINT_BG_COLORS.map((color) => {
                const active =
                  !bgAutoMode && backgroundColor.toLowerCase() === color.val.toLowerCase();
                return (
                  <button
                    key={color.val}
                    type="button"
                    onClick={() => void handleSheetBgChange(color.val)}
                    title="Change backdrop for every photo on this sheet"
                    aria-label={`${color.label} background`}
                    aria-pressed={active}
                    className={`w-6 h-6 rounded-full border-2 transition-all cursor-pointer ${
                      active
                        ? "border-amber-500 ring-2 ring-amber-500/25"
                        : "border-slate-300 dark:border-zinc-700 hover:scale-105"
                    }`}
                    style={{ backgroundColor: color.val }}
                  />
                );
              })}
              <label
                title="Pick custom background colour for sheet"
                className={`relative w-6 h-6 rounded-full border-2 flex items-center justify-center overflow-hidden cursor-pointer transition-all ${
                  !bgAutoMode && !isPresetBgColor
                    ? "border-amber-500 ring-2 ring-amber-500/25"
                    : "border-slate-300 dark:border-zinc-700 hover:scale-105"
                }`}
                style={{
                  background:
                    "conic-gradient(from 0deg, #ef4444, #f59e0b, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)",
                }}
              >
                <span className="w-3.5 h-3.5 rounded-full bg-white dark:bg-zinc-900 flex items-center justify-center text-slate-700 dark:text-zinc-200 text-[10px] font-bold leading-none">
                  +
                </span>
                <input
                  type="color"
                  value={isPresetBgColor ? "#8b5cf6" : backgroundColor}
                  onChange={(e) => void handleSheetBgChange(e.target.value)}
                  aria-label="Pick a custom background colour"
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </label>
            </div>

            {/* Single-photo Copies Stepper OR Multi-photo Even Split action */}
            {resolvedPhotos.length <= 1 ? (
              <div
                className="inline-flex items-center gap-1 px-1 py-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-mono tabular-nums"
                title="Copies on this sheet"
              >
                <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wide pl-0.5">
                  Copies
                </span>
                <button
                  type="button"
                  disabled={!primarySheetPhoto || primarySheetPhoto.copies <= 1}
                  onClick={() =>
                    primarySheetPhoto &&
                    setPhotoCopies(primarySheetPhoto.id, primarySheetPhoto.copies - 1)
                  }
                  className="w-5 h-5 rounded flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                  aria-label="Decrease copies"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="w-5 text-center font-bold text-slate-800 dark:text-zinc-100">
                  {primarySheetPhoto?.copies ?? 8}
                </span>
                <button
                  type="button"
                  disabled={!primarySheetPhoto}
                  onClick={() =>
                    primarySheetPhoto &&
                    setPhotoCopies(primarySheetPhoto.id, primarySheetPhoto.copies + 1)
                  }
                  className="w-5 h-5 rounded flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                  aria-label="Increase copies"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleEqualSplit}
                title={`Distribute ${maxAllowedPhotos} slots evenly across all ${resolvedPhotos.length} photos`}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-950 hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer transition-colors whitespace-nowrap"
              >
                Even Split ({maxAllowedPhotos})
              </button>
            )}

            {/* Photo Border Width Selector (None / 1px / 2px Black) */}
            <div
              className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[10.5px] font-semibold"
              role="group"
              aria-label="Photo outline border"
            >
              <span className="px-1 text-[10px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                Border
              </span>
              {(
                [
                  { width: 0, label: "Off" },
                  { width: 1, label: "1px" },
                  { width: 2, label: "2px" },
                ] as const
              ).map((opt) => {
                const active =
                  opt.width === 0
                    ? borderWidthPx <= 0 || borderColor === "none"
                    : borderWidthPx === opt.width && borderColor !== "none";
                return (
                  <button
                    key={opt.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onChangeConfig({
                        borderColor: opt.width === 0 ? "none" : "#000000",
                        borderWidthPx: opt.width,
                      })
                    }
                    className={`px-1.5 py-0.5 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? opt.width === 0
                          ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                          : "bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 shadow-xs"
                        : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Cut Marks Quick Toggle */}
            <button
              type="button"
              onClick={() => onChangeConfig({ showCuttingLines: !showCuttingLines })}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                showCuttingLines
                  ? "border-amber-500/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
                  : "border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-800"
              }`}
            >
              <Scissors className="w-3 h-3" />
              <span>Cut Marks {showCuttingLines ? "ON" : "OFF"}</span>
            </button>

            {/* 1-Click Multi Photo */}
            <button
              type="button"
              onClick={() => quickAddInputRef.current?.click()}
              className="px-2.5 py-1 rounded-lg border border-amber-500/60 bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <ImagePlus className="w-3 h-3" />
              <span>+ Add Photo (Multi)</span>
            </button>
          </div>

          {/* Right: Multi-Sheet Switcher + Zoom Controls */}
          <div className="flex items-center gap-2">
            {totalSheets > 1 && (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                <button
                  type="button"
                  disabled={safePageIndex <= 0}
                  onClick={() => setActivePageIndex((p) => Math.max(0, p - 1))}
                  className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                  aria-label="Previous sheet"
                  data-tip="Previous Sheet"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-1 font-semibold text-slate-700 dark:text-zinc-200">
                  Sheet {safePageIndex + 1}/{totalSheets}
                </span>
                <button
                  type="button"
                  disabled={safePageIndex >= totalSheets - 1}
                  onClick={() => setActivePageIndex((p) => Math.min(totalSheets - 1, p + 1))}
                  className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                  aria-label="Next sheet"
                  data-tip="Next Sheet"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
              <button
                type="button"
                onClick={() => cyclePreviewZoom(-1)}
                disabled={previewZoom === "fit"}
                className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                data-tip="Zoom Out"
                aria-label="Zoom out preview"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewZoom("fit")}
                className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                  previewZoom === "fit"
                    ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                    : "text-slate-500 dark:text-zinc-400"
                }`}
                data-tip="Fit Sheet in View"
              >
                {previewZoom === "fit" ? "Fit" : `${previewZoom}%`}
              </button>
              <button
                type="button"
                onClick={() => cyclePreviewZoom(1)}
                disabled={previewZoom === 125}
                className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                data-tip="Zoom In"
                data-tip-align="right"
                aria-label="Zoom in preview"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <PrinterCalibrationControl compact align="right" />
          </div>
        </div>

        {/* Photo Pill Bar (visible when 2+ photos are on the sheet) */}
        {resolvedPhotos.length >= 2 && (
          <div className="px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/50 shrink-0 flex items-center gap-2">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar flex-1 min-w-0">
              {resolvedPhotos.map((photo) => (
              <div
                key={photo.id}
                className="flex items-center gap-1.5 shrink-0 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-1.5 py-1"
              >
                <img
                  src={photo.dataUrl}
                  alt={photo.label}
                  className="w-8 h-10 object-cover rounded-md ring-1 ring-slate-200 dark:ring-zinc-700"
                />
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-bold text-slate-700 dark:text-zinc-200 whitespace-nowrap">
                      {photo.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => onEditSheetPhoto(photo.id)}
                      aria-label={`Edit ${photo.label}`}
                      title={`Edit ${photo.label} in Crop & Ready studio`}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-slate-700 dark:text-zinc-200 hover:text-amber-800 dark:hover:text-amber-300 text-[9px] font-bold cursor-pointer transition-colors"
                    >
                      <Pencil className="w-2.5 h-2.5" />
                      <span>Edit</span>
                    </button>
                  </div>
                  <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-zinc-700">
                    <button
                      type="button"
                      onClick={() => setPhotoCopies(photo.id, photo.copies - 1)}
                      className="w-4 h-4 flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                      aria-label={`Decrease ${photo.label} copies`}
                    >
                      <Minus className="w-2.5 h-2.5" />
                    </button>
                    <span className="w-4 text-center text-[10px] font-bold font-mono tabular-nums text-slate-800 dark:text-zinc-100">
                      {photo.copies}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPhotoCopies(photo.id, photo.copies + 1)}
                      className="w-4 h-4 flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                      aria-label={`Increase ${photo.label} copies`}
                    >
                      <Plus className="w-2.5 h-2.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => void handlePhotoAutoBg(photo.id)}
                      aria-label={`${photo.label} Smart Auto background`}
                      aria-pressed={photo.bgMode === "auto"}
                      title={`Smart Auto background for ${photo.label}`}
                      className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[8.5px] font-bold border transition-all cursor-pointer ${
                        photo.bgMode === "auto"
                          ? "border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200"
                          : "border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                      }`}
                    >
                      <Sparkles className="w-2 h-2" />
                      <span>
                        {photo.bgMode === "auto"
                          ? getStudioBgDisplayName(photo.bgColor || backgroundColor)
                          : "Auto"}
                      </span>
                    </button>
                    {PRINT_BG_COLORS.map((color) => {
                      const active =
                        photo.bgMode !== "auto" &&
                        (photo.bgColor || backgroundColor).toLowerCase() ===
                          color.val.toLowerCase();
                      return (
                        <button
                          key={color.val}
                          type="button"
                          onClick={() => void handlePhotoBgChange(photo.id, color.val)}
                          aria-label={`${photo.label} ${color.label} background`}
                          aria-pressed={active}
                          className={`w-2.5 h-2.5 rounded-full border transition-transform cursor-pointer ${
                            active
                              ? "border-amber-500 ring-1 ring-amber-500/40 scale-110"
                              : "border-slate-300 dark:border-zinc-600 hover:scale-110"
                          }`}
                          style={{ backgroundColor: color.val }}
                        />
                      );
                    })}
                    <label
                      title={`Custom background for ${photo.label}`}
                      className="relative w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 hover:scale-110 cursor-pointer overflow-hidden"
                      style={{
                        background:
                          "conic-gradient(from 0deg, #ef4444, #f59e0b, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)",
                      }}
                    >
                      <input
                        type="color"
                        value={photo.bgColor || backgroundColor}
                        onChange={(e) => void handlePhotoBgChange(photo.id, e.target.value)}
                        aria-label={`${photo.label} custom background`}
                        className="absolute inset-0 opacity-0 cursor-pointer"
                      />
                    </label>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveSheetPhoto(photo.id)}
                  className="w-5 h-5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center cursor-pointer"
                  aria-label={`Remove ${photo.label}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
            </div>
            <button
              type="button"
              onClick={() => quickAddInputRef.current?.click()}
              disabled={isAddingPhotos}
              className="shrink-0 h-10 px-2.5 rounded-xl border border-dashed border-amber-400 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer hover:bg-amber-100/70 dark:hover:bg-amber-950/40 disabled:opacity-50"
            >
              {isAddingPhotos ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImagePlus className="w-3.5 h-3.5" />
              )}
              <span>+ Add</span>
            </button>
          </div>
        )}

        {/* Print Proofing Paper Viewport */}
        <div className="flex-1 min-h-0 flex flex-col bg-slate-200/80 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px]">
          {/* Dedicated Paper Spec Header (never overlapped by the sheet canvas) */}
          <div className="shrink-0 px-4 pt-2.5 pb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-zinc-400">
            <div className="flex items-center gap-2 font-sans font-semibold text-slate-700 dark:text-zinc-200">
              <span>{paperDetails.name}</span>
              <span className="font-mono text-slate-500 dark:text-zinc-400 font-normal">
                ({paperDetails.widthMm} × {paperDetails.heightMm} mm)
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span>
                Photo: {photoW}×{photoH} mm
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Grid {layout.cols}×{layout.rows}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                {totalRequestedPhotos} Photos
                {resolvedPhotos.length > 1 ? ` (${resolvedPhotos.length} sets)` : ""} · 300 DPI
              </span>
              {resolvedPhotos.some((p) => p.hdTier === "low") && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    data-testid="hd-enhanced-badge"
                    title="Low-resolution / tight crop automatically upscaled & HD sharpened to 600×771+ px"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-300/60 dark:border-emerald-800/60 font-sans text-[10px] font-bold"
                  >
                    <Sparkles className="w-2.5 h-2.5 shrink-0" />
                    <span>HD Enhanced • 300+ DPI</span>
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Crisp Physical White Sheet Canvas */}
          <div
            ref={sheetViewportRef}
            className={`flex-1 min-h-0 w-full overflow-auto p-3 sm:p-4 flex justify-center ${
              previewZoom === "fit" ? "items-center" : "items-start"
            }`}
          >
            <div className="bg-white rounded-sm shadow-[0_24px_64px_-16px_rgba(15,23,42,0.38)] dark:shadow-[0_28px_72px_-16px_rgba(0,0,0,0.95)] ring-1 ring-slate-900/15 dark:ring-white/15 overflow-hidden shrink-0">
              <canvas
                ref={fullPreviewCanvasRef}
                style={fitCanvasStyle}
                className={
                  previewZoom === "fit"
                    ? "block bg-white max-h-full max-w-full w-auto h-auto object-contain"
                    : "block bg-white max-w-none"
                }
              />
            </div>
          </div>
        </div>

        {/* Pinned Print Preview Footer: Scale Tip + Direct Print / PDF / PNG */}
        <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 shrink-0 space-y-2">
          {statusNotice && (
            <div className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 font-medium">
              {statusNotice}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400 min-w-0">
              <button
                type="button"
                onClick={() => onBackToCrop?.()}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Crop</span>
              </button>
              <span className="truncate hidden md:inline">
                Tip: Printer dialog me Scale <strong className="text-slate-700 dark:text-zinc-200">100% (Actual Size)</strong> aur Margins <strong className="text-slate-700 dark:text-zinc-200">None</strong> rakhen for exact {photoW}×{photoH} mm print.
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handleDownloadPdf}
                className="py-2 px-3.5 bg-amber-600 hover:bg-amber-500 text-white font-semibold rounded-xl text-xs shadow-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isGenerating
                    ? "Preparing..."
                    : totalSheets > 1
                    ? `Download ${totalSheets}-Page PDF`
                    : "Download PDF"}
                </span>
              </button>

              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handlePrint}
                className="py-2 px-4 bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>{totalSheets > 1 ? `Print ${totalSheets} Sheets` : "Print Now"}</span>
              </button>
            </div>
          </div>
        </div>

        {quickCropActive && (
          <QuickCropModal
            sourceUrl={quickCropActive}
            photoWmm={photoW}
            photoHmm={photoH}
            bgColor={backgroundColor || DEFAULT_BG_COLOR}
            bgAutoMode={bgAutoMode}
            autoHdEnhance={autoHdEnhance}
            borderWidthPx={borderWidthPx}
            onCancel={handleQuickCropCancel}
            onAdd={handleQuickCropAdd}
          />
        )}
      </div>
    );
};

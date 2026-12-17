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
import { buildSheetPdfBlob } from "../utils/printSheetPdf";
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
  ChevronDown,
  ZoomIn,
  ZoomOut,
  Loader2,
  Sparkles,
  Pencil,
  SlidersHorizontal,
  Zap,
  CheckCircle2,
} from "lucide-react";
import {
  PrintStudioModal,
  type PrintBrowserFallbackOptions,
  type PrintStudioLayoutChangePayload,
  type PrintStudioSubmitPayload,
} from "./PrintStudioModal";
import {
  PAPER_TYPE_QUICK_PILLS,
  PRINT_QUALITY_PILLS,
  detectLocalPrintBridge,
  executeNativePrintJob,
  isMobileBrowserDevice,
  loadShopPrintPreset,
  matchDriverMediaType,
  matchDriverPaperSource,
  normalizePrintPaperSizeId,
  pickInitialPrinter,
  printSheetsViaBrowserFallback,
  saveShopPrintPreset,
  type LocalPrintBridgeDiscovery,
  type PrintColorMode,
  type ShopPrintPreset,
} from "../utils/localPrintBridge";
import {
  AddPhotoQuickCropModal,
  type QuickCropAddPayload,
} from "./AddPhotoQuickCropModal";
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
import { getStudioBgDisplayName } from "../utils/dressColor";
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
type PreviewZoomMode = "fit" | 75 | 100 | 125 | 150 | 200;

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
  const [showSheetSettings, setShowSheetSettings] = useState<boolean>(false);
  const sheetSettingsRef = useRef<HTMLDivElement | null>(null);
  const [internalMobileSheetToolsOpen, setInternalMobileSheetToolsOpen] = useState<boolean>(false);
  const mobileSheetToolsOpen =
    controlledMobileToolsOpen !== undefined ? controlledMobileToolsOpen : internalMobileSheetToolsOpen;
  const setMobileSheetToolsOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(mobileSheetToolsOpen) : next;
    if (onSetMobileToolsOpen) onSetMobileToolsOpen(resolved);
    else setInternalMobileSheetToolsOpen(resolved);
  };

  useEffect(() => {
    if (!showSheetSettings) return;
    const onPointerDown = (event: MouseEvent) => {
      if (sheetSettingsRef.current && !sheetSettingsRef.current.contains(event.target as Node)) {
        setShowSheetSettings(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowSheetSettings(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showSheetSettings]);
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
  const [printBridge, setPrintBridge] = useState<LocalPrintBridgeDiscovery | null>(null);
  const [savedShopPreset, setSavedShopPreset] = useState<ShopPrintPreset | null>(() =>
    loadShopPrintPreset()
  );
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [modalSheetPages, setModalSheetPages] = useState<
    Array<{ dataUrl: string; widthMm: number; heightMm: number }>
  >([]);
  const [isRegeneratingModalPages, setIsRegeneratingModalPages] = useState(false);
  const [printerBorderless, setPrinterBorderless] = useState<boolean>(
    () => loadShopPrintPreset()?.borderless ?? true
  );
  const modalRegenSeqRef = useRef<number>(0);
  const isFirstModalRenderRef = useRef<boolean>(false);
  const [isSendingNativePrint, setIsSendingNativePrint] = useState(false);
  const [nativePrintError, setNativePrintError] = useState<string | null>(null);
  const [printToast, setPrintToast] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void detectLocalPrintBridge().then((info) => {
      if (active) setPrintBridge(info);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!printToast) return;
    const timer = window.setTimeout(() => setPrintToast(null), 5500);
    return () => window.clearTimeout(timer);
  }, [printToast]);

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
        ? Math.min(
            Math.max(50, customSheetSize.widthMm || 210),
            Math.max(50, customSheetSize.heightMm || 297)
          )
        : 148;
    const nextH =
      sheetSize.id === "a4"
        ? 297
        : sheetSize.id === "4x6"
        ? 101.6
        : sheetSize.id === "custom"
        ? Math.max(
            Math.max(50, customSheetSize.widthMm || 210),
            Math.max(50, customSheetSize.heightMm || 297)
          )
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

  /**
   * Commit the Quick Crop modal result: insert the freshly rendered photo, then
   * respect the copies picker (Auto split / 2 / 4 / 6 / Max) without ever
   * spilling past the sheet capacity.
   */
  const handleQuickCropAdd = (payload: QuickCropAddPayload) => {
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

        if (payload.copiesChoice === "auto") {
          return applyEvenSplit([...existing, newItem], maxAllowedPhotos);
        }

        // Keep at least one copy of every photo already on the sheet, then give
        // the new photo the requested share and split the rest evenly.
        const maxForNew = Math.max(1, maxAllowedPhotos - existing.length);
        const requested =
          payload.copiesChoice === "max"
            ? maxForNew
            : Math.min(maxForNew, Math.max(1, payload.copiesChoice));
        const remaining = Math.max(existing.length, maxAllowedPhotos - requested);
        const balancedExisting = applyEvenSplit(existing, remaining);
        return [...balancedExisting, { ...newItem, copies: requested }];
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
    colorModeOverride?: SheetColorMode;
  }): Promise<HTMLCanvasElement | null> => {
    const { mode, pageIndex = safePageIndex, colorModeOverride } = options;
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

    const dpi = isHighResExport ? 300 : 260;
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

    const effectiveColorMode = colorModeOverride ?? colorMode;
    const toneFilter =
      effectiveColorMode === "bw"
        ? "grayscale(100%)"
        : effectiveColorMode === "bw-sharp"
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
      ctx.lineWidth = isHighResExport ? 2.2 : 2.0;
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
        ctx.lineWidth = isHighResExport ? 3.0 : 2.2;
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
        ctx.lineWidth = isHighResExport ? 3.0 : 2.2;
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
      ctx.lineWidth = isHighResExport ? 3.0 : 2.2;
      [startX, startX + gridWidth].forEach((bx) => {
        ctx.beginPath();
        ctx.moveTo(bx, Math.max(0, startY - lineExt));
        ctx.lineTo(bx, startY);
        ctx.moveTo(bx, startY + gridHeight);
        ctx.lineTo(bx, Math.min(canvas.height, startY + gridHeight + lineExt));
        ctx.stroke();
      });
      [startY, startY + gridHeight].forEach((by) => {
        ctx.beginPath();
        ctx.moveTo(Math.max(0, startX - lineExt), by);
        ctx.lineTo(startX, by);
        ctx.moveTo(startX + gridWidth, by);
        ctx.lineTo(Math.min(canvas.width, startX + gridWidth + lineExt), by);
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

  const renderExportSheetPages = async (
    colorModeOverride?: SheetColorMode
  ): Promise<Array<{ dataUrl: string; widthMm: number; heightMm: number }>> => {
    const safeW = Number(paperDetails.widthMm) || 148;
    const safeH = Number(paperDetails.heightMm) || 105;
    const pages: Array<{ dataUrl: string; widthMm: number; heightMm: number }> = [];
    for (let p = 0; p < totalSheets; p++) {
      const exportCanvas = await drawSheetOnCanvas({
        mode: "export",
        pageIndex: p,
        colorModeOverride,
      });
      if (exportCanvas) {
        pages.push({
          dataUrl: exportCanvas.toDataURL("image/png"),
          widthMm: safeW,
          heightMm: safeH,
        });
      }
    }
    return pages;
  };

  const filePrintJobIntoReprintQueue = (
    pages: Array<{ dataUrl: string; widthMm: number; heightMm: number }>,
    isBw: boolean
  ) => {
    if (pages.length === 0) return;
    const savedPageCount = pages.length;
    const pagesTag = savedPageCount > 1 ? `_${savedPageCount}sheets` : "";
    const toneSuffix = isBw ? "_BW" : "";
    const printFilename = `PassportSheet_${sheetSize.id.toUpperCase()}_${totalRequestedPhotos}photos${pagesTag}${toneSuffix}_PrintReady.pdf`;
    void buildSheetPdfBlob(pages)
      .then((blob) =>
        saveReprintJob({
          category: "passport-sheet",
          title: `Passport Sheet (${totalRequestedPhotos} photos)`,
          subtitle: `${paperDetails.shortName} · ${savedPageCount} ${
            savedPageCount === 1 ? "page" : "pages"
          }`,
          filename: printFilename,
          mimeType: "application/pdf",
          blob,
        })
      )
      .catch(() => {
        // Reprint filing is non-fatal; printing still proceeds.
      });
  };

  const handleRefreshPrinters = async () => {
    const next = await detectLocalPrintBridge(true);
    setPrintBridge(next);
  };

  const handlePrint = async () => {
    if (totalRequestedPhotos === 0) {
      setStatusNotice("Please set at least 1 copy before printing.");
      return;
    }
    setIsGenerating(true);
    setStatusNotice(null);
    setNativePrintError(null);
    try {
      const [bridge, pages] = await Promise.all([
        printBridge ? Promise.resolve(printBridge) : detectLocalPrintBridge(),
        renderExportSheetPages(),
      ]);
      if (!printBridge) setPrintBridge(bridge);
      if (pages.length === 0) return;

      isFirstModalRenderRef.current = true;
      setModalSheetPages(pages);
      setPrintModalOpen(true);
    } catch (err) {
      console.error(err);
      setStatusNotice("Could not prepare print sheet. Try Download Print-Ready PDF.");
    } finally {
      setIsGenerating(false);
    }
  };

  useEffect(() => {
    if (!printModalOpen) return;
    if (isFirstModalRenderRef.current) {
      isFirstModalRenderRef.current = false;
      return;
    }
    const seq = ++modalRegenSeqRef.current;
    setIsRegeneratingModalPages(true);
    void renderExportSheetPages()
      .then((pages) => {
        if (seq === modalRegenSeqRef.current && pages.length > 0) {
          setModalSheetPages(pages);
        }
      })
      .finally(() => {
        if (seq === modalRegenSeqRef.current) {
          setIsRegeneratingModalPages(false);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    printModalOpen,
    sheetSize.id,
    customSheetSize.widthMm,
    customSheetSize.heightMm,
    orientation,
    verticalAlign,
    borderWidthPx,
    borderColor,
    showCuttingLines,
    colorMode,
    totalRequestedPhotos,
    gapMm,
    photoW,
    photoH,
    printerCalib.offsetXmm,
    printerCalib.offsetYmm,
    printerCalib.scalePct,
  ]);

  const handleModalLayoutChange = useCallback(
    (updates: PrintStudioLayoutChangePayload) => {
      if (updates.paperSizeId && updates.paperSizeId !== sheetSize.id) {
        const target = SHEET_SIZES.find((s) => s.id === updates.paperSizeId);
        if (target) {
          if (updates.orientation) {
            skipNextAutoSheetDefaultsRef.current = true;
          }
          onChangeConfig({ sheetSize: target });
        }
      }
      if (updates.orientation) {
        setOrientation(updates.orientation);
      }
      if (updates.cutMarks !== undefined) {
        onChangeConfig({ showCuttingLines: updates.cutMarks });
      }
      if (updates.borderless !== undefined) {
        setPrinterBorderless(updates.borderless);
      }
      if (updates.colorMode !== undefined) {
        setColorMode(
          updates.colorMode === "grayscale"
            ? colorMode === "bw-sharp"
              ? "bw-sharp"
              : "bw"
            : "color"
        );
      }
    },
    [sheetSize.id, colorMode, onChangeConfig]
  );

  const handleConfirmStudioPrint = async (payload: PrintStudioSubmitPayload) => {
    const bridge = printBridge ?? (await detectLocalPrintBridge());
    if (!bridge.available) {
      setNativePrintError("Local Windows Print Bridge became unreachable.");
      return;
    }
    setIsSendingNativePrint(true);
    setNativePrintError(null);
    setStatusNotice(null);
    try {
      const desiredSheetMode: SheetColorMode =
        payload.colorMode === "grayscale"
          ? colorMode === "bw-sharp"
            ? "bw-sharp"
            : "bw"
          : "color";
      const allPages =
        desiredSheetMode !== colorMode || modalSheetPages.length === 0
          ? await renderExportSheetPages(desiredSheetMode)
          : modalSheetPages;
      if (allPages.length === 0) {
        throw new Error("Could not render print sheet pages.");
      }

      const pagesToSend =
        payload.selectedPageIndices && payload.selectedPageIndices.length > 0
          ? payload.selectedPageIndices.map((idx) => allPages[idx] || allPages[0]).filter(Boolean)
          : allPages;

      const safeW = Number(payload.paperWidthMm || paperDetails.widthMm) || 148;
      const safeH = Number(payload.paperHeightMm || paperDetails.heightMm) || 105;

      const result = await executeNativePrintJob(bridge.baseUrl, {
        printerName: payload.printerName,
        paperSize: payload.paperSizeId === "custom" ? sheetSize.id : payload.paperSizeId,
        widthMm: safeW,
        heightMm: safeH,
        orientation: payload.orientation,
        paperType: payload.driverMediaType,
        paperSource: payload.paperSource,
        printQuality: payload.printQuality,
        colorMode: payload.colorMode,
        duplex: payload.duplex,
        borderless: payload.borderless,
        collate: payload.collate,
        scaleMode: payload.scaleMode,
        mirrorHorizontal: payload.mirrorHorizontal,
        copies: payload.copies,
        scale: payload.scaleMode === "shrink" ? 96 : 100,
        pages: pagesToSend,
      });

      if (payload.rememberDefault) {
        const saved = saveShopPrintPreset({
          printerName: payload.printerName,
          printerProfileId: payload.printerProfileId,
          paperTypePreset: payload.paperTypePreset,
          driverMediaType: payload.driverMediaType,
          paperSource: payload.paperSource,
          printQuality: payload.printQuality,
          colorMode: payload.colorMode,
          paperSizeId: payload.paperSizeId,
          orientation: payload.orientation,
          borderless: payload.borderless,
          cutMarks: payload.cutMarks,
          mirrorHorizontal: payload.mirrorHorizontal,
          scaleMode: payload.scaleMode,
        });
        setSavedShopPreset(saved);
      }

      filePrintJobIntoReprintQueue(pagesToSend, desiredSheetMode !== "color");
      const qualityShort =
        PRINT_QUALITY_PILLS.find((q) => q.id === payload.printQuality)?.shortLabel || "Best";
      const paperShort = paperDetails.shortName.replace(/\s*Photo$/i, "");
      const mediaShort =
        PAPER_TYPE_QUICK_PILLS.find((p) => p.id === payload.paperTypePreset)?.shortLabel ||
        payload.paperTypeDisplay;
      setPrintModalOpen(false);
      setPrintToast(
        `Sent to ${result.printerName} (${paperShort} • ${mediaShort} • ${qualityShort}${
          result.copies > 1 ? ` • ${result.copies} copies` : ""
        })`
      );
    } catch (err) {
      setNativePrintError(
        err instanceof Error ? err.message : "Failed to send job to Windows printer."
      );
    } finally {
      setIsSendingNativePrint(false);
    }
  };

  const handleQuickPrint = async () => {
    if (totalRequestedPhotos === 0) {
      setStatusNotice("Please set at least 1 copy before printing.");
      return;
    }
    const bridge = printBridge ?? (await detectLocalPrintBridge());
    if (!bridge.available || bridge.printers.length === 0) {
      await handlePrint();
      return;
    }

    const preset = savedShopPreset;
    const targetPrinter = pickInitialPrinter(bridge.printers, bridge.defaultPrinter, preset);
    if (!targetPrinter) {
      await handlePrint();
      return;
    }

    setIsGenerating(true);
    setStatusNotice(null);
    setNativePrintError(null);
    try {
      const effectiveColorMode: "color" | "grayscale" =
        colorMode === "color" ? preset?.colorMode || "color" : "grayscale";
      const desiredSheetMode: SheetColorMode =
        effectiveColorMode === "grayscale"
          ? colorMode === "bw-sharp"
            ? "bw-sharp"
            : "bw"
          : "color";
      const pages = await renderExportSheetPages(desiredSheetMode);
      if (pages.length === 0) return;

      const paperPreset = preset?.paperTypePreset || "glossy";
      const driverMedia = matchDriverMediaType(
        paperPreset,
        targetPrinter.mediaTypes,
        preset?.driverMediaType
      );
      const driverSource = matchDriverPaperSource(
        targetPrinter.paperSources,
        preset?.paperSource
      );
      const quality = preset?.printQuality || "best";
      const safeW = Number(paperDetails.widthMm) || 148;
      const safeH = Number(paperDetails.heightMm) || 105;

      try {
        const result = await executeNativePrintJob(bridge.baseUrl, {
          printerName: targetPrinter.name,
          paperSize: sheetSize.id,
          widthMm: safeW,
          heightMm: safeH,
          orientation,
          paperType: driverMedia,
          paperSource: driverSource,
          printQuality: quality,
          colorMode: effectiveColorMode,
          borderless: preset?.borderless ?? true,
          scaleMode: preset?.scaleMode ?? "exact100",
          mirrorHorizontal: preset?.mirrorHorizontal ?? false,
          copies: 1,
          scale: preset?.scaleMode === "shrink" ? 96 : 100,
          pages,
        });

        filePrintJobIntoReprintQueue(pages, desiredSheetMode !== "color");
        const qualityShort =
          PRINT_QUALITY_PILLS.find((q) => q.id === quality)?.shortLabel || "Best";
        const paperShort = paperDetails.shortName.replace(/\s*Photo$/i, "");
        const mediaShort =
          PAPER_TYPE_QUICK_PILLS.find((p) => p.id === paperPreset)?.shortLabel || driverMedia;
        setPrintToast(`Sent to ${result.printerName} (${paperShort} • ${mediaShort} • ${qualityShort})`);
      } catch (err) {
        // Open Print Studio modal with the rendered pages and error so user can recover in 1 click
        isFirstModalRenderRef.current = true;
        setModalSheetPages(pages);
        setNativePrintError(
          err instanceof Error ? err.message : "Quick Print failed. Please check printer."
        );
        setPrintModalOpen(true);
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleModalBrowserPrintFallback = async (
    chosenColorMode: PrintColorMode,
    options?: PrintBrowserFallbackOptions
  ) => {
    setPrintModalOpen(false);
    const desiredSheetMode: SheetColorMode =
      chosenColorMode === "grayscale"
        ? colorMode === "bw-sharp"
          ? "bw-sharp"
          : "bw"
        : "color";
    const allPages =
      desiredSheetMode !== colorMode || modalSheetPages.length === 0
        ? await renderExportSheetPages(desiredSheetMode)
        : modalSheetPages;
    if (allPages.length === 0) return;
    const pages =
      options?.selectedPageIndices && options.selectedPageIndices.length > 0
        ? options.selectedPageIndices.map((idx) => allPages[idx] || allPages[0]).filter(Boolean)
        : allPages;
    if (options?.rememberDefault) {
      const saved = saveShopPrintPreset({
        printerName: options.printerName || "Shop Default",
        printerProfileId: options.printerProfileId,
        paperTypePreset: options.paperTypePreset,
        driverMediaType: options.driverMediaType,
        paperSource: savedShopPreset?.paperSource,
        printQuality: options.printQuality,
        colorMode: chosenColorMode,
        paperSizeId: options.paperSizeId,
        orientation: options.orientation,
        borderless: options.borderless,
        cutMarks: options.cutMarks,
        mirrorHorizontal: options.mirrorHorizontal,
        scaleMode: options.scaleMode,
      });
      setSavedShopPreset(saved);
    }

    filePrintJobIntoReprintQueue(pages, desiredSheetMode !== "color");
    await printSheetsViaBrowserFallback({
      pages,
      title: "Print Passport Photos",
      colorMode: chosenColorMode,
      scaleMode: options?.scaleMode,
      copies: options?.copies ?? 1,
      collate: options?.collate ?? true,
      paperTypePreset: options?.paperTypePreset ?? "glossy",
      printerProfileId: options?.printerProfileId,
      borderless: options?.borderless ?? printerBorderless,
      mirrorHorizontal: options?.mirrorHorizontal ?? false,
      // Calibration offset & scale are already baked into rendered sheet PNGs.
      offsetXmm: 0,
      offsetYmm: 0,
      scalePct: 100,
      onError: setStatusNotice,
    });
  };

  const primarySheetPhoto =
    resolvedPhotos.find((photo) => photo.id === activeSheetPhotoId) ||
    resolvedPhotos[0] ||
    null;
  const isPresetBgColor = PRINT_BG_COLORS.some(
    (c) => c.val.toLowerCase() === backgroundColor.toLowerCase()
  );

  const cyclePreviewZoom = (dir: -1 | 1) => {
    const steps: PreviewZoomMode[] = ["fit", 75, 100, 125, 150, 200];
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
            ? "bg-emerald-700 text-white shadow-xs"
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

        {/* Top Proofing Toolbar: Clean single-row bar with Sheet Settings popover */}
        <div className="px-2.5 sm:px-3.5 py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white dark:bg-zinc-900">
          <div className="flex w-full md:w-auto items-center justify-between md:justify-start gap-1.5 sm:gap-2 flex-wrap">
            {modeSwitcher}

            {/* Mobile Sheet Options toggle (synced with bottom Tools button) */}
            <button
              type="button"
              onClick={() => setMobileSheetToolsOpen(!mobileSheetToolsOpen)}
              aria-expanded={mobileSheetToolsOpen}
              className={`md:hidden inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                mobileSheetToolsOpen
                  ? "border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  : "border-slate-200 bg-slate-50 text-slate-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{mobileSheetToolsOpen ? "Hide Options" : "Options"}</span>
            </button>

            {/* Quick Paper Selector */}
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
              {SHEET_SIZES.map((sheet) => {
                const active = sheetSize.id === sheet.id;
                return (
                  <button
                    key={sheet.id}
                    type="button"
                    onClick={() => onChangeConfig({ sheetSize: sheet })}
                    className={`min-h-[30px] sm:min-h-0 px-2.5 sm:px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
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
                  className="w-11 px-1 py-0.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-center font-bold text-slate-800 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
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
                  className="w-11 px-1 py-0.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-center font-bold text-slate-800 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
                />
                <span className="text-[11px] font-sans text-slate-500 dark:text-zinc-400">mm</span>
              </div>
            )}

            {/* Primary Counter Controls: Copies / Even Split + Add Photo */}
            <div className={`${mobileSheetToolsOpen ? "flex" : "hidden md:flex"} items-center gap-1.5 sm:gap-2 flex-wrap w-full md:w-auto`}>
              {resolvedPhotos.length <= 1 ? (
                <div
                  className="inline-flex items-center gap-1 px-1 py-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-mono tabular-nums"
                  title="Copies on this sheet"
                >
                  <span className="text-[11px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wide pl-0.5">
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

              {/* 1-Click Multi Photo */}
              <button
                type="button"
                onClick={() => quickAddInputRef.current?.click()}
                className="px-2.5 py-1 rounded-lg border border-amber-500/60 bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
              >
                <ImagePlus className="w-3 h-3" />
                <span>+ Add Photo</span>
              </button>
            </div>
          </div>

          {/* Right: Sheet Settings Popover + Multi-Sheet Pager + Zoom Controls */}
          <div className={`${mobileSheetToolsOpen ? "flex" : "hidden md:flex"} items-center gap-1.5 sm:gap-2 flex-wrap`}>
            {/* Consolidated Sheet Settings Popover (BG Swatches, Border, Cut Marks, Printer Calibration) */}
            <div ref={sheetSettingsRef} className="relative">
              <button
                type="button"
                onClick={() => setShowSheetSettings((v) => !v)}
                aria-expanded={showSheetSettings}
                aria-haspopup="dialog"
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  showSheetSettings
                    ? "border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-amber-400 hover:bg-white dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                }`}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-slate-300 dark:border-zinc-600"
                  style={{ backgroundColor: resolvedPhotos[0]?.bgColor || backgroundColor }}
                />
                <SlidersHorizontal className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  Settings
                  <span className="hidden xl:inline font-normal text-slate-500 dark:text-zinc-400">
                    {" · "}
                    {bgAutoMode ? "Auto" : getStudioBgDisplayName(backgroundColor)} ·{" "}
                    {borderWidthPx <= 0 || borderColor === "none" ? "No Border" : `${borderWidthPx}px`} ·{" "}
                    {showCuttingLines ? "Cut ON" : "Cut OFF"}
                  </span>
                </span>
                <ChevronDown
                  className={`h-3 w-3 shrink-0 transition-transform ${
                    showSheetSettings ? "rotate-180" : ""
                  }`}
                />
              </button>

              {showSheetSettings && (
                <div
                  role="dialog"
                  aria-label="Sheet formatting and printer settings"
                  className="studio-enter absolute left-0 md:left-auto md:right-0 top-full z-50 mt-1.5 w-[min(320px,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900 space-y-3"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-zinc-800">
                    <span className="text-xs font-bold text-slate-900 dark:text-zinc-100">
                      Sheet Backdrop &amp; Print Settings
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSheetSettings(false)}
                      aria-label="Close sheet settings"
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Backdrop Quick Switcher */}
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Backdrop Color
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleSheetAutoBg()}
                        aria-label="Smart Auto background"
                        aria-pressed={bgAutoMode}
                        title="Smart Auto: detects dress colour per photo and picks contrasting Studio Blue or Red"
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer whitespace-nowrap ${
                          bgAutoMode
                            ? "border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 shadow-xs"
                            : "border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                        }`}
                      >
                        <Sparkles className="w-3 h-3 shrink-0" />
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
                            : "Smart Auto"}
                        </span>
                      </button>

                      {PRINT_BG_COLORS.map((color) => {
                        const active =
                          !bgAutoMode && backgroundColor.toLowerCase() === color.val.toLowerCase();
                        return (
                          <button
                            key={color.val}
                            type="button"
                            onClick={() => void handleSheetBgChange(color.val)}
                            title={`${color.label} backdrop`}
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
                        <span className="w-3.5 h-3.5 rounded-full bg-white dark:bg-zinc-900 flex items-center justify-center text-slate-700 dark:text-zinc-200 text-[11px] font-bold leading-none">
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
                  </div>

                  {/* Photo Border Width + Cut Marks */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-zinc-800">
                    <div
                      className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold"
                      role="group"
                      aria-label="Photo outline border"
                    >
                      <span className="px-1.5 text-[11px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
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
                            className={`px-2 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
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

                    <button
                      type="button"
                      onClick={() => onChangeConfig({ showCuttingLines: !showCuttingLines })}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                        showCuttingLines
                          ? "border-amber-500/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
                          : "border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-800"
                      }`}
                    >
                      <Scissors className="w-3 h-3" />
                      <span>Cut {showCuttingLines ? "ON" : "OFF"}</span>
                    </button>
                  </div>

                  {/* Printer Calibration */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                      Printer mm Calibration
                    </span>
                    <PrinterCalibrationControl compact align="right" />
                  </div>
                </div>
              )}
            </div>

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
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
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
                disabled={previewZoom === 200}
                className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                data-tip="Zoom In"
                data-tip-align="right"
                aria-label="Zoom in preview"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewZoom(200)}
                className={`hidden sm:inline-flex px-1.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                  previewZoom === 200
                    ? "bg-amber-700 text-white"
                    : "text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800"
                }`}
                data-tip="Zoom Sheet to 200%"
              >
                200%
              </button>
            </div>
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
                    <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-200 whitespace-nowrap">
                      {photo.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => onEditSheetPhoto(photo.id)}
                      aria-label={`Edit ${photo.label}`}
                      title={`Edit ${photo.label} in Crop & Ready studio`}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-slate-700 dark:text-zinc-200 hover:text-amber-800 dark:hover:text-amber-300 text-[11px] font-bold cursor-pointer transition-colors"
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
                    <span className="w-4 text-center text-[11px] font-bold font-mono tabular-nums text-slate-800 dark:text-zinc-100">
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
                      className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[11px] font-bold border transition-all cursor-pointer ${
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
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-300/60 dark:border-emerald-800/60 font-sans text-[11px] font-bold"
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

        {/* Pinned Print Preview Footer: Scale Tip + Direct Print / Quick Print / PDF */}
        <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 shrink-0 space-y-2">
          {printToast && (
            <div
              role="status"
              data-testid="print-success-toast"
              className="px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-[11px] text-emerald-800 dark:text-emerald-300 font-semibold flex items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{printToast}</span>
              </span>
              <button
                type="button"
                onClick={() => setPrintToast(null)}
                aria-label="Dismiss print confirmation"
                className="text-emerald-700 dark:text-emerald-300 hover:opacity-75 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {statusNotice && (
            <div className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 font-medium">
              {statusNotice}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
            <div className="hidden sm:flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400 min-w-0">
              <button
                type="button"
                onClick={() => onBackToCrop?.()}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Crop</span>
              </button>
              <span className="truncate hidden md:inline">
                {printBridge?.available ? (
                  <>
                    Direct PC Print Ready ·{" "}
                    <strong className="text-slate-700 dark:text-zinc-200">
                      100% Exact Scale
                    </strong>{" "}
                    with Glossy/Photo Paper Type
                  </>
                ) : (
                  <>
                    Tip: Printer dialog me Scale{" "}
                    <strong className="text-slate-700 dark:text-zinc-200">
                      100% (Actual Size)
                    </strong>{" "}
                    aur Margins{" "}
                    <strong className="text-slate-700 dark:text-zinc-200">None</strong> rakhen for
                    exact {photoW}×{photoH} mm print.
                  </>
                )}
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handleDownloadPdf}
                className="min-h-[42px] sm:min-h-0 flex-1 sm:flex-initial py-2 px-3.5 bg-amber-700 hover:bg-amber-800 text-white font-semibold rounded-xl text-xs shadow-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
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

              {printBridge?.available && savedShopPreset && (
                <button
                  type="button"
                  disabled={isGenerating || isSendingNativePrint || totalRequestedPhotos === 0}
                  onClick={() => void handleQuickPrint()}
                  title={`1-click print using saved shop preset: ${savedShopPreset.printerName} · ${savedShopPreset.paperTypePreset} · ${savedShopPreset.printQuality}`}
                  className="min-h-[42px] sm:min-h-0 py-2 px-3 rounded-xl border border-amber-500/50 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-900 dark:text-amber-200 font-bold text-xs shadow-xs flex items-center justify-center gap-1 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  <Zap className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>Quick Print</span>
                </button>
              )}

              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handlePrint}
                className="min-h-[42px] sm:min-h-0 flex-1 sm:flex-initial py-2 px-4 bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>{totalSheets > 1 ? `Print ${totalSheets} Sheets` : "Print Now"}</span>
              </button>
            </div>
          </div>
        </div>

        <PrintStudioModal
          isOpen={printModalOpen}
          bridgeConnected={Boolean(printBridge?.available && printBridge.printers.length > 0)}
          bridgeBaseUrl={printBridge?.baseUrl || ""}
          printers={printBridge?.printers || []}
          defaultPrinter={printBridge?.defaultPrinter || null}
          savedPreset={savedShopPreset}
          sheetPages={modalSheetPages}
          paperShortName={paperDetails.shortName}
          paperWidthMm={paperDetails.widthMm}
          paperHeightMm={paperDetails.heightMm}
          orientation={orientation}
          initialColorMode={colorMode === "color" ? "color" : "grayscale"}
          initialPaperSizeId={normalizePrintPaperSizeId(sheetSize.id)}
          initialCutMarks={showCuttingLines}
          initialBorderless={printerBorderless}
          isRegeneratingPages={isRegeneratingModalPages}
          totalPhotosCount={totalRequestedPhotos}
          photoSizeLabel={`${photoW}×${photoH} mm`}
          isSubmitting={isSendingNativePrint}
          errorMessage={nativePrintError}
          onRefreshPrinters={handleRefreshPrinters}
          onConfirmPrint={handleConfirmStudioPrint}
          onBrowserPrintFallback={(mode, opts) => void handleModalBrowserPrintFallback(mode, opts)}
          onSheetLayoutChange={handleModalLayoutChange}
          onClose={() => {
            if (!isSendingNativePrint) setPrintModalOpen(false);
          }}
        />

        {quickCropActive && (
          <AddPhotoQuickCropModal
            key={quickCropActive}
            sourceUrl={quickCropActive}
            photoWmm={photoW}
            photoHmm={photoH}
            sizeLabel={selectedSize.id === "custom" ? "Custom" : selectedSize.name}
            bgColor={backgroundColor || DEFAULT_BG_COLOR}
            autoHdEnhance={autoHdEnhance}
            borderWidthPx={borderWidthPx}
            maxCopies={maxAllowedPhotos}
            existingPhotoCount={resolvedPhotos.length}
            queueRemaining={quickCropQueue.length}
            onChangeBorder={(enabled) =>
              onChangeConfig({
                borderWidthPx: enabled ? 2 : 0,
                borderColor: enabled ? "#000000" : borderColor,
              })
            }
            onCancel={handleQuickCropCancel}
            onAdd={handleQuickCropAdd}
          />
        )}
      </div>
    );
};

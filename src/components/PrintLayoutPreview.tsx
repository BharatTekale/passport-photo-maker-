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
  ManualSizePreset,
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
import {
  DEFAULT_BG_COLOR,
  DEFAULT_CUT_LINE_COLOR,
  DEFAULT_CUT_LINE_THICKNESS_PX,
  DEFAULT_CUT_LINE_STYLE,
  PRINT_BG_COLORS,
  SHEET_MANUAL_PRESETS,
  type CutLineStyle,
} from "../constants/passportStudio";
import {
  DEFAULT_SAFE_CUT_MARGIN_MM,
  adaptCopiesToCapacity,
  applyEvenSplit,
  clampSafeCutMargin,
  computeSheetLayout,
  formatMm,
  getA6CompactSupport,
  getA6ModeCapacity,
  getCenteredCutLineSegments,
  getCutLineGuideText,
  getDefaultSheetCopies,
  getSafeCutMarginLimits,
  getSheetPageCount,
  validateSafeCutMarginInput,
  type A6PhotoLayoutMode,
} from "../utils/passportSheetLayout";
import { ManualSizeControls } from "./ManualSizeControls";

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
  a6LayoutMode: A6PhotoLayoutMode;
  safeCutMarginMm: number;
  cutLineColor: string;
  cutLineThicknessPx: number;
  cutLineStyle?: CutLineStyle;
  customSheetPresets: ManualSizePreset[];
  manualSheetAspectLocked: boolean;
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
    a6LayoutMode?: A6PhotoLayoutMode;
    safeCutMarginMm?: number;
    cutLineColor?: string;
    cutLineThicknessPx?: number;
    cutLineStyle?: CutLineStyle;
    customSheetPresets?: ManualSizePreset[];
    manualSheetAspectLocked?: boolean;
  }) => void;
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
  a6LayoutMode,
  safeCutMarginMm,
  cutLineColor,
  cutLineThicknessPx,
  cutLineStyle = DEFAULT_CUT_LINE_STYLE,
  customSheetPresets,
  manualSheetAspectLocked,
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
  const [sheetSettingsAlign, setSheetSettingsAlign] = useState<"left" | "right">("right");
  const sheetSettingsRef = useRef<HTMLDivElement | null>(null);
  const [showManualSheetSize, setShowManualSheetSize] = useState<boolean>(
    sheetSize.id === "custom"
  );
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
    const updateAlign = () => {
      const rect = sheetSettingsRef.current?.getBoundingClientRect();
      if (!rect) return;
      const popoverW = Math.min(320, window.innerWidth - 32);
      setSheetSettingsAlign(rect.right - popoverW < 16 ? "left" : "right");
    };
    updateAlign();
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
    window.addEventListener("resize", updateAlign);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updateAlign);
    };
  }, [showSheetSettings]);
  const [orientation, setOrientation] = useState<SheetOrientation>(() =>
    sheetSize.id === "custom"
      ? customSheetSize.widthMm >= customSheetSize.heightMm
        ? "landscape"
        : "portrait"
      : defaultOrientationForSheet(sheetSize.id)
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
  const [safeMarginError, setSafeMarginError] = useState<string | null>(null);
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
    if (sheetSize.id === "custom") {
      // Manual Size inputs are literal paper Width × Height in mm.
      const widthMm = Math.max(
        50,
        Math.min(420, Number(customSheetSize.widthMm) || 210)
      );
      const heightMm = Math.max(
        50,
        Math.min(594, Number(customSheetSize.heightMm) || 297)
      );
      const orientLabel = widthMm >= heightMm ? "Landscape" : "Portrait";
      return {
        widthMm,
        heightMm,
        name: `Custom ${orientLabel}`,
        shortName: "Custom",
      };
    }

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

  // Manual Photo Size x A6 mode support: Compact 10-up always fits a 5×2 grid
  // by scaling the image, but an extreme aspect ratio can force one side below
  // the 10 mm minimum even at the smallest safe-cut margin. In that case the
  // mode is disabled with a visible reason and any active compact sheet falls
  // back to Standard 8-up (preserving the explicit image size).
  const a6CompactSupport = useMemo(
    () =>
      getA6CompactSupport({
        paperWidthMm: paperDetails.widthMm,
        paperHeightMm: paperDetails.heightMm,
        sheetId: sheetSize.id,
        imageWidthMm: photoW,
        imageHeightMm: photoH,
        gapMm,
      }),
    [
      paperDetails.widthMm,
      paperDetails.heightMm,
      sheetSize.id,
      photoW,
      photoH,
      gapMm,
    ]
  );
  const compactBlocked = sheetSize.id === "a6" && !a6CompactSupport.supported;
  const effectiveA6Mode: A6PhotoLayoutMode =
    compactBlocked && a6LayoutMode === "compact10" ? "standard8" : a6LayoutMode;

  // Always resolve the live active photo's latest 300-DPI image seamlessly
  const resolvedPhotos = useMemo<SheetPhotoItem[]>(() => {
    if (sheetPhotos.length === 0) {
      return [
        {
          id: activeSheetPhotoId || "live-photo",
          label: "Photo A",
          dataUrl: processedImage,
          copies: getDefaultSheetCopies(sheetSize.id, effectiveA6Mode),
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
  }, [sheetPhotos, activeSheetPhotoId, processedImage, sheetSize.id, effectiveA6Mode]);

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

  const safeCutMarginLimits = useMemo(
    () =>
      getSafeCutMarginLimits({
        paperWidthMm: paperDetails.widthMm,
        paperHeightMm: paperDetails.heightMm,
        sheetId: sheetSize.id,
        imageWidthMm: photoW,
        imageHeightMm: photoH,
        gapMm,
        a6Mode: effectiveA6Mode,
      }),
    [
      photoW,
      photoH,
      gapMm,
      sheetSize.id,
      effectiveA6Mode,
      paperDetails.widthMm,
      paperDetails.heightMm,
    ]
  );
  const effectiveSafeCutMarginMm = clampSafeCutMargin(safeCutMarginMm, safeCutMarginLimits);

  const capacityProbe = useMemo(
    () =>
      computeSheetLayout({
        paperWidthMm: paperDetails.widthMm,
        paperHeightMm: paperDetails.heightMm,
        sheetId: sheetSize.id,
        imageWidthMm: photoW,
        imageHeightMm: photoH,
        safeCutMarginMm: effectiveSafeCutMarginMm,
        gapMm,
        requestedCount: 9999,
        verticalAlign,
        a6Mode: effectiveA6Mode,
      }),
    [
      paperDetails.widthMm,
      paperDetails.heightMm,
      sheetSize.id,
      photoW,
      photoH,
      effectiveSafeCutMarginMm,
      gapMm,
      verticalAlign,
      effectiveA6Mode,
    ]
  );
  const maxAllowedPhotos = Math.max(1, capacityProbe.maxAllowedPhotos);

  const totalRequestedPhotos = slotUrls.length;
  const totalSheets = getSheetPageCount(totalRequestedPhotos, maxAllowedPhotos);
  const safePageIndex = Math.min(activePageIndex, totalSheets - 1);

  const pageSlotUrls = useMemo(() => {
    const start = safePageIndex * maxAllowedPhotos;
    return slotUrls.slice(start, start + maxAllowedPhotos);
  }, [slotUrls, safePageIndex, maxAllowedPhotos]);

  const layout = useMemo(
    () =>
      computeSheetLayout({
        paperWidthMm: paperDetails.widthMm,
        paperHeightMm: paperDetails.heightMm,
        sheetId: sheetSize.id,
        imageWidthMm: photoW,
        imageHeightMm: photoH,
        safeCutMarginMm: effectiveSafeCutMarginMm,
        gapMm,
        requestedCount: pageSlotUrls.length,
        verticalAlign,
        a6Mode: effectiveA6Mode,
      }),
    [
      paperDetails.widthMm,
      paperDetails.heightMm,
      sheetSize.id,
      photoW,
      photoH,
      effectiveSafeCutMarginMm,
      gapMm,
      pageSlotUrls.length,
      verticalAlign,
      effectiveA6Mode,
    ]
  );

  const sheetLayoutLabel =
    sheetSize.id === "a6"
      ? effectiveA6Mode === "compact10"
        ? "A6 Compact 10-up"
        : "A6 Standard 8-up"
      : `${paperDetails.shortName} ${layout.cols}×${layout.rows} grid`;

  // Keep page index valid when copy counts or sheet size shrink total sheets
  useEffect(() => {
    if (activePageIndex > totalSheets - 1) {
      setActivePageIndex(Math.max(0, totalSheets - 1));
    }
  }, [activePageIndex, totalSheets]);

  // Clear a stale safe-margin validation error when its context changes.
  useEffect(() => {
    setSafeMarginError(null);
  }, [
    sheetSize.id,
    effectiveA6Mode,
    photoW,
    photoH,
    gapMm,
    safeCutMarginLimits.minMm,
    safeCutMarginLimits.maxMm,
  ]);

  // Keep copy counts coherent when capacity changes due to a manual photo size
  // or sheet change: a full sheet refills to the new capacity and overflow is
  // rebalanced, while intentionally sparse counts are preserved.
  const prevCapacityRef = useRef<number>(maxAllowedPhotos);
  useEffect(() => {
    const prev = prevCapacityRef.current;
    if (prev === maxAllowedPhotos) return;
    prevCapacityRef.current = maxAllowedPhotos;
    if (!safeCutMarginLimits.supported || !capacityProbe.fits) return;
    onUpdateSheetPhotos((prevPhotos) => {
      if (prevPhotos.length === 0) return prevPhotos;
      const total = prevPhotos.reduce(
        (sum, item) => sum + Math.max(0, Math.floor(Number(item.copies) || 0)),
        0
      );
      if (total === prev || total > maxAllowedPhotos) {
        return adaptCopiesToCapacity(prevPhotos, prev, maxAllowedPhotos);
      }
      return prevPhotos;
    });
  }, [
    maxAllowedPhotos,
    capacityProbe.fits,
    safeCutMarginLimits.supported,
    onUpdateSheetPhotos,
  ]);

  const skipNextAutoSheetDefaultsRef = useRef<boolean>(false);

  // Keep the stored Safe Cut Margin inside the active paper/photo/mode range.
  useEffect(() => {
    if (Math.abs(effectiveSafeCutMarginMm - safeCutMarginMm) > 0.001) {
      onChangeConfig({ safeCutMarginMm: effectiveSafeCutMarginMm });
    }
  }, [effectiveSafeCutMarginMm, safeCutMarginMm, onChangeConfig]);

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

    // Compute capacity under the new paper + orientation so single-photo count matches immediately
    const nextW =
      sheetSize.id === "a4"
        ? 210
        : sheetSize.id === "4x6"
        ? 152.4
        : sheetSize.id === "custom"
        ? Math.max(50, Math.min(420, Number(customSheetSize.widthMm) || 210))
        : 148;
    const nextH =
      sheetSize.id === "a4"
        ? 297
        : sheetSize.id === "4x6"
        ? 101.6
        : sheetSize.id === "custom"
        ? Math.max(50, Math.min(594, Number(customSheetSize.heightMm) || 297))
        : 105;
    const probe = computeSheetLayout({
      paperWidthMm: nextW,
      paperHeightMm: nextH,
      sheetId: sheetSize.id,
      imageWidthMm: photoW,
      imageHeightMm: photoH,
      safeCutMarginMm: effectiveSafeCutMarginMm,
      gapMm,
      requestedCount: 9999,
      verticalAlign,
      a6Mode: effectiveA6Mode,
    });
    const nextMax = Math.max(1, probe.maxAllowedPhotos);

    if (sheetPhotos.length === 1) {
      const targetDefault = Math.min(
        getDefaultSheetCopies(sheetSize.id, effectiveA6Mode),
        nextMax
      );
      onUpdateSheetPhotos((prev) =>
        prev.length === 1 ? [{ ...prev[0], copies: targetDefault }] : prev
      );
    }
  }, [
    sheetSize.id,
    customSheetSize.widthMm,
    customSheetSize.heightMm,
    photoW,
    photoH,
    gapMm,
    effectiveSafeCutMarginMm,
    verticalAlign,
    effectiveA6Mode,
    sheetPhotos.length,
    onUpdateSheetPhotos,
  ]);

  /** Switch A6 8-up (4×2) <-> compact 10-up (5×2) and rebalance a full sheet. */
  const handleA6LayoutModeChange = (nextMode: A6PhotoLayoutMode) => {
    if (nextMode === a6LayoutMode) return;
    if (nextMode === "compact10" && !a6CompactSupport.supported) {
      setStatusNotice(a6CompactSupport.reason);
      return;
    }
    const prevCapacity = maxAllowedPhotos;
    const nextLimits = getSafeCutMarginLimits({
      paperWidthMm: paperDetails.widthMm,
      paperHeightMm: paperDetails.heightMm,
      sheetId: sheetSize.id,
      imageWidthMm: photoW,
      imageHeightMm: photoH,
      gapMm,
      a6Mode: nextMode,
    });
    const nextSafeMargin = clampSafeCutMargin(safeCutMarginMm, nextLimits);
    const nextProbe = computeSheetLayout({
      paperWidthMm: paperDetails.widthMm,
      paperHeightMm: paperDetails.heightMm,
      sheetId: sheetSize.id,
      imageWidthMm: photoW,
      imageHeightMm: photoH,
      safeCutMarginMm: nextSafeMargin,
      gapMm,
      requestedCount: 9999,
      verticalAlign,
      a6Mode: nextMode,
    });
    const nextCapacity = Math.max(1, nextProbe.maxAllowedPhotos);
    onChangeConfig({ a6LayoutMode: nextMode, safeCutMarginMm: nextSafeMargin });
    onUpdateSheetPhotos((prev) => {
      const base = prev.length > 0 ? prev : resolvedPhotos;
      return adaptCopiesToCapacity(base, prevCapacity, nextCapacity);
    });
    setActivePageIndex(0);
  };

  // If Compact 10-up becomes physically unsupported after a Manual Photo Size
  // edit while compact is active, switch to Standard 8-up, keep the explicit
  // photo size, clamp the safe margin for the new grid and rebalance copies so
  // preview, pagination and exports stay consistent.
  useEffect(() => {
    if (!compactBlocked || a6LayoutMode !== "compact10") return;
    const nextLimits = getSafeCutMarginLimits({
      paperWidthMm: paperDetails.widthMm,
      paperHeightMm: paperDetails.heightMm,
      sheetId: sheetSize.id,
      imageWidthMm: photoW,
      imageHeightMm: photoH,
      gapMm,
      a6Mode: "standard8",
    });
    const nextSafeMargin = clampSafeCutMargin(safeCutMarginMm, nextLimits);
    const stdProbe = computeSheetLayout({
      paperWidthMm: paperDetails.widthMm,
      paperHeightMm: paperDetails.heightMm,
      sheetId: sheetSize.id,
      imageWidthMm: photoW,
      imageHeightMm: photoH,
      safeCutMarginMm: nextSafeMargin,
      gapMm,
      requestedCount: 9999,
      verticalAlign,
      a6Mode: "standard8",
    });
    const nextCapacity = Math.max(1, stdProbe.maxAllowedPhotos);
    onChangeConfig({ a6LayoutMode: "standard8", safeCutMarginMm: nextSafeMargin });
    onUpdateSheetPhotos((prev) => {
      if (prev.length === 0) return prev;
      return adaptCopiesToCapacity(
        prev,
        getA6ModeCapacity("compact10"),
        nextCapacity
      );
    });
    setStatusNotice(a6CompactSupport.reason);
    setActivePageIndex(0);
  }, [
    compactBlocked,
    a6LayoutMode,
    a6CompactSupport.reason,
    paperDetails.widthMm,
    paperDetails.heightMm,
    sheetSize.id,
    photoW,
    photoH,
    gapMm,
    safeCutMarginMm,
    verticalAlign,
    onChangeConfig,
    onUpdateSheetPhotos,
  ]);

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
    a6LayoutMode: A6PhotoLayoutMode;
    safeCutMarginMm: number;
    cutLineColor: string;
    cutLineThicknessPx: number;
    cutLineStyle: CutLineStyle;
    customSheetPresets: ManualSizePreset[];
    manualSheetAspectLocked: boolean;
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

  const sheetSnapshotKey = `${sheetSize.id}|${customSheetSize.widthMm}x${customSheetSize.heightMm}|${orientation}|${verticalAlign}|${colorMode}|${borderWidthPx}|${borderColor}|${gapMm}|${showCuttingLines ? 1 : 0}|${a6LayoutMode}|${safeCutMarginMm}|${cutLineColor}|${cutLineThicknessPx}|${cutLineStyle}|${manualSheetAspectLocked ? 1 : 0}|${customSheetPresets.map((p) => `${p.id}:${p.widthMm}x${p.heightMm}`).join(";")}|${photoCopiesSignature}`;

  const buildSheetSnapshot = (): PrintSheetHistorySnapshot => ({
    sheetSizeId: sheetSize.id,
    customSheetSize: { ...customSheetSize },
    orientation,
    verticalAlign,
    colorMode,
    borderWidthPx,
    borderColor,
    gapMm,
    showCuttingLines,
    a6LayoutMode,
    safeCutMarginMm,
    cutLineColor,
    cutLineThicknessPx,
    cutLineStyle,
    customSheetPresets: customSheetPresets.map((p) => ({ ...p })),
    manualSheetAspectLocked,
    photoCopies: sheetPhotos.map((p) => ({ id: p.id, copies: p.copies })),
  });

  const latestSheetSnapshotRef = useRef<PrintSheetHistorySnapshot>(buildSheetSnapshot());
  latestSheetSnapshotRef.current = buildSheetSnapshot();

  const sheetSnapKeyOf = (s: PrintSheetHistorySnapshot) =>
    `${s.sheetSizeId}|${s.customSheetSize.widthMm}x${s.customSheetSize.heightMm}|${s.orientation}|${s.verticalAlign}|${s.colorMode}|${s.borderWidthPx}|${s.borderColor}|${s.gapMm}|${s.showCuttingLines ? 1 : 0}|${s.a6LayoutMode}|${s.safeCutMarginMm}|${s.cutLineColor}|${s.cutLineThicknessPx}|${s.cutLineStyle}|${s.manualSheetAspectLocked ? 1 : 0}|${s.customSheetPresets.map((p) => `${p.id}:${p.widthMm}x${p.heightMm}`).join(";")}|${s.photoCopies.map((p) => `${p.id}:${p.copies}`).join(",")}`;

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
        a6LayoutMode: snap.a6LayoutMode,
        safeCutMarginMm: snap.safeCutMarginMm,
        cutLineColor: snap.cutLineColor,
        cutLineThicknessPx: snap.cutLineThicknessPx,
        cutLineStyle: snap.cutLineStyle,
        customSheetPresets: snap.customSheetPresets.map((p) => ({ ...p })),
        manualSheetAspectLocked: snap.manualSheetAspectLocked,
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

  // Derive the Manual Size input values from the active paper so opening the
  // panel on A6/A4/4x6 starts from the sheet actually on screen. Editing or
  // saving those values switches the paper to Custom with these dimensions.
  const sheetManualWidthMm =
    sheetSize.id === "custom" ? customSheetSize.widthMm : paperDetails.widthMm;
  const sheetManualHeightMm =
    sheetSize.id === "custom" ? customSheetSize.heightMm : paperDetails.heightMm;

  const handleManualSheetDimensions = (next: { widthMm: number; heightMm: number }) => {
    const custom = SHEET_SIZES.find((s) => s.id === "custom");
    onChangeConfig({
      customSheetSize: next,
      ...(sheetSize.id !== "custom" && custom ? { sheetSize: custom } : {}),
    });
    setShowManualSheetSize(true);
  };

  const handleSelectSheetPreset = (preset: ManualSizePreset) => {
    const mappedSheetId =
      preset.id === "sheet-a6"
        ? "a6"
        : preset.id === "sheet-4x6"
        ? "4x6"
        : preset.id === "sheet-a4"
        ? "a4"
        : null;
    if (mappedSheetId) {
      const target = SHEET_SIZES.find((s) => s.id === mappedSheetId);
      if (target) {
        onChangeConfig({
          sheetSize: target,
          customSheetSize: { widthMm: preset.widthMm, heightMm: preset.heightMm },
        });
        setShowManualSheetSize(false);
        return;
      }
    }
    const custom = SHEET_SIZES.find((s) => s.id === "custom");
    if (custom) {
      onChangeConfig({
        sheetSize: custom,
        customSheetSize: { widthMm: preset.widthMm, heightMm: preset.heightMm },
      });
    }
  };

  const handleSaveSheetPreset = (preset: {
    name: string;
    widthMm: number;
    heightMm: number;
  }) => {
    const saved: ManualSizePreset = {
      id: `sheet-custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: preset.name,
      widthMm: preset.widthMm,
      heightMm: preset.heightMm,
    };
    onChangeConfig({ customSheetPresets: [...customSheetPresets, saved] });
  };

  const handleResetManualSheet = () => {
    const a6 = SHEET_SIZES.find((s) => s.id === "a6") || SHEET_SIZES[1];
    onChangeConfig({
      sheetSize: a6,
      customSheetSize: { widthMm: 105, heightMm: 148 },
      manualSheetAspectLocked: false,
    });
    setShowManualSheetSize(false);
  };

  const handleSafeCutMarginInput = (raw: string) => {
    if (raw.trim() === "") {
      setSafeMarginError("Enter a Safe Cut Margin value in millimetres.");
      return;
    }
    const parsed = Number(raw);
    const result = validateSafeCutMarginInput(
      parsed,
      safeCutMarginLimits,
      sheetLayoutLabel
    );
    setSafeMarginError(result.error);
    if (!safeCutMarginLimits.supported || !Number.isFinite(parsed)) return;
    onChangeConfig({ safeCutMarginMm: result.value });
  };

  const handleSafeCutMarginSlider = (value: number) => {
    const result = validateSafeCutMarginInput(
      value,
      safeCutMarginLimits,
      sheetLayoutLabel
    );
    setSafeMarginError(result.error);
    if (safeCutMarginLimits.supported) {
      onChangeConfig({ safeCutMarginMm: result.value });
    }
  };

  const manualSheetPreviewLayout = useMemo(() => {
    const previewW =
      sheetSize.id === "custom"
        ? Math.max(50, Math.min(420, Number(customSheetSize.widthMm) || 210))
        : paperDetails.widthMm;
    const previewH =
      sheetSize.id === "custom"
        ? Math.max(50, Math.min(594, Number(customSheetSize.heightMm) || 297))
        : paperDetails.heightMm;
    const previewLimits = getSafeCutMarginLimits({
      paperWidthMm: previewW,
      paperHeightMm: previewH,
      sheetId: "custom",
      imageWidthMm: photoW,
      imageHeightMm: photoH,
      gapMm,
    });
    return computeSheetLayout({
      paperWidthMm: previewW,
      paperHeightMm: previewH,
      sheetId: "custom",
      imageWidthMm: photoW,
      imageHeightMm: photoH,
      safeCutMarginMm: clampSafeCutMargin(safeCutMarginMm, previewLimits),
      gapMm,
      requestedCount: 9999,
    });
  }, [
    sheetSize.id,
    paperDetails.widthMm,
    paperDetails.heightMm,
    customSheetSize.widthMm,
    customSheetSize.heightMm,
    photoW,
    photoH,
    safeCutMarginMm,
    gapMm,
  ]);

  const effectiveOrientation: SheetOrientation =
    sheetSize.id === "custom"
      ? paperDetails.widthMm >= paperDetails.heightMm
        ? "landscape"
        : "portrait"
      : orientation;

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
                  copies: Math.min(
                    getDefaultSheetCopies(sheetSize.id, effectiveA6Mode),
                    maxAllowedPhotos
                  ),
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
    effectiveA6Mode,
    effectiveSafeCutMarginMm,
    cutLineColor,
    cutLineThicknessPx,
    cutLineStyle,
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
    const pageLayout = computeSheetLayout({
      paperWidthMm: paperDetails.widthMm,
      paperHeightMm: paperDetails.heightMm,
      sheetId: sheetSize.id,
      imageWidthMm: photoW,
      imageHeightMm: photoH,
      safeCutMarginMm: effectiveSafeCutMarginMm,
      gapMm,
      requestedCount: pageSlots.length,
      verticalAlign,
      a6Mode: effectiveA6Mode,
    });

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

    const borderPx =
      borderWidthPx > 0 ? Math.max(1, Math.round(borderWidthPx * (dpi / 96))) : 0;
    const effectiveCutLineThicknessPx = Math.max(
      0,
      cutLineThicknessPx > 0 ? cutLineThicknessPx : DEFAULT_CUT_LINE_THICKNESS_PX
    );
    const cutLinePx = effectiveCutLineThicknessPx * (dpi / 96);

    const calibShiftX = printerCalib.offsetXmm * pxPerMm;
    const calibShiftY = printerCalib.offsetYmm * pxPerMm;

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

    const drawnCells = pageLayout.cells.slice(0, pageLayout.renderedCount);
    for (const cell of drawnCells) {
      const slotUrl = pageSlots[cell.index];
      if (slotUrl === undefined) continue;
      const img = loadedMap.get(slotUrl);
      const x = cell.imageX * pxPerMm + calibShiftX;
      const y = cell.imageY * pxPerMm + calibShiftY;
      const w = cell.imageW * pxPerMm;
      const h = cell.imageH * pxPerMm;

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if (img && img.naturalWidth > 0) {
        ctx.filter = toneFilter;
        drawImageCover(ctx, img, x, y, w, h, 0.5);
        ctx.filter = "none";
      }
      ctx.restore();

      if (borderPx > 0 && borderColor !== "none") {
        ctx.save();
        ctx.strokeStyle = borderColor || "#000000";
        ctx.lineWidth = borderPx;
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
      }
    }

    // Cut lines stay outside every visible image border. Regular gaps share
    // one centered dotted line between adjacent photos, while wide gaps keep
    // two separate dotted outer lines (one per photo). Outer edges stay on
    // each cell's cut-area boundary inside paper margins.
    if (showCuttingLines && cutLinePx > 0) {
      const segments = getCenteredCutLineSegments(pageLayout);
      ctx.save();
      ctx.strokeStyle = cutLineColor || DEFAULT_CUT_LINE_COLOR;
      if (cutLineStyle === "solid") {
        ctx.lineWidth = Math.max(0.15 * pxPerMm, cutLinePx * 0.42);
        ctx.lineCap = "square";
        ctx.setLineDash([]);
        ctx.beginPath();
        for (const seg of segments) {
          ctx.moveTo(seg.x1 * pxPerMm + calibShiftX, seg.y1 * pxPerMm + calibShiftY);
          ctx.lineTo(seg.x2 * pxPerMm + calibShiftX, seg.y2 * pxPerMm + calibShiftY);
        }
        ctx.stroke();
      } else if (cutLineStyle === "dashed") {
        ctx.lineWidth = Math.max(0.18 * pxPerMm, cutLinePx * 0.55);
        ctx.lineCap = "butt";
        ctx.setLineDash([3.2 * pxPerMm, 2.0 * pxPerMm]);
        ctx.beginPath();
        for (const seg of segments) {
          ctx.moveTo(seg.x1 * pxPerMm + calibShiftX, seg.y1 * pxPerMm + calibShiftY);
          ctx.lineTo(seg.x2 * pxPerMm + calibShiftX, seg.y2 * pxPerMm + calibShiftY);
        }
        ctx.stroke();
      } else {
        // Default "dotted": fine round dots with integer intervals per edge.
        const dotDiameterPx = Math.max(
          0.17 * pxPerMm,
          Math.min(cutLinePx * 0.48, 0.72 * pxPerMm)
        );
        const targetDotPitchPx = Math.max(dotDiameterPx * 3.5, 0.95 * pxPerMm);
        ctx.lineWidth = dotDiameterPx;
        ctx.lineCap = "round";
        for (const seg of segments) {
          const x1 = seg.x1 * pxPerMm + calibShiftX;
          const y1 = seg.y1 * pxPerMm + calibShiftY;
          const x2 = seg.x2 * pxPerMm + calibShiftX;
          const y2 = seg.y2 * pxPerMm + calibShiftY;
          const segLenPx = Math.hypot(x2 - x1, y2 - y1);
          if (segLenPx <= 0.01) continue;
          const intervals = Math.max(1, Math.round(segLenPx / targetDotPitchPx));
          const dotPitchPx = segLenPx / intervals;
          ctx.setLineDash([0.01, Math.max(0.5, dotPitchPx - 0.01 - 1e-4)]);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      }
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
    a6LayoutMode,
    safeCutMarginMm,
    cutLineColor,
    cutLineThicknessPx,
    cutLineStyle,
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
          orientation: effectiveOrientation,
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
                    aria-pressed={active}
                    onClick={() => {
                      if (sheet.id === "custom") setShowManualSheetSize(true);
                      onChangeConfig({ sheetSize: sheet });
                    }}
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

            {/* A6 layout toggle: Standard 8-up (4×2) | Compact 10-up (5×2) */}
            {sheetSize.id === "a6" && (
              <>
                <div
                  role="group"
                  aria-label="A6 photo layout"
                  data-testid="a6-layout-toggle"
                  className="inline-flex p-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60"
                >
                  <button
                    type="button"
                    aria-pressed={effectiveA6Mode === "standard8"}
                    onClick={() => handleA6LayoutModeChange("standard8")}
                    title="A6 Standard 8-up: keeps the Visible Image Size and auto-calculates the grid capacity"
                    className={`min-h-[30px] sm:min-h-0 px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      effectiveA6Mode === "standard8"
                        ? "bg-white dark:bg-zinc-800 text-amber-900 dark:text-amber-100 shadow-xs"
                        : "text-amber-800/70 dark:text-amber-300/70 hover:text-amber-900 dark:hover:text-amber-100"
                    }`}
                  >
                    8 Photos
                  </button>
                  <button
                    type="button"
                    aria-pressed={effectiveA6Mode === "compact10"}
                    disabled={compactBlocked}
                    aria-disabled={compactBlocked}
                    onClick={() => handleA6LayoutModeChange("compact10")}
                    title={
                      compactBlocked
                        ? a6CompactSupport.reason || "Compact 10-up is unavailable for this photo size."
                        : "A6 Compact 10-up: always 5 × 2, scales the photo preserving aspect; both image sides must stay ≥ 10 mm"
                    }
                    className={`min-h-[30px] sm:min-h-0 px-2 py-1 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
                      compactBlocked
                        ? "text-amber-800/40 dark:text-amber-300/30 cursor-not-allowed opacity-50"
                        : effectiveA6Mode === "compact10"
                        ? "bg-white dark:bg-zinc-800 text-amber-900 dark:text-amber-100 shadow-xs cursor-pointer"
                        : "text-amber-800/70 dark:text-amber-300/70 hover:text-amber-900 dark:hover:text-amber-100 cursor-pointer"
                    }`}
                  >
                    10 Photos
                  </button>
                </div>
                {compactBlocked && (
                  <span
                    data-testid="a6-compact-unsupported-reason"
                    role="status"
                    className="max-w-[260px] rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold leading-snug text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    {a6CompactSupport.reason}
                  </span>
                )}
              </>
            )}

            {/* Manual Size panel toggle for sheet Width × Height, presets & aspect lock */}
            <button
              type="button"
              aria-expanded={showManualSheetSize}
              onClick={() => setShowManualSheetSize((v) => !v)}
              className={`inline-flex min-h-[30px] sm:min-h-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                showManualSheetSize
                  ? "border-amber-500 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                  : "border-slate-200 bg-slate-50 text-slate-600 hover:border-amber-400 hover:bg-white dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>Paper Size</span>
            </button>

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
                    {primarySheetPhoto?.copies ?? maxAllowedPhotos}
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
                  className={`studio-enter absolute ${
                    sheetSettingsAlign === "left" ? "left-0 right-auto" : "right-0 left-auto"
                  } top-full z-50 mt-1.5 w-[min(320px,calc(100vw-2rem))] max-h-[min(78dvh,680px)] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900 space-y-3`}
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

                  {/* Safe Cut Margin + Cut Line Style (shared geometry gutter) */}
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="sheet-safe-cut-margin-input"
                        className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400"
                      >
                        Safe Cut Margin
                      </label>
                      <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                        <input
                          id="sheet-safe-cut-margin-input"
                          type="number"
                          aria-label="Safe Cut Margin mm"
                          min={safeCutMarginLimits.minMm}
                          max={safeCutMarginLimits.maxMm}
                          step={safeCutMarginLimits.stepMm}
                          value={effectiveSafeCutMarginMm}
                          disabled={!safeCutMarginLimits.supported}
                          aria-invalid={Boolean(safeMarginError)}
                          aria-describedby={
                            safeMarginError ? "sheet-safe-cut-margin-error" : undefined
                          }
                          onChange={(e) => handleSafeCutMarginInput(e.target.value)}
                          className="w-14 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1 py-0.5 text-center font-bold text-slate-800 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-50"
                        />
                        <span className="text-slate-400">mm</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      aria-label="Safe Cut Margin slider"
                      min={safeCutMarginLimits.minMm}
                      max={safeCutMarginLimits.maxMm}
                      step={safeCutMarginLimits.stepMm}
                      value={effectiveSafeCutMarginMm}
                      disabled={!safeCutMarginLimits.supported}
                      onChange={(e) => handleSafeCutMarginSlider(Number(e.target.value))}
                      className="w-full accent-amber-700 cursor-pointer disabled:opacity-50"
                    />
                    <div className="space-y-0.5">
                      <p className="text-[11px] leading-snug text-slate-500 dark:text-zinc-400">
                        Cut lines sit {formatMm(effectiveSafeCutMarginMm, 2)} mm outside the image
                        border ·{" "}
                        <span
                          data-testid="safe-cut-margin-range"
                          className="font-semibold text-slate-600 dark:text-zinc-300"
                        >
                          allowed {formatMm(safeCutMarginLimits.minMm, 2)}–
                          {formatMm(safeCutMarginLimits.maxMm, 2)} mm ({sheetLayoutLabel})
                        </span>
                      </p>
                      {safeMarginError && (
                        <p
                          id="sheet-safe-cut-margin-error"
                          role="alert"
                          data-testid="safe-cut-margin-error"
                          className="text-[11px] font-semibold leading-snug text-red-600 dark:text-red-400"
                        >
                          {safeMarginError}
                        </p>
                      )}
                      {!safeCutMarginLimits.supported && safeCutMarginLimits.reason && (
                        <p
                          data-testid="safe-cut-margin-unsupported"
                          role="alert"
                          className="text-[11px] font-semibold leading-snug text-red-600 dark:text-red-400"
                        >
                          {safeCutMarginLimits.reason}
                        </p>
                      )}
                    </div>
                    {/* Photo Gap control (switches 1 centered line vs 2 separate lines when wide) */}
                    <div className="space-y-1 pt-1.5 border-t border-slate-100 dark:border-zinc-800/80">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="sheet-photo-gap-input"
                          className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300"
                        >
                          Photo Gap
                        </label>
                        <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                          <input
                            id="sheet-photo-gap-input"
                            type="number"
                            aria-label="Photo Gap mm"
                            min={0}
                            max={10}
                            step={0.5}
                            value={gapMm}
                            onChange={(e) => {
                              const next = Number(e.target.value);
                              if (Number.isFinite(next)) {
                                onChangeConfig({ gapMm: Math.max(0, Math.min(10, next)) });
                              }
                            }}
                            className="w-12 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1 py-0.5 text-center font-bold text-slate-800 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                          />
                          <span className="text-slate-400">mm</span>
                        </div>
                      </div>
                      <input
                        type="range"
                        aria-label="Photo Gap slider"
                        min={0}
                        max={10}
                        step={0.5}
                        value={Math.min(10, Math.max(0, gapMm))}
                        onChange={(e) => onChangeConfig({ gapMm: Number(e.target.value) })}
                        className="w-full accent-amber-700 cursor-pointer"
                      />
                      <p className="text-[11px] leading-snug text-slate-500 dark:text-zinc-400">
                        {layout.cutGapMm >= 2.5 - 1e-6
                          ? `Wide gap (${formatMm(layout.cutGapMm, 2)} mm between cut lines) → 2 separate lines`
                          : "Regular gap → 1 single centered line between photos"}
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                        Cut Line Style
                      </span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="color"
                          aria-label="Cut line color"
                          value={
                            /^#[0-9a-fA-F]{6}$/.test(cutLineColor)
                              ? cutLineColor
                              : DEFAULT_CUT_LINE_COLOR
                          }
                          onChange={(e) => onChangeConfig({ cutLineColor: e.target.value })}
                          className="h-6 w-7 cursor-pointer rounded border border-slate-200 bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-950"
                        />
                        <select
                          aria-label="Cut line style"
                          value={cutLineStyle}
                          onChange={(e) =>
                            onChangeConfig({
                              cutLineStyle:
                                e.target.value === "dashed" || e.target.value === "solid"
                                  ? e.target.value
                                  : "dotted",
                            })
                          }
                          className="h-6 cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-semibold text-slate-700 outline-none focus:border-amber-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                        >
                          <option value="dotted">Dotted</option>
                          <option value="dashed">Dashed</option>
                          <option value="solid">Solid</option>
                        </select>
                        <select
                          aria-label="Cut line thickness px"
                          value={cutLineThicknessPx}
                          onChange={(e) =>
                            onChangeConfig({
                              cutLineThicknessPx: Math.max(
                                1,
                                Math.min(6, Number(e.target.value) || DEFAULT_CUT_LINE_THICKNESS_PX)
                              ),
                            })
                          }
                          className="h-6 cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-semibold text-slate-700 outline-none focus:border-amber-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                        >
                          <option value={1}>1 px</option>
                          <option value={2}>2 px</option>
                          <option value={3}>3 px</option>
                          <option value={4}>4 px</option>
                        </select>
                      </div>
                    </div>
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

        {/* Manual Size Setup Panel (paper Width × Height, presets, aspect lock, live geometry preview) */}
        {showManualSheetSize && (
          <div className="px-2.5 sm:px-3.5 py-2 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/50 shrink-0">
            <ManualSizeControls
              kind="sheet"
              widthMm={sheetManualWidthMm}
              heightMm={sheetManualHeightMm}
              minWidthMm={50}
              maxWidthMm={420}
              minHeightMm={50}
              maxHeightMm={594}
              presets={SHEET_MANUAL_PRESETS}
              savedPresets={customSheetPresets}
              aspectLocked={manualSheetAspectLocked}
              onToggleAspectLock={() =>
                onChangeConfig({ manualSheetAspectLocked: !manualSheetAspectLocked })
              }
              onChangeDimensions={handleManualSheetDimensions}
              onSelectPreset={handleSelectSheetPreset}
              onSavePreset={handleSaveSheetPreset}
              onReset={handleResetManualSheet}
              widthInputAriaLabel="Custom paper width mm"
              heightInputAriaLabel="Custom paper height mm"
              testIdPrefix="sheet"
              compact
              livePreview={
                <span data-testid="manual-sheet-live-preview-text">
                  Paper {formatMm(manualSheetPreviewLayout.paperWidthMm, 1)} ×{" "}
                  {formatMm(manualSheetPreviewLayout.paperHeightMm, 1)} mm · Scissors Cut{" "}
                  {formatMm(manualSheetPreviewLayout.cutSize.widthMm)} ×{" "}
                  {formatMm(manualSheetPreviewLayout.cutSize.heightMm)} mm · Grid{" "}
                  {manualSheetPreviewLayout.cols}×{manualSheetPreviewLayout.rows} (
                  {manualSheetPreviewLayout.maxAllowedPhotos} photo capacity)
                </span>
              }
            />
          </div>
        )}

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
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span data-testid="sheet-image-size" className="font-semibold text-slate-700 dark:text-zinc-200">
                Visible Image Size {formatMm(layout.imageSize.widthMm)}×{formatMm(layout.imageSize.heightMm)} mm
              </span>
              <span aria-hidden="true">·</span>
              <span data-testid="sheet-cut-size">
                Final Scissors Cut Size {formatMm(layout.cutSize.widthMm)}×{formatMm(layout.cutSize.heightMm)} mm
              </span>
              <span aria-hidden="true">·</span>
              <span data-testid="sheet-grid">
                Grid Capacity {layout.cols}×{layout.rows} ({layout.maxAllowedPhotos} photos)
              </span>
              <span aria-hidden="true">·</span>
              <span data-testid="sheet-safe-cut-margin">
                Safe Cut Margin {formatMm(layout.safeCutMarginMm, 2)} mm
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

          {/* Cutting guide + live geometry warnings (never silent) */}
          <div className="shrink-0 px-4 pb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-snug">
            {showCuttingLines ? (
              <span
                data-testid="cut-line-guide"
                className="inline-flex items-start gap-1 font-medium text-slate-600 dark:text-zinc-300"
              >
                <Scissors className="mt-px h-3 w-3 shrink-0 text-amber-700 dark:text-amber-400" />
                <span>{getCutLineGuideText(layout, cutLineStyle)}</span>
              </span>
            ) : (
              <span data-testid="cut-line-guide" className="text-slate-500 dark:text-zinc-400">
                Cut lines are OFF — turn Cut ON in Settings to print scissors guides{" "}
                {formatMm(layout.safeCutMarginMm, 2)} mm outside each image.
              </span>
            )}
          </div>
          {(layout.issues.length > 0 || !safeCutMarginLimits.supported) && (
            <div
              role="alert"
              data-testid="sheet-layout-warning"
              className="mx-4 mb-1.5 shrink-0 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
            >
              {layout.issues[0] ||
                safeCutMarginLimits.reason ||
                "This paper, image size and grid cannot fit at the current Safe Cut Margin."}
            </div>
          )}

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
                data-testid="sheet-proof-canvas"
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
          orientation={effectiveOrientation}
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

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./ui/Modal";
import {
  Printer,
  Settings,
  X,
  Check,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  AlertTriangle,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Download,
  Scissors,
  FileText,
  Layers,
  ZoomIn,
  ZoomOut,
  FlipHorizontal2,
} from "lucide-react";
import {
  PAPER_MEDIA_SPECS,
  SHOP_PRINTER_PROFILES,
  buildPrintMediaCssFilter,
  buildPrintRequirementsSummary,
  detectPrinterFamilyProfile,
  getShopPrinterProfile,
  type PrintMediaPresetId,
  type ShopPrinterProfileId,
} from "../utils/printMediaProfiles";
import {
  PAPER_TYPE_QUICK_PILLS,
  PRINT_QUALITY_PILLS,
  UNIVERSAL_FALLBACK_MEDIA_TYPES,
  UNIVERSAL_FALLBACK_PAPER_SOURCES,
  type PaperTypePresetKey,
  type PrintColorMode,
  type PrintDuplexMode,
  type PrintPaperSizeId,
  type PrintQualityPresetKey,
  type PrintScaleMode,
  type ShopPrintPreset,
  type WindowsPrinterInfo,
  generateWindowsPrintBridgeBat,
  getOrCreatePrintBridgeToken,
  hasDriverMediaSupport,
  inferPaperPresetFromMedia,
  matchDriverMediaType,
  matchDriverPaperSizeLabel,
  matchDriverPaperSource,
  matchDriverQualityLabel,
  normalizePrintPaperSizeId,
  openPrinterDriverProperties,
  parsePageRangeIndices,
  pickInitialPrinter,
  resolvePrintDimensionsMm,
} from "../utils/localPrintBridge";

export type PrintPageRangeMode = "all" | "current" | "custom";

export interface PrintStudioSubmitPayload {
  printerName: string;
  paperTypePreset: PaperTypePresetKey;
  driverMediaType: string;
  paperTypeDisplay: string;
  paperSource?: string;
  paperSourceDisplay?: string;
  printQuality: PrintQualityPresetKey;
  colorMode: PrintColorMode;
  copies: number;
  sheetsCount: number;
  collate: boolean;
  pageRangeMode: PrintPageRangeMode;
  pageRangeCustom: string;
  selectedPageIndices: number[];
  duplex: PrintDuplexMode;
  borderless: boolean;
  cutMarks: boolean;
  scaleMode: PrintScaleMode;
  paperSizeId: PrintPaperSizeId;
  paperWidthMm: number;
  paperHeightMm: number;
  orientation: "portrait" | "landscape";
  printerProfileId: ShopPrinterProfileId;
  mirrorHorizontal: boolean;
  rememberDefault: boolean;
}

export interface PrintBrowserFallbackOptions {
  selectedPageIndices: number[];
  sheetsCount: number;
  copies: number;
  collate: boolean;
  duplex: PrintDuplexMode;
  borderless: boolean;
  cutMarks: boolean;
  scaleMode: PrintScaleMode;
  paperSizeId: PrintPaperSizeId;
  orientation: "portrait" | "landscape";
  paperTypePreset: PaperTypePresetKey;
  driverMediaType: string;
  paperSource?: string;
  printerProfileId: ShopPrinterProfileId;
  printerName: string;
  printQuality: PrintQualityPresetKey;
  mirrorHorizontal: boolean;
  rememberDefault: boolean;
}

export interface PrintStudioLayoutChangePayload {
  paperSizeId?: PrintPaperSizeId;
  orientation?: "portrait" | "landscape";
  cutMarks?: boolean;
  borderless?: boolean;
  colorMode?: PrintColorMode;
}

interface PrintStudioModalProps {
  isOpen: boolean;
  bridgeConnected: boolean;
  bridgeBaseUrl: string;
  printers: WindowsPrinterInfo[];
  defaultPrinter: string | null;
  savedPreset: ShopPrintPreset | null;
  sheetPages: Array<{ dataUrl: string; widthMm: number; heightMm: number }>;
  paperShortName: string;
  paperWidthMm: number;
  paperHeightMm: number;
  orientation: "portrait" | "landscape";
  initialColorMode: PrintColorMode;
  initialPaperSizeId?: PrintPaperSizeId;
  initialPaperTypePreset?: PaperTypePresetKey;
  initialCutMarks?: boolean;
  initialBorderless?: boolean;
  initialMirrorHorizontal?: boolean;
  hasBakedCutMarks?: boolean;
  isRegeneratingPages?: boolean;
  totalPhotosCount: number;
  photoSizeLabel: string;
  isSubmitting: boolean;
  errorMessage: string | null;
  onRefreshPrinters: () => Promise<void>;
  onConfirmPrint: (payload: PrintStudioSubmitPayload) => Promise<void>;
  onBrowserPrintFallback: (
    colorMode: PrintColorMode,
    options?: PrintBrowserFallbackOptions
  ) => void;
  onSheetLayoutChange?: (updates: PrintStudioLayoutChangePayload) => void;
  onClose: () => void;
}

type ShopPresetKey = "a6-glossy" | "4x6-photo" | "a4-sheet" | "pvc-card";

const PAPER_PILLS: Array<{ id: Exclude<PrintPaperSizeId, "custom">; label: string }> = [
  { id: "a6", label: "A6" },
  { id: "4x6", label: "4×6" },
  { id: "a4", label: "A4" },
];

const HorizontalMmRuler: React.FC<{
  widthMm: number;
  widthPx: number;
}> = ({ widthMm, widthPx }) => {
  const safeMm = Math.max(20, Math.round(widthMm));
  const pxPerMm = widthPx / safeMm;
  const labelStep = pxPerMm < 0.9 ? 50 : pxPerMm < 1.65 ? 20 : 10;
  const rightSafeMm = Math.max(18, Math.ceil(40 / Math.max(0.35, pxPerMm)));
  const ticks: Array<{ mm: number; left: number; major: boolean; mid: boolean; showLabel: boolean }> = [];
  for (let mm = 0; mm <= safeMm; mm += 2) {
    const isMajor = mm % 10 === 0;
    ticks.push({
      mm,
      left: mm * pxPerMm,
      major: isMajor,
      mid: !isMajor && mm % 5 === 0,
      showLabel: mm % labelStep === 0 && mm <= safeMm - rightSafeMm,
    });
  }

  return (
    <div
      className="relative h-5 shrink-0 select-none bg-slate-200/80 dark:bg-zinc-950 border-b border-slate-300 dark:border-zinc-800 font-mono text-[11px] text-slate-700 dark:text-zinc-300"
      style={{ width: `${widthPx}px` }}
      aria-hidden="true"
    >
      {ticks.map((t) => (
        <div
          key={t.mm}
          className="absolute bottom-0"
          style={{ left: `${t.left}px` }}
        >
          <div
            className={
              t.major
                ? "w-px h-2 bg-slate-500 dark:bg-zinc-500"
                : t.mid
                ? "w-px h-1.5 bg-slate-400 dark:bg-zinc-600"
                : "w-px h-1 bg-slate-300 dark:bg-zinc-700"
            }
          />
          {t.showLabel && (
            <span className="absolute -top-3.5 -translate-x-1/2 leading-none tabular-nums">
              {t.mm}
            </span>
          )}
        </div>
      ))}
      <span className="absolute top-0.5 right-0 text-[11px] font-semibold text-slate-600 dark:text-zinc-400 leading-none tabular-nums">
        {safeMm} mm
      </span>
    </div>
  );
};

const VerticalMmRuler: React.FC<{
  heightMm: number;
  heightPx: number;
}> = ({ heightMm, heightPx }) => {
  const safeMm = Math.max(20, Math.round(heightMm));
  const pxPerMm = heightPx / safeMm;
  const labelStep = pxPerMm < 0.85 ? 50 : pxPerMm < 1.55 ? 20 : 10;
  const bottomSafeMm = Math.max(16, Math.ceil(26 / Math.max(0.35, pxPerMm)));
  const ticks: Array<{ mm: number; top: number; major: boolean; mid: boolean; showLabel: boolean }> = [];
  for (let mm = 0; mm <= safeMm; mm += 2) {
    const isMajor = mm % 10 === 0;
    ticks.push({
      mm,
      top: mm * pxPerMm,
      major: isMajor,
      mid: !isMajor && mm % 5 === 0,
      showLabel: mm > 0 && mm % labelStep === 0 && mm <= safeMm - bottomSafeMm,
    });
  }

  return (
    <div
      className="relative w-6 shrink-0 select-none bg-slate-200/80 dark:bg-zinc-950 border-r border-slate-300 dark:border-zinc-800 font-mono text-[11px] text-slate-700 dark:text-zinc-300"
      style={{ height: `${heightPx}px` }}
      aria-hidden="true"
    >
      {ticks.map((t) => (
        <div
          key={t.mm}
          className="absolute right-0"
          style={{ top: `${t.top}px` }}
        >
          <div
            className={
              t.major
                ? "h-px w-2 bg-slate-500 dark:bg-zinc-500"
                : t.mid
                ? "h-px w-1.5 bg-slate-400 dark:bg-zinc-600"
                : "h-px w-1 bg-slate-300 dark:bg-zinc-700"
            }
          />
          {t.showLabel && (
            <span className="absolute right-2.5 -translate-y-1/2 leading-none tabular-nums">
              {t.mm}
            </span>
          )}
        </div>
      ))}
      <span
        className="absolute bottom-0.5 left-0.5 text-[11px] font-semibold text-slate-600 dark:text-zinc-400 leading-none tabular-nums"
        style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}
      >
        {safeMm} mm
      </span>
    </div>
  );
};

export const PrintStudioModal: React.FC<PrintStudioModalProps> = ({
  isOpen,
  bridgeConnected,
  bridgeBaseUrl,
  printers,
  defaultPrinter,
  savedPreset,
  sheetPages,
  paperShortName,
  paperWidthMm,
  paperHeightMm,
  orientation,
  initialColorMode,
  initialPaperSizeId,
  initialPaperTypePreset,
  initialCutMarks = true,
  initialBorderless = true,
  initialMirrorHorizontal = false,
  hasBakedCutMarks = false,
  isRegeneratingPages = false,
  totalPhotosCount,
  photoSizeLabel,
  isSubmitting,
  errorMessage,
  onRefreshPrinters,
  onConfirmPrint,
  onBrowserPrintFallback,
  onSheetLayoutChange,
  onClose,
}) => {
  const initialPrinter = useMemo(
    () => pickInitialPrinter(printers, defaultPrinter, savedPreset),
    [printers, defaultPrinter, savedPreset]
  );

  const detectedInitialPaperId = useMemo(
    () => initialPaperSizeId ?? normalizePrintPaperSizeId(paperShortName),
    [initialPaperSizeId, paperShortName]
  );

  const [selectedPrinterName, setSelectedPrinterName] = useState<string>(
    () => initialPrinter?.name || ""
  );
  const [selectedPrinterProfileId, setSelectedPrinterProfileId] = useState<ShopPrinterProfileId>(
    () => savedPreset?.printerProfileId || "epson-ecotank"
  );
  const [paperSizeId, setPaperSizeId] = useState<PrintPaperSizeId>(() => detectedInitialPaperId);
  const [localOrientation, setLocalOrientation] = useState<"portrait" | "landscape">(
    () => orientation
  );
  const [paperTypePreset, setPaperTypePreset] = useState<PaperTypePresetKey>(() => {
    const mediaList = initialPrinter?.mediaTypes || [];
    const desired = initialPaperTypePreset || savedPreset?.paperTypePreset || "glossy";
    if (
      mediaList.length > 0 &&
      desired !== "custom" &&
      !hasDriverMediaSupport(desired, mediaList)
    ) {
      const resolved = matchDriverMediaType(desired, mediaList, savedPreset?.driverMediaType);
      const found = mediaList.find((m) => m.name === resolved);
      return inferPaperPresetFromMedia(found?.displayName || resolved);
    }
    return desired;
  });
  const [driverMediaType, setDriverMediaType] = useState<string>(() => {
    const mediaList = initialPrinter?.mediaTypes || [];
    return matchDriverMediaType(
      savedPreset?.paperTypePreset || "glossy",
      mediaList,
      savedPreset?.driverMediaType
    );
  });
  const [paperSource, setPaperSource] = useState<string>(() =>
    matchDriverPaperSource(initialPrinter?.paperSources, savedPreset?.paperSource)
  );
  const [printQuality, setPrintQuality] = useState<PrintQualityPresetKey>(
    () => savedPreset?.printQuality || "best"
  );
  const [colorMode, setColorMode] = useState<PrintColorMode>(() => initialColorMode);
  const [copies, setCopies] = useState<number>(1);
  const [sheetsOverride, setSheetsOverride] = useState<number | null>(null);
  const [collate, setCollate] = useState<boolean>(true);
  const [pageRangeMode, setPageRangeMode] = useState<PrintPageRangeMode>("all");
  const [pageRangeCustom, setPageRangeCustom] = useState<string>("1");
  const [duplex, setDuplex] = useState<PrintDuplexMode>("simplex");
  const [borderless, setBorderless] = useState<boolean>(() => initialBorderless);
  const [cutMarks, setCutMarks] = useState<boolean>(() => initialCutMarks);
  const [mirrorHorizontal, setMirrorHorizontal] = useState<boolean>(
    () => initialMirrorHorizontal
  );
  const [showSafeMargin, setShowSafeMargin] = useState<boolean>(false);
  const [scaleMode, setScaleMode] = useState<PrintScaleMode>(
    () => savedPreset?.scaleMode || "exact100"
  );
  const [rememberDefault, setRememberDefault] = useState<boolean>(true);
  const [showBridgeSetup, setShowBridgeSetup] = useState<boolean>(false);

  const [previewIdx, setPreviewIdx] = useState<number>(0);
  const [previewZoomMode, setPreviewZoomMode] = useState<"fit" | "custom">("fit");
  const [previewZoomPct, setPreviewZoomPct] = useState<number>(100);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const [stageBox, setStageBox] = useState<{ w: number; h: number }>({ w: 540, h: 420 });

  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isOpeningDriver, setIsOpeningDriver] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);

  const wasOpenRef = useRef<boolean>(false);
  const selectedPrinter =
    printers.find((p) => p.name === selectedPrinterName) || initialPrinter || null;

  // Initialize modal controls once each time the dialog opens
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;

    setLocalError(null);
    setMediaNotice(null);
    setPreviewIdx(0);
    setSheetsOverride(null);
    setPageRangeMode("all");
    setPageRangeCustom(sheetPages.length > 1 ? `1-${sheetPages.length}` : "1");
    setColorMode(initialColorMode);
    setPaperSizeId(detectedInitialPaperId);
    setLocalOrientation(orientation);
    setCutMarks(initialCutMarks);
    setBorderless(initialBorderless);
    setMirrorHorizontal(initialMirrorHorizontal);
    setShowBridgeSetup(false);
    const nextOpenPreset = initialPaperTypePreset ?? savedPreset?.paperTypePreset;
    if (nextOpenPreset) {
      setPaperTypePreset(nextOpenPreset);
    }
    const nextOpenProfileId = savedPreset?.printerProfileId || selectedPrinterProfileId;
    if (savedPreset?.printerProfileId) {
      setSelectedPrinterProfileId(savedPreset.printerProfileId);
    }
    // Offline/fallback mode has no Windows driver media list, so "Glossy" etc.
    // from mount-time defaults would not match any option in the profile media select.
    const openPrinter = selectedPrinter || initialPrinter;
    const openUsesDriverMedia = Boolean(
      bridgeConnected && openPrinter && openPrinter.mediaTypes.length > 0
    );
    if (!openUsesDriverMedia) {
      const openProfile =
        bridgeConnected && openPrinter
          ? detectPrinterFamilyProfile(openPrinter.name)
          : getShopPrinterProfile(nextOpenProfileId);
      const openPreset: PrintMediaPresetId =
        nextOpenPreset && nextOpenPreset !== "custom"
          ? nextOpenPreset
          : paperTypePreset === "custom"
          ? "glossy"
          : paperTypePreset;
      setDriverMediaType(openProfile.driverMediaNames[openPreset]);
    }
    if (savedPreset?.scaleMode) {
      setScaleMode(savedPreset.scaleMode);
    }
    setPreviewZoomMode("fit");
    setPreviewZoomPct(100);
  }, [
    isOpen,
    initialColorMode,
    detectedInitialPaperId,
    orientation,
    initialCutMarks,
    initialBorderless,
    initialMirrorHorizontal,
    initialPaperTypePreset,
    savedPreset,
    sheetPages.length,
    selectedPrinter,
    selectedPrinterProfileId,
    bridgeConnected,
    initialPrinter,
    paperTypePreset,
  ]);

  // Sync printer selection when modal opens or printer inventory refreshes
  useEffect(() => {
    if (!isOpen) return;
    if (!selectedPrinterName || !printers.some((p) => p.name === selectedPrinterName)) {
      const next = pickInitialPrinter(printers, defaultPrinter, savedPreset);
      if (next) {
        setSelectedPrinterName(next.name);
        const desired = savedPreset?.paperTypePreset || "glossy";
        const resolvedMedia = matchDriverMediaType(
          desired,
          next.mediaTypes,
          savedPreset?.driverMediaType
        );
        setDriverMediaType(resolvedMedia);
        if (
          next.mediaTypes.length > 0 &&
          desired !== "custom" &&
          !hasDriverMediaSupport(desired, next.mediaTypes)
        ) {
          const found = next.mediaTypes.find((m) => m.name === resolvedMedia);
          setPaperTypePreset(inferPaperPresetFromMedia(found?.displayName || resolvedMedia));
        } else {
          setPaperTypePreset(desired);
        }
        setPaperSource(matchDriverPaperSource(next.paperSources, savedPreset?.paperSource));
      }
    }
  }, [isOpen, printers, defaultPrinter, savedPreset, selectedPrinterName]);

  // Measure left preview stage for exact millimeter ruler & zoom scaling
  useEffect(() => {
    if (!isOpen) return;
    const el = previewStageRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.max(220, el.clientWidth - 20);
      const h = Math.max(180, el.clientHeight - 20);
      setStageBox({ w, h });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isOpen]);

  const activePrinterProfile = useMemo(
    () =>
      bridgeConnected && selectedPrinter
        ? detectPrinterFamilyProfile(selectedPrinter.name)
        : getShopPrinterProfile(selectedPrinterProfileId),
    [bridgeConnected, selectedPrinter, selectedPrinterProfileId]
  );

  const driverMediaTypes = selectedPrinter?.mediaTypes || [];
  const isUsingDriverMedia = bridgeConnected && driverMediaTypes.length > 0;
  const profileFallbackMediaTypes = useMemo(() => {
    const presetOrder: PrintMediaPresetId[] = ["glossy", "matte", "plain", "pvc"];
    const seenNames = new Set<string>();
    const base: Array<{ name: string; displayName: string }> = [];
    for (const mId of presetOrder) {
      const mediaName = activePrinterProfile.driverMediaNames[mId];
      if (!mediaName || seenNames.has(mediaName)) continue;
      seenNames.add(mediaName);
      base.push({
        name: mediaName,
        displayName: `${mediaName} (${PAPER_MEDIA_SPECS[mId].gsmRange})`,
      });
    }
    return base.length > 0 ? base : UNIVERSAL_FALLBACK_MEDIA_TYPES;
  }, [activePrinterProfile]);

  const mediaTypes = isUsingDriverMedia ? driverMediaTypes : profileFallbackMediaTypes;
  const driverPaperSources = selectedPrinter?.paperSources || [];
  const paperSources =
    driverPaperSources.length > 0 ? driverPaperSources : UNIVERSAL_FALLBACK_PAPER_SOURCES;
  const supportsGlossy = isUsingDriverMedia
    ? hasDriverMediaSupport("glossy", driverMediaTypes)
    : activePrinterProfile.availableMedia.includes("glossy");

  const resolvedMediaPresetForFilter: PrintMediaPresetId =
    paperTypePreset === "matte" ||
    paperTypePreset === "plain" ||
    paperTypePreset === "pvc"
      ? paperTypePreset
      : "glossy";

  const livePreviewFilter = useMemo(
    () =>
      buildPrintMediaCssFilter({
        paperTypePreset: resolvedMediaPresetForFilter,
        colorMode,
        printerProfileId: activePrinterProfile.id,
      }),
    [resolvedMediaPresetForFilter, colorMode, activePrinterProfile.id]
  );

  const printRequirements = useMemo(
    () =>
      buildPrintRequirementsSummary({
        printerProfile: activePrinterProfile,
        paperTypePreset: resolvedMediaPresetForFilter,
        borderless,
        mirrorHorizontal,
        colorMode,
      }),
    [activePrinterProfile, resolvedMediaPresetForFilter, borderless, mirrorHorizontal, colorMode]
  );

  const dims = useMemo(
    () =>
      resolvePrintDimensionsMm(
        paperSizeId,
        localOrientation,
        paperWidthMm,
        paperHeightMm
      ),
    [paperSizeId, localOrientation, paperWidthMm, paperHeightMm]
  );

  const effectiveShortName = paperSizeId === "custom" ? paperShortName : dims.shortName;
  const effectiveWidthMm = dims.widthMm;
  const effectiveHeightMm = dims.heightMm;

  const matchedDriverSize = matchDriverPaperSizeLabel(
    effectiveShortName,
    effectiveWidthMm,
    effectiveHeightMm,
    selectedPrinter?.paperSizes
  );
  const matchedDriverQuality = matchDriverQualityLabel(printQuality, selectedPrinter?.qualities);
  const isMonochromeOnlyPrinter = Boolean(
    selectedPrinter?.colorModes &&
      selectedPrinter.colorModes.length > 0 &&
      !selectedPrinter.colorModes.some(
        (c) => /color/i.test(c.name) || /^color$/i.test(c.displayName)
      )
  );

  const selectedMediaDisplay = useMemo(() => {
    const found = mediaTypes.find((m) => m.name === driverMediaType);
    if (found) return found.displayName;
    const pill = PAPER_TYPE_QUICK_PILLS.find((p) => p.id === paperTypePreset);
    return pill?.shortLabel || driverMediaType || "Glossy";
  }, [mediaTypes, driverMediaType, paperTypePreset]);

  const selectedSourceDisplay = useMemo(() => {
    const found = paperSources.find((s) => s.name === paperSource);
    return found?.displayName || activePrinterProfile.recommendedFeedTray;
  }, [paperSources, paperSource, activePrinterProfile.recommendedFeedTray]);

  const shortMediaBadge =
    paperTypePreset === "glossy"
      ? "Glossy"
      : paperTypePreset === "matte"
      ? "Matte"
      : paperTypePreset === "plain"
      ? "Plain"
      : paperTypePreset === "pvc"
      ? "PVC Sheet"
      : selectedMediaDisplay.split(" ")[0] || "Custom";

  const activeShopPreset: ShopPresetKey | null = useMemo(() => {
    if (paperTypePreset === "pvc" && scaleMode === "exact100") {
      return "pvc-card";
    }
    if (
      paperSizeId === "a6" &&
      localOrientation === "landscape" &&
      paperTypePreset === "glossy" &&
      printQuality === "best" &&
      scaleMode === "exact100"
    ) {
      return "a6-glossy";
    }
    if (
      paperSizeId === "4x6" &&
      localOrientation === "landscape" &&
      paperTypePreset === "glossy" &&
      printQuality === "best" &&
      scaleMode === "exact100"
    ) {
      return "4x6-photo";
    }
    if (
      paperSizeId === "a4" &&
      localOrientation === "portrait" &&
      (paperTypePreset === "plain" || paperTypePreset === "matte") &&
      scaleMode === "exact100"
    ) {
      return "a4-sheet";
    }
    return null;
  }, [paperSizeId, localOrientation, paperTypePreset, printQuality, scaleMode]);

  const totalAvailableSheets = Math.max(1, sheetPages.length);
  const safePreviewIdx = Math.min(previewIdx, totalAvailableSheets - 1);

  const selectedPageIndices = useMemo(() => {
    const indices =
      pageRangeMode === "all"
        ? Array.from({ length: totalAvailableSheets }, (_, i) => i)
        : pageRangeMode === "current"
        ? [safePreviewIdx]
        : parsePageRangeIndices(pageRangeCustom, totalAvailableSheets);

    if (sheetsOverride !== null) {
      if (totalAvailableSheets > 1) {
        const clamped = Math.max(1, Math.min(totalAvailableSheets, sheetsOverride));
        return Array.from({ length: clamped }, (_, i) => i);
      }
      // Single generated sheet repeated N times when user bumps Sheets > 1
      return Array.from({ length: Math.max(1, sheetsOverride) }, () => 0);
    }
    return indices;
  }, [pageRangeMode, pageRangeCustom, totalAvailableSheets, safePreviewIdx, sheetsOverride]);

  const sheetsCount = Math.max(1, selectedPageIndices.length);
  const totalPrints = copies * sheetsCount;

  // Compute exact pixel dimensions for sheet + rulers in left pane
  const rulerW = 24;
  const rulerH = 20;
  const availW = Math.max(140, stageBox.w - rulerW - 12);
  const availH = Math.max(120, stageBox.h - rulerH - 12);
  const fitPxPerMm = Math.min(availW / effectiveWidthMm, availH / effectiveHeightMm);
  const basePxPerMm = Math.max(fitPxPerMm, 96 / 25.4);
  const activePxPerMm =
    previewZoomMode === "fit"
      ? fitPxPerMm
      : Math.max(1.2, basePxPerMm * (previewZoomPct / 100));
  const paperPxW = Math.max(80, Math.round(effectiveWidthMm * activePxPerMm));
  const paperPxH = Math.max(80, Math.round(effectiveHeightMm * activePxPerMm));

  if (!isOpen) return null;

  const applyPaperType = (presetId: Exclude<PaperTypePresetKey, "custom">, silent = false) => {
    setMediaNotice(null);
    if (isUsingDriverMedia && !hasDriverMediaSupport(presetId, driverMediaTypes)) {
      const resolved = matchDriverMediaType(presetId, driverMediaTypes);
      const found = driverMediaTypes.find((m) => m.name === resolved);
      const actualDisplay = found?.displayName || resolved;
      setDriverMediaType(resolved);
      setPaperTypePreset(inferPaperPresetFromMedia(actualDisplay));
      if (!silent) {
        setMediaNotice(
          `"${selectedPrinter?.name}" driver does not include ${
            presetId === "glossy"
              ? "Glossy Photo Paper"
              : presetId === "matte"
              ? "Matte Paper"
              : presetId === "pvc"
              ? "PVC / Dragon Sheet"
              : "Plain Paper"
          } — using "${actualDisplay}".`
        );
      }
      return;
    }
    setPaperTypePreset(presetId);
    if (isUsingDriverMedia) {
      setDriverMediaType(matchDriverMediaType(presetId, driverMediaTypes));
    } else {
      setDriverMediaType(activePrinterProfile.driverMediaNames[presetId]);
    }
    const spec = PAPER_MEDIA_SPECS[presetId];
    if (presetId === "pvc") {
      setMirrorHorizontal(true);
      setPrintQuality("best");
    } else if (mirrorHorizontal && !initialMirrorHorizontal) {
      setMirrorHorizontal(false);
    }
    if (presetId === "plain" && printQuality === "best" && !silent) {
      setPrintQuality(spec.recommendedQuality);
    }
  };

  const handleShopPrinterProfileChange = (nextProfileId: ShopPrinterProfileId) => {
    setSelectedPrinterProfileId(nextProfileId);
    setMediaNotice(null);
    const prof = getShopPrinterProfile(nextProfileId);
    setPaperTypePreset(prof.defaultMedia);
    setDriverMediaType(prof.driverMediaNames[prof.defaultMedia]);
    setMirrorHorizontal(prof.defaultMirror);
    setPrintQuality(PAPER_MEDIA_SPECS[prof.defaultMedia].recommendedQuality);
    if (!prof.supportsBorderless) {
      setBorderless(false);
      onSheetLayoutChange?.({ borderless: false });
    }
    if (prof.defaultColorMode === "grayscale" && colorMode !== "grayscale") {
      setColorMode("grayscale");
      onSheetLayoutChange?.({ colorMode: "grayscale" });
    } else if (prof.defaultColorMode === "color" && colorMode !== "color") {
      setColorMode("color");
      onSheetLayoutChange?.({ colorMode: "color" });
    }
  };

  const handleApplyShopPreset = (preset: ShopPresetKey) => {
    setMediaNotice(null);
    setScaleMode("exact100");
    if (preset === "pvc-card") {
      setPaperSizeId("a4");
      setLocalOrientation("portrait");
      setSelectedPrinterProfileId("pvc-dragon");
      setPaperTypePreset("pvc");
      setDriverMediaType(
        isUsingDriverMedia
          ? matchDriverMediaType("pvc", driverMediaTypes)
          : getShopPrinterProfile("pvc-dragon").driverMediaNames.pvc
      );
      setMirrorHorizontal(true);
      setPrintQuality("best");
      setCutMarks(true);
      onSheetLayoutChange?.({ paperSizeId: "a4", orientation: "portrait", cutMarks: true });
    } else if (preset === "a6-glossy") {
      setPaperSizeId("a6");
      setLocalOrientation("landscape");
      applyPaperType("glossy", true);
      setMirrorHorizontal(false);
      setPrintQuality("best");
      onSheetLayoutChange?.({ paperSizeId: "a6", orientation: "landscape" });
    } else if (preset === "4x6-photo") {
      setPaperSizeId("4x6");
      setLocalOrientation("landscape");
      applyPaperType("glossy", true);
      setMirrorHorizontal(false);
      setPrintQuality("best");
      onSheetLayoutChange?.({ paperSizeId: "4x6", orientation: "landscape" });
    } else {
      setPaperSizeId("a4");
      setLocalOrientation("portrait");
      applyPaperType("plain", true);
      setMirrorHorizontal(false);
      setPrintQuality("normal");
      onSheetLayoutChange?.({ paperSizeId: "a4", orientation: "portrait" });
    }
  };

  const handlePaperSizeClick = (nextSize: Exclude<PrintPaperSizeId, "custom">) => {
    const nextOrient =
      nextSize === "a4" ? "portrait" : nextSize === "a6" || nextSize === "4x6" ? "landscape" : localOrientation;
    setPaperSizeId(nextSize);
    setLocalOrientation(nextOrient);
    onSheetLayoutChange?.({ paperSizeId: nextSize, orientation: nextOrient });
  };

  const handleOrientationClick = (nextOrient: "portrait" | "landscape") => {
    setLocalOrientation(nextOrient);
    onSheetLayoutChange?.({ orientation: nextOrient });
  };

  const handleCutMarksToggle = () => {
    const next = !cutMarks;
    setCutMarks(next);
    onSheetLayoutChange?.({ cutMarks: next });
  };

  const handleBorderModeChange = (isBorderless: boolean) => {
    setBorderless(isBorderless);
    onSheetLayoutChange?.({ borderless: isBorderless });
  };

  const handleColorModeChange = (nextColor: PrintColorMode) => {
    setColorMode(nextColor);
    onSheetLayoutChange?.({ colorMode: nextColor });
  };

  const handlePrinterChange = (nextName: string) => {
    setSelectedPrinterName(nextName);
    setLocalError(null);
    setMediaNotice(null);
    const nextPrinter = printers.find((p) => p.name === nextName);
    const nextMediaList = nextPrinter?.mediaTypes || [];
    const targetPreset = paperTypePreset === "custom" ? "glossy" : paperTypePreset;
    const resolved = matchDriverMediaType(targetPreset, nextMediaList);
    setDriverMediaType(resolved);
    if (nextMediaList.length > 0 && !hasDriverMediaSupport(targetPreset, nextMediaList)) {
      const found = nextMediaList.find((m) => m.name === resolved);
      setPaperTypePreset(inferPaperPresetFromMedia(found?.displayName || resolved));
    } else {
      setPaperTypePreset(targetPreset);
    }
    setPaperSource(matchDriverPaperSource(nextPrinter?.paperSources));
  };

  const handleDriverMediaSelect = (value: string) => {
    setMediaNotice(null);
    setDriverMediaType(value);
    const found = mediaTypes.find((m) => m.name === value);
    setPaperTypePreset(inferPaperPresetFromMedia(found?.displayName || value));
  };

  const handleOpenDriverPrefs = async () => {
    if (!selectedPrinter) return;
    setIsOpeningDriver(true);
    setLocalError(null);
    try {
      await openPrinterDriverProperties(bridgeBaseUrl, selectedPrinter.name);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : "Could not open Windows printer preferences."
      );
    } finally {
      setIsOpeningDriver(false);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setLocalError(null);
    try {
      await onRefreshPrinters();
    } finally {
      setIsRefreshing(false);
    }
  };

  const activeError =
    localError ||
    errorMessage ||
    (selectedPrinter?.isPaperOut
      ? `Printer "${selectedPrinter.name}" is out of paper. Load paper and refresh.`
      : selectedPrinter?.isOffline
      ? `Printer "${selectedPrinter.name}" appears offline. Check power/USB/Wi-Fi or use System Dialog.`
      : selectedPrinter?.hasError
      ? `Printer "${selectedPrinter.name}" status: ${selectedPrinter.status}.`
      : null);

  const activePage = sheetPages[safePreviewIdx] || sheetPages[0];
  const orientLabel = localOrientation === "landscape" ? "Landscape" : "Portrait";
  const qualityLabel =
    PRINT_QUALITY_PILLS.find((q) => q.id === printQuality)?.shortLabel || "Best";
  const scaleBadge =
    scaleMode === "exact100"
      ? "100% Exact Scale"
      : scaleMode === "fit"
      ? "Fit to Page"
      : "Shrink to Fit";

  const shortPrinterLabel =
    bridgeConnected && selectedPrinter?.name
      ? selectedPrinter.name.replace(/\s*\([^)]*\)/g, "").slice(0, 28)
      : activePrinterProfile.shortName;

  const handleDownloadBridgeBat = () => {
    const batContent = generateWindowsPrintBridgeBat(getOrCreatePrintBridgeToken());
    const blob = new Blob([batContent], { type: "application/x-bat" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "PhotoPDF_Print_Bridge.bat";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const buildFallbackOptions = (): PrintBrowserFallbackOptions => ({
    selectedPageIndices,
    sheetsCount,
    copies,
    collate,
    duplex,
    borderless,
    cutMarks,
    scaleMode,
    paperSizeId,
    orientation: localOrientation,
    paperTypePreset,
    driverMediaType,
    paperSource,
    printerProfileId: activePrinterProfile.id,
    printerName: bridgeConnected && selectedPrinter ? selectedPrinter.name : activePrinterProfile.name,
    printQuality,
    mirrorHorizontal,
    rememberDefault,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!bridgeConnected || !selectedPrinter) {
      onBrowserPrintFallback(colorMode, buildFallbackOptions());
      return;
    }
    setLocalError(null);
    void onConfirmPrint({
      printerName: selectedPrinter.name,
      printerProfileId: activePrinterProfile.id,
      paperTypePreset,
      driverMediaType,
      paperTypeDisplay: selectedMediaDisplay,
      paperSource,
      paperSourceDisplay: selectedSourceDisplay,
      printQuality,
      colorMode,
      copies,
      sheetsCount,
      collate,
      pageRangeMode,
      pageRangeCustom,
      selectedPageIndices,
      duplex,
      borderless,
      cutMarks,
      scaleMode,
      paperSizeId,
      paperWidthMm: effectiveWidthMm,
      paperHeightMm: effectiveHeightMm,
      orientation: localOrientation,
      mirrorHorizontal,
      rememberDefault,
    });
  };

  const safeMarginInsetX = (activePrinterProfile.safeMarginMm / effectiveWidthMm) * 100;
  const safeMarginInsetY = (activePrinterProfile.safeMarginMm / effectiveHeightMm) * 100;

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      canClose={!isSubmitting}
      labelledBy="print-studio-modal-title"
      initialFocus="panel"
      overlayClassName="items-center justify-center bg-slate-950/75 p-1.5 backdrop-blur-xs sm:p-4"
      panelStyle={{ width: "min(96vw, 1220px)" }}
      panelClassName="mx-auto max-h-[94dvh] flex flex-col rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden text-slate-900 dark:text-zinc-100"
    >
        {/* Top Header Bar */}
        <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-zinc-900 shrink-0">
          <div className="order-1 flex-1 lg:flex-initial flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Printer className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="print-studio-modal-title"
                className="text-sm font-bold tracking-tight text-slate-900 dark:text-white leading-tight truncate"
              >
                Print Studio
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 leading-tight truncate">
                {bridgeConnected
                  ? "• Direct Windows Printing Active"
                  : `• ${activePrinterProfile.shortName} Profile • Ready`}
              </p>
            </div>
          </div>

          {/* Center 1-Click Shop Presets */}
          <div
            className="order-3 lg:order-2 w-full lg:w-auto flex items-center gap-1.5 flex-wrap"
            role="group"
            aria-label="1-Click Shop Presets"
          >
            {(
              [
                { id: "a6-glossy", label: "A6 Glossy" },
                { id: "4x6-photo", label: "4×6 Photo" },
                { id: "a4-sheet", label: "A4 Sheet" },
                { id: "pvc-card", label: "PVC Card" },
              ] as const
            ).map((preset) => {
              const active = activeShopPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleApplyShopPreset(preset.id)}
                  className={`min-h-[44px] sm:min-h-[32px] px-2.5 sm:px-3 rounded-lg border text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 transition-all cursor-pointer ${
                    active
                      ? "bg-amber-700 border-amber-700 text-white shadow-sm"
                      : "bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  {active && <Check className="w-3 h-3 shrink-0" />}
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Close Print Studio"
            className="order-2 lg:order-3 shrink-0 w-11 h-11 lg:w-9 lg:h-9 rounded-full border border-slate-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-800 flex items-center justify-center text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left 52% Live Reactive Print Preview | Right 48% Print Controls */}
        <form
          onSubmit={handleSubmit}
          className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden grid grid-cols-1 lg:grid-cols-[52%_48%]"
        >
          {/* LEFT PANE (52%) */}
          <div className="bg-slate-100 dark:bg-zinc-950 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-zinc-800 flex flex-col min-h-[340px] lg:min-h-0">
            {/* Top Preview Bar */}
            <div className="px-3.5 py-2 border-b border-slate-200/80 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-white/70 dark:bg-zinc-900 shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-zinc-200">
                  Live Print Preview
                </span>
                {isRegeneratingPages && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-700 dark:text-amber-400" />
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  `${effectiveShortName} ${orientLabel}`,
                  scaleBadge,
                  "300 DPI",
                  shortMediaBadge,
                ].map((badge, i) => (
                  <span
                    key={`${i}-${badge}`}
                    className="px-2 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700/80 text-[11px] font-medium font-mono tabular-nums text-slate-700 dark:text-zinc-300"
                  >
                    {badge}
                  </span>
                ))}
              </div>
            </div>

            {/* Grid Stage with Synced Millimeter Rulers */}
            <div
              ref={previewStageRef}
              className="flex-1 min-h-[240px] overflow-auto relative flex items-center justify-center p-2.5"
              style={{
                backgroundImage:
                  "linear-gradient(to right, rgba(148,163,184,0.1) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.1) 1px, transparent 1px)",
                backgroundSize: "18px 18px",
              }}
            >
              <div className="inline-flex flex-col items-start shrink-0">
                {/* Top Ruler Row */}
                <div className="flex items-end">
                  <div
                    className="w-6 h-5 shrink-0 bg-slate-200/80 dark:bg-zinc-950 border-r border-b border-slate-300 dark:border-zinc-800 flex items-center justify-center text-[11px] font-mono text-slate-700 dark:text-zinc-300"
                    aria-hidden="true"
                  >
                    mm
                  </div>
                  <HorizontalMmRuler widthMm={effectiveWidthMm} widthPx={paperPxW} />
                </div>

                {/* Left Ruler + Paper Sheet Row */}
                <div className="flex items-start">
                  <VerticalMmRuler heightMm={effectiveHeightMm} heightPx={paperPxH} />

                  <div
                    data-testid="print-studio-preview-sheet"
                    className="relative bg-white shadow-[0_18px_46px_-10px_rgba(15,23,42,0.45)] dark:shadow-[0_22px_55px_-10px_rgba(0,0,0,0.9)] ring-1 ring-slate-900/15 dark:ring-white/15 overflow-hidden shrink-0 transition-all duration-150"
                    style={{
                      width: `${paperPxW}px`,
                      height: `${paperPxH}px`,
                      padding:
                        scaleMode === "shrink" ||
                        (!borderless || !activePrinterProfile.supportsBorderless)
                          ? `${Math.round(activePrinterProfile.safeMarginMm * activePxPerMm)}px`
                          : "0px",
                    }}
                  >
                    {activePage ? (
                      <img
                        src={activePage.dataUrl}
                        alt={`Sheet preview ${safePreviewIdx + 1}`}
                        className="w-full h-full block object-contain transition-all duration-150"
                        style={{
                          filter: livePreviewFilter,
                          transform: mirrorHorizontal ? "scaleX(-1)" : undefined,
                        }}
                      />
                    ) : null}

                    {/* Live 2px Exterior Corner Cut Marks overlay when Cut Marks is ON & caller didn't pre-bake them */}
                    {cutMarks && !onSheetLayoutChange && !hasBakedCutMarks && (
                      <>
                        <span className="pointer-events-none absolute top-1 left-1 w-3.5 h-3.5 border-t-2 border-l-2 border-slate-900" aria-hidden="true" />
                        <span className="pointer-events-none absolute top-1 right-1 w-3.5 h-3.5 border-t-2 border-r-2 border-slate-900" aria-hidden="true" />
                        <span className="pointer-events-none absolute bottom-1 left-1 w-3.5 h-3.5 border-b-2 border-l-2 border-slate-900" aria-hidden="true" />
                        <span className="pointer-events-none absolute bottom-1 right-1 w-3.5 h-3.5 border-b-2 border-r-2 border-slate-900" aria-hidden="true" />
                      </>
                    )}

                    {/* Mirror Print active badge */}
                    {mirrorHorizontal && (
                      <span
                        data-testid="print-mirror-active-badge"
                        className="pointer-events-none absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-violet-600/90 text-[11px] font-bold text-white shadow-xs"
                      >
                        MIRRORED (PVC)
                      </span>
                    )}

                    {/* Screen-Only Printer Safe Margin Dashed Guide */}
                    {showSafeMargin && (
                      <div
                        data-testid="print-safe-margin-guide"
                        className="pointer-events-none absolute border border-dashed border-amber-500/85 bg-transparent"
                        style={{
                          left: `${safeMarginInsetX}%`,
                          right: `${safeMarginInsetX}%`,
                          top: `${safeMarginInsetY}%`,
                          bottom: `${safeMarginInsetY}%`,
                        }}
                        aria-hidden="true"
                      >
                        <span className="absolute top-0.5 left-1 px-1 rounded bg-amber-700/95 text-[11px] font-mono font-bold text-white leading-tight">
                          {activePrinterProfile.safeMarginMm}mm Safe Margin
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {sheetPages.length > 1 && (
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/95 dark:bg-[#1E1E1E]/95 border border-slate-300 dark:border-zinc-700 shadow-md text-[11px] font-mono tabular-nums">
                  <button
                    type="button"
                    disabled={safePreviewIdx <= 0}
                    onClick={() => setPreviewIdx((p) => Math.max(0, p - 1))}
                    aria-label="Previous sheet preview"
                    className="inline-flex h-11 w-11 sm:h-6 sm:w-6 items-center justify-center p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-semibold text-slate-800 dark:text-zinc-200">
                    Sheet {safePreviewIdx + 1} / {sheetPages.length}
                  </span>
                  <button
                    type="button"
                    disabled={safePreviewIdx >= sheetPages.length - 1}
                    onClick={() =>
                      setPreviewIdx((p) => Math.min(sheetPages.length - 1, p + 1))
                    }
                    aria-label="Next sheet preview"
                    className="inline-flex h-11 w-11 sm:h-6 sm:w-6 items-center justify-center p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Bottom Preview Toolbar (Single Compact Row) */}
            <div className="px-3 py-2 border-t border-slate-200/80 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setPreviewZoomMode("fit")}
                  aria-pressed={previewZoomMode === "fit"}
                  className={`min-h-[44px] sm:min-h-[24px] px-2 rounded border text-[11px] font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    previewZoomMode === "fit"
                      ? "bg-slate-800 dark:bg-zinc-700 border-slate-700 dark:border-zinc-600 text-white"
                      : "bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  Fit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewZoomMode("custom");
                    setPreviewZoomPct(100);
                  }}
                  aria-pressed={previewZoomMode === "custom" && previewZoomPct === 100}
                  className={`min-h-[44px] sm:min-h-[24px] px-2 rounded border text-[11px] font-mono font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    previewZoomMode === "custom" && previewZoomPct === 100
                      ? "bg-slate-800 dark:bg-zinc-700 border-slate-700 dark:border-zinc-600 text-white"
                      : "bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  100%
                </button>

                <div className="inline-flex items-center gap-1 px-1.5 min-h-[44px] sm:min-h-[24px] rounded border border-slate-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-800">
                  <button
                    type="button"
                    aria-label="Zoom out print preview"
                    onClick={() => {
                      setPreviewZoomMode("custom");
                      setPreviewZoomPct((z) => Math.max(50, z - 15));
                    }}
                    className="inline-flex h-11 w-11 sm:h-7 sm:w-7 items-center justify-center rounded text-slate-700 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    <ZoomOut className="w-3 h-3" />
                  </button>
                  <input
                    type="range"
                    min={50}
                    max={200}
                    step={5}
                    aria-label="Print preview zoom"
                    value={previewZoomMode === "fit" ? 100 : previewZoomPct}
                    onChange={(e) => {
                      setPreviewZoomMode("custom");
                      setPreviewZoomPct(Number(e.target.value));
                    }}
                    className="w-16 accent-amber-600 cursor-pointer h-1"
                  />
                  <button
                    type="button"
                    aria-label="Zoom in print preview"
                    onClick={() => {
                      setPreviewZoomMode("custom");
                      setPreviewZoomPct((z) => Math.min(200, z + 15));
                    }}
                    className="inline-flex h-11 w-11 sm:h-7 sm:w-7 items-center justify-center rounded text-slate-700 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    <ZoomIn className="w-3 h-3" />
                  </button>
                </div>

                <button
                  type="button"
                  aria-pressed={cutMarks}
                  onClick={handleCutMarksToggle}
                  className={`min-h-[44px] sm:min-h-[24px] px-2 rounded border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    cutMarks
                      ? "bg-amber-700 border-amber-700 text-white"
                      : "bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-600 dark:text-zinc-400"
                  }`}
                >
                  <Scissors className="w-3 h-3 shrink-0" />
                  <span>Cut Marks {cutMarks ? "ON" : "OFF"}</span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={showSafeMargin}
                  onClick={() => setShowSafeMargin((s) => !s)}
                  className="inline-flex min-h-[44px] sm:min-h-0 items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-zinc-300 cursor-pointer"
                >
                  <span
                    className={`w-6 h-3.5 rounded-full relative transition-colors ${
                      showSafeMargin
                        ? "bg-amber-700"
                        : "bg-slate-300 dark:bg-zinc-700"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-2.5 h-2.5 rounded-full bg-white transition-transform ${
                        showSafeMargin ? "left-3" : "left-0.5"
                      }`}
                    />
                  </span>
                  <span>Safe Margin</span>
                </button>
              </div>

              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400 ml-auto">
                {effectiveShortName} ({Math.round(effectiveWidthMm)}×{Math.round(effectiveHeightMm)} mm) •{" "}
                {photoSizeLabel} • {totalPhotosCount} Photos ({sheetsCount}{" "}
                {sheetsCount === 1 ? "Sheet" : "Sheets"})
              </span>
            </div>
          </div>

          {/* RIGHT PANE (48%): 6-Section Print Controls */}
          <div className="p-3.5 sm:p-4 bg-white dark:bg-zinc-900 flex flex-col justify-between gap-2.5 overflow-y-auto">
            <div className="space-y-2.5">
              {/* 1. SELECT PC PRINTER */}
              <div className="space-y-1">
                <label
                  htmlFor="print-studio-printer-select"
                  className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400"
                >
                  1. SELECT PC PRINTER
                </label>

                {bridgeConnected && printers.length > 0 ? (
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <select
                        id="print-studio-printer-select"
                        value={selectedPrinter?.name || ""}
                        onChange={(e) => handlePrinterChange(e.target.value)}
                        className="w-full h-9 pl-3 pr-24 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs font-semibold text-slate-900 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-700 cursor-pointer truncate"
                      >
                        {printers.map((p) => (
                          <option key={p.name} value={p.name}>
                            {p.name}
                            {p.isOffline
                              ? " — Offline"
                              : p.isPaperOut
                              ? " — Out of Paper"
                              : ""}
                          </option>
                        ))}
                      </select>

                      {selectedPrinter && (
                        <span
                          className={`pointer-events-none absolute right-6 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-[11px] font-bold ${
                            selectedPrinter.isOffline ||
                            selectedPrinter.isPaperOut ||
                            selectedPrinter.hasError
                              ? "text-red-500"
                              : "text-emerald-500"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              selectedPrinter.isOffline ||
                              selectedPrinter.isPaperOut ||
                              selectedPrinter.hasError
                                ? "bg-red-500"
                                : "bg-emerald-500"
                            }`}
                          />
                          {selectedPrinter.status}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleRefresh()}
                      disabled={isRefreshing || isSubmitting}
                      title="Refresh installed printers"
                      aria-label="Refresh printers"
                      className="h-11 w-11 sm:h-9 sm:w-9 shrink-0 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 flex items-center justify-center cursor-pointer disabled:opacity-40"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleOpenDriverPrefs()}
                      disabled={!selectedPrinter || isOpeningDriver || isSubmitting}
                      title="Open native Windows printer driver preferences"
                      className="min-h-[44px] sm:min-h-[36px] px-3 shrink-0 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-800 dark:text-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    >
                      <Settings className="w-3.5 h-3.5 shrink-0" />
                      <span>Driver Properties</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <select
                        id="print-studio-printer-select"
                        aria-label="Shop Printer Profile"
                        value={selectedPrinterProfileId}
                        onChange={(e) =>
                          handleShopPrinterProfileChange(e.target.value as ShopPrinterProfileId)
                        }
                        className="flex-1 min-w-0 min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs font-semibold text-slate-900 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-700 cursor-pointer truncate"
                      >
                        {SHOP_PRINTER_PROFILES.map((prof) => (
                          <option key={prof.id} value={prof.id}>
                            {prof.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setShowBridgeSetup((v) => !v)}
                        title="Connect Windows USB Print Bridge for silent direct printing"
                        className="min-h-[44px] sm:min-h-[36px] px-2.5 shrink-0 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Settings className="w-3.5 h-3.5 shrink-0" />
                        <span>USB Bridge</span>
                      </button>
                    </div>

                    {showBridgeSetup && (
                      <div className="px-2.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-amber-900 dark:text-amber-200">
                          Optional Windows USB Bridge skips OS dialog for 1-click silent printing.
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleRefresh()}
                            disabled={isRefreshing || isSubmitting}
                            className="min-h-[44px] sm:min-h-[24px] px-2 rounded border border-amber-500/40 bg-white dark:bg-zinc-800 hover:bg-amber-50 dark:hover:bg-zinc-800 text-amber-900 dark:text-amber-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                          >
                            <RefreshCw className={`w-3 h-3 ${isRefreshing ? "animate-spin" : ""}`} />
                            <span>{isRefreshing ? "..." : "Detect"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleDownloadBridgeBat}
                            aria-label="Download Windows Print Bridge (.bat)"
                            className="min-h-[44px] sm:min-h-[24px] px-2.5 rounded bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                          >
                            <Download className="w-3 h-3 shrink-0" />
                            <span>Setup .bat</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 2. PAPER SIZE & ORIENTATION */}
              <div className="space-y-1">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  2. PAPER SIZE &amp; ORIENTATION
                </span>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div
                    className="flex items-center gap-1.5"
                    role="group"
                    aria-label="Paper Size"
                  >
                    {PAPER_PILLS.map((pill) => {
                      const active = paperSizeId === pill.id;
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handlePaperSizeClick(pill.id)}
                          className={`min-h-[44px] sm:min-h-[32px] min-w-[54px] px-3 rounded-lg border text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                            active
                              ? "bg-amber-700 border-amber-700 text-white shadow-xs"
                              : "bg-slate-100 dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-800"
                          }`}
                        >
                          {pill.label}
                        </button>
                      );
                    })}
                    {matchedDriverSize && (
                      <span className="hidden xl:inline text-[11px] font-mono text-slate-600 dark:text-zinc-400 ml-1">
                        ({matchedDriverSize})
                      </span>
                    )}
                  </div>

                  <div
                    className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800"
                    role="group"
                    aria-label="Paper Orientation"
                  >
                    {(["landscape", "portrait"] as const).map((orient) => {
                      const active = localOrientation === orient;
                      return (
                        <button
                          key={orient}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleOrientationClick(orient)}
                          className={`min-h-[44px] sm:min-h-[28px] px-3 rounded-md text-xs font-semibold capitalize transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                            active
                              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                          }`}
                        >
                          {orient === "landscape" ? "Landscape" : "Portrait"}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 3. PAPER TYPE (DRIVER PROFILE) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="print-studio-media-select"
                  className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400"
                >
                  3. PAPER TYPE (DRIVER PROFILE)
                </label>

                <div
                  className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
                  role="group"
                  aria-label="Paper Type Quick Presets"
                >
                  {PAPER_TYPE_QUICK_PILLS.map((pill) => {
                    const active = paperTypePreset === pill.id;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => applyPaperType(pill.id)}
                        className={`min-h-[44px] sm:min-h-[32px] px-2 rounded-lg border text-[11.5px] font-bold flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                          active
                            ? "bg-amber-700 border-amber-700 text-white shadow-xs"
                            : "bg-slate-100 dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-800"
                        }`}
                      >
                        <span className="truncate">{pill.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <FileText className="pointer-events-none w-3.5 h-3.5 text-slate-600 dark:text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <select
                      id="print-studio-media-select"
                      value={driverMediaType}
                      onChange={(e) => handleDriverMediaSelect(e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-[36px] pl-8 pr-6 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs font-medium text-slate-800 dark:text-zinc-200 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-700 cursor-pointer truncate"
                    >
                      {mediaTypes.map((m) => (
                        <option key={m.name} value={m.name}>
                          {m.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    aria-pressed={mirrorHorizontal}
                    onClick={() => setMirrorHorizontal((v) => !v)}
                    title="Flip sheet horizontally for Inkjet PVC Dragon Sheet heat-lamination"
                    className={`min-h-[44px] sm:min-h-[36px] px-2.5 shrink-0 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                      mirrorHorizontal
                        ? "bg-violet-600 border-violet-600 text-white shadow-xs"
                        : "bg-slate-100 dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-800"
                    }`}
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Mirror {mirrorHorizontal ? "ON" : "OFF"}</span>
                  </button>
                </div>

                {/* Live Printer & Paper Requirements Summary (Real Applied Profile) */}
                <div
                  data-testid="print-requirements-card"
                  className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950 px-2.5 py-2 space-y-1"
                >
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    <span>Paper: <strong className="text-slate-900 dark:text-white">{printRequirements.paperGsm}</strong></span>
                    <span className="text-slate-300 dark:text-zinc-700">•</span>
                    <span>Feed: <strong className="text-slate-900 dark:text-white">{printRequirements.feedTray}</strong></span>
                    <span className="text-slate-300 dark:text-zinc-700">•</span>
                    <span>Margin: <strong className="text-slate-900 dark:text-white">{printRequirements.safeMarginLabel}</strong></span>
                  </div>
                  <div className="flex items-start gap-1.5 text-[11px] leading-snug text-emerald-700 dark:text-emerald-400">
                    <Check className="w-3 h-3 shrink-0 mt-0.5" />
                    <span>
                      <strong>{printRequirements.inkTuningLabel}</strong> — {printRequirements.tip}
                    </span>
                  </div>
                  {mediaNotice && (
                    <p className="text-[11px] leading-snug text-amber-700 dark:text-amber-300">
                      {mediaNotice}
                    </p>
                  )}
                </div>
              </div>

              {/* 4. PRINT QUALITY & TRAY */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    4. PRINT QUALITY &amp; TRAY
                  </span>
                  {matchedDriverQuality && (
                    <span className="text-[11px] font-mono text-slate-600 dark:text-zinc-400">
                      Driver: {matchedDriverQuality}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  <div
                    className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 shrink-0"
                    role="group"
                    aria-label="Print Quality"
                  >
                    {PRINT_QUALITY_PILLS.map((q) => {
                      const active = printQuality === q.id;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setPrintQuality(q.id)}
                          className={`min-h-[44px] sm:min-h-[28px] px-2.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                            active
                              ? "bg-amber-700 text-white shadow-xs"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                          }`}
                        >
                          {q.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="relative flex-1 min-w-[130px]">
                    <Layers className="pointer-events-none w-3.5 h-3.5 text-slate-600 dark:text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <select
                      id="print-studio-source-select"
                      aria-label="Paper Tray"
                      value={paperSource}
                      onChange={(e) => setPaperSource(e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-[32px] pl-8 pr-6 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs font-medium text-slate-800 dark:text-zinc-200 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-700 cursor-pointer truncate"
                    >
                      {paperSources.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* 5. COLOR & COPIES + 6. PRINT OPTIONS & LAYOUT (2-Column Grid) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-0.5">
                {/* 5. COLOR & COPIES */}
                <div className="space-y-2 border-t border-slate-200/80 dark:border-zinc-800 pt-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                      5. COLOR &amp; COPIES
                    </span>
                    {isMonochromeOnlyPrinter && (
                      <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300">Mono</span>
                    )}
                  </div>

                  <div
                    className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800"
                    role="group"
                    aria-label="Print Color Mode"
                  >
                    {(
                      [
                        { id: "color", label: "Color" },
                        { id: "grayscale", label: "B&W (Grayscale)" },
                      ] as const
                    ).map((opt) => {
                      const active = colorMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleColorModeChange(opt.id)}
                          className={`min-h-[44px] sm:min-h-[28px] px-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                            active
                              ? "bg-amber-700 text-white shadow-xs"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600 dark:text-zinc-400 font-medium">Copies</span>
                    <div className="min-h-[44px] sm:min-h-[28px] px-1 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 inline-flex items-center gap-2 min-w-[118px] justify-between">
                      <button
                        type="button"
                        disabled={copies <= 1 || isSubmitting}
                        onClick={() => setCopies((c) => Math.max(1, c - 1))}
                        aria-label="Decrease print copies"
                        className="w-8 h-8 sm:w-5 sm:h-5 rounded bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center text-slate-700 dark:text-zinc-200 disabled:opacity-35 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="font-mono tabular-nums text-[11.5px] font-bold">
                        {copies} {copies === 1 ? "Copy" : "Copies"}
                      </span>
                      <button
                        type="button"
                        disabled={copies >= 99 || isSubmitting}
                        onClick={() => setCopies((c) => Math.min(99, c + 1))}
                        aria-label="Increase print copies"
                        className="w-8 h-8 sm:w-5 sm:h-5 rounded bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center text-slate-700 dark:text-zinc-200 disabled:opacity-35 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600 dark:text-zinc-400 font-medium">Sheets</span>
                    <div className="min-h-[44px] sm:min-h-[28px] px-1 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 inline-flex items-center gap-2 min-w-[118px] justify-between">
                      <button
                        type="button"
                        disabled={sheetsCount <= 1 || isSubmitting}
                        onClick={() => {
                          if (totalAvailableSheets > 1 && pageRangeMode !== "all") {
                            setPageRangeMode("all");
                          }
                          setSheetsOverride(Math.max(1, sheetsCount - 1));
                        }}
                        aria-label="Decrease print sheets"
                        className="w-8 h-8 sm:w-5 sm:h-5 rounded bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center text-slate-700 dark:text-zinc-200 disabled:opacity-35 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="font-mono tabular-nums text-[11.5px] font-bold">
                        {sheetsCount} {sheetsCount === 1 ? "Sheet" : "Sheets"}
                      </span>
                      <button
                        type="button"
                        disabled={
                          (totalAvailableSheets > 1
                            ? sheetsCount >= totalAvailableSheets
                            : sheetsCount >= 99) || isSubmitting
                        }
                        onClick={() => {
                          if (totalAvailableSheets > 1 && pageRangeMode !== "all") {
                            setPageRangeMode("all");
                          }
                          setSheetsOverride(
                            totalAvailableSheets > 1
                              ? Math.min(totalAvailableSheets, sheetsCount + 1)
                              : Math.min(99, sheetsCount + 1)
                          );
                        }}
                        aria-label="Increase print sheets"
                        className="w-8 h-8 sm:w-5 sm:h-5 rounded bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center text-slate-700 dark:text-zinc-200 disabled:opacity-35 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[11.5px]">
                    <span className="text-slate-600 dark:text-zinc-400">
                      Total Prints:{" "}
                      <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                        {totalPrints}
                      </strong>
                    </span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium text-slate-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={collate}
                        onChange={(e) => setCollate(e.target.checked)}
                        className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer"
                      />
                      <span>Collate</span>
                    </label>
                  </div>
                </div>

                {/* 6. PRINT OPTIONS & LAYOUT */}
                <div className="space-y-2 border-t border-slate-200/80 dark:border-zinc-800 pt-2">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    6. PRINT OPTIONS &amp; LAYOUT
                  </span>

                  {/* Page Range */}
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="text-slate-500 dark:text-zinc-400 shrink-0">Page Range</span>
                    <div className="inline-flex items-center gap-1">
                      {(["all", "current"] as const).map((rm) => {
                        const active = pageRangeMode === rm;
                        return (
                          <button
                            key={rm}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setPageRangeMode(rm);
                              setSheetsOverride(null);
                            }}
                            className={`min-h-[44px] sm:min-h-[24px] px-2 rounded border text-[11px] font-semibold capitalize cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                              active
                                ? "bg-slate-800 dark:bg-zinc-800 border-slate-700 dark:border-zinc-600 text-white"
                                : "bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400"
                            }`}
                          >
                            {rm === "all" ? "All" : "Current"}
                          </button>
                        );
                      })}
                      <div className="inline-flex items-center gap-1">
                        <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                          Custom:
                        </span>
                        <input
                          type="text"
                          aria-label="Custom page range"
                          value={pageRangeCustom}
                          onFocus={() => {
                            setPageRangeMode("custom");
                            setSheetsOverride(null);
                          }}
                          onChange={(e) => {
                            setPageRangeMode("custom");
                            setSheetsOverride(null);
                            setPageRangeCustom(e.target.value);
                          }}
                          className={`w-10 h-11 sm:h-6 px-1.5 rounded border text-center font-mono text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                            pageRangeMode === "custom"
                              ? "border-amber-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-white"
                              : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300"
                          }`}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Two-Sided (Duplex) */}
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 dark:text-zinc-400 shrink-0">
                      Two-Sided (Duplex)
                    </span>
                    <div
                      className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800"
                      role="group"
                      aria-label="Two-Sided Duplex"
                    >
                      {(
                        [
                          { id: "simplex", label: "One-Sided" },
                          { id: "duplex", label: "Two-Sided" },
                        ] as const
                      ).map((d) => {
                        const active = duplex === d.id;
                        return (
                          <button
                            key={d.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setDuplex(d.id)}
                            className={`min-h-[44px] sm:min-h-[24px] px-2 rounded text-[11px] font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                              active
                                ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs"
                                : "text-slate-500 dark:text-zinc-400"
                            }`}
                          >
                            {d.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Border */}
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 dark:text-zinc-400 shrink-0">Border</span>
                    <div
                      className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800"
                      role="group"
                      aria-label="Print Border Mode"
                    >
                      {(
                        [
                          { value: true, label: "Borderless" },
                          { value: false, label: "With Border" },
                        ] as const
                      ).map((b) => {
                        const active = borderless === b.value;
                        return (
                          <button
                            key={b.label}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleBorderModeChange(b.value)}
                            className={`min-h-[44px] sm:min-h-[24px] px-2 rounded text-[11px] font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                              active
                                ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs"
                                : "text-slate-500 dark:text-zinc-400"
                            }`}
                          >
                            {b.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Scale / Fit */}
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="text-slate-500 dark:text-zinc-400 shrink-0 whitespace-nowrap">
                      Scale / Fit
                    </span>
                    <div className="relative flex-1 min-w-0">
                      <Lock
                        className={`pointer-events-none w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 ${
                          scaleMode === "exact100"
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-slate-600 dark:text-zinc-400"
                        }`}
                      />
                      <select
                        aria-label="Scale or Fit"
                        value={scaleMode}
                        onChange={(e) => setScaleMode(e.target.value as PrintScaleMode)}
                        className={`w-full min-h-[44px] sm:min-h-[28px] pl-6 pr-5 rounded-lg border text-[11px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer whitespace-nowrap truncate ${
                          scaleMode === "exact100"
                            ? "border-amber-600/50 bg-amber-600/12 text-amber-700 dark:text-amber-400"
                            : "border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-800 dark:text-zinc-200"
                        }`}
                      >
                        <option value="exact100">Exact 100% Scale (Actual Size)</option>
                        <option value="fit">Fit to Page</option>
                        <option value="shrink">Shrink to Printable Area</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Shop Default + Primary Action Row */}
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-zinc-800 shrink-0">
              <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberDefault}
                  onChange={(e) => setRememberDefault(e.target.checked)}
                  className="w-4 h-4 rounded accent-amber-600 cursor-pointer"
                />
                <span className="font-semibold text-slate-800 dark:text-zinc-200 truncate">
                  Remember as My Shop Default{" "}
                  <span className="font-normal text-slate-500 dark:text-zinc-400">
                    ({shortPrinterLabel} • {effectiveShortName} • {shortMediaBadge} • {qualityLabel})
                  </span>
                </span>
              </label>

              {activeError && (
                <div
                  role="alert"
                  className="px-3 py-1.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{activeError}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                <button
                  type="button"
                  disabled={isSubmitting || isRegeneratingPages}
                  onClick={() => onBrowserPrintFallback(colorMode, buildFallbackOptions())}
                  className="min-h-[44px] h-11 px-3.5 rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-200 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-zinc-400 shrink-0" />
                  <span>System Dialog... (Ctrl+Shift+P)</span>
                </button>

                <button
                  type="submit"
                  disabled={isSubmitting || isRegeneratingPages}
                  className="min-h-[44px] h-11 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white text-sm font-bold shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 whitespace-nowrap"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sending to Printer...</span>
                    </>
                  ) : bridgeConnected && selectedPrinter ? (
                    <>
                      <Printer className="w-4 h-4" />
                      <span>
                        Print Now ({sheetsCount} {sheetsCount === 1 ? "Sheet" : "Sheets"},{" "}
                        {copies} {copies === 1 ? "Copy" : "Copies"})
                      </span>
                    </>
                  ) : (
                    <>
                      <Printer className="w-4 h-4" />
                      <span>
                        Print via Browser ({sheetsCount} {sheetsCount === 1 ? "Sheet" : "Sheets"},{" "}
                        {copies} {copies === 1 ? "Copy" : "Copies"})
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </form>
    </Modal>
  );
};

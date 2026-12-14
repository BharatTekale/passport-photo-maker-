/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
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
  Sparkles,
  ExternalLink,
  Download,
} from "lucide-react";
import {
  PAPER_TYPE_QUICK_PILLS,
  PRINT_QUALITY_PILLS,
  UNIVERSAL_FALLBACK_MEDIA_TYPES,
  UNIVERSAL_FALLBACK_PAPER_SOURCES,
  type PaperTypePresetKey,
  type PrintColorMode,
  type PrintQualityPresetKey,
  type ShopPrintPreset,
  type WindowsPrinterInfo,
  generateWindowsPrintBridgeBat,
  hasDriverMediaSupport,
  inferPaperPresetFromMedia,
  matchDriverMediaType,
  matchDriverPaperSizeLabel,
  matchDriverPaperSource,
  matchDriverQualityLabel,
  openPrinterDriverProperties,
  pickInitialPrinter,
} from "../utils/localPrintBridge";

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
  rememberDefault: boolean;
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
  totalPhotosCount: number;
  photoSizeLabel: string;
  isSubmitting: boolean;
  errorMessage: string | null;
  onRefreshPrinters: () => Promise<void>;
  onConfirmPrint: (payload: PrintStudioSubmitPayload) => Promise<void>;
  onBrowserPrintFallback: (colorMode: PrintColorMode) => void;
  onClose: () => void;
}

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
  totalPhotosCount,
  photoSizeLabel,
  isSubmitting,
  errorMessage,
  onRefreshPrinters,
  onConfirmPrint,
  onBrowserPrintFallback,
  onClose,
}) => {
  const initialPrinter = useMemo(
    () => pickInitialPrinter(printers, defaultPrinter, savedPreset),
    [printers, defaultPrinter, savedPreset]
  );

  const [selectedPrinterName, setSelectedPrinterName] = useState<string>(
    () => initialPrinter?.name || ""
  );
  const [paperTypePreset, setPaperTypePreset] = useState<PaperTypePresetKey>(() => {
    const mediaList = initialPrinter?.mediaTypes || [];
    const desired = savedPreset?.paperTypePreset || "glossy";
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
  const [rememberDefault, setRememberDefault] = useState<boolean>(true);
  const [previewIdx, setPreviewIdx] = useState<number>(0);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isOpeningDriver, setIsOpeningDriver] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);

  // Sync printer selection when modal opens or printer inventory refreshes
  useEffect(() => {
    if (!isOpen) return;
    setLocalError(null);
    setMediaNotice(null);
    setPreviewIdx(0);
    setColorMode(initialColorMode);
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
  }, [isOpen, printers, defaultPrinter, savedPreset, initialColorMode, selectedPrinterName]);

  // Escape key closes modal when not actively printing
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, isSubmitting, onClose]);

  const selectedPrinter =
    printers.find((p) => p.name === selectedPrinterName) || initialPrinter || null;
  const driverMediaTypes = selectedPrinter?.mediaTypes || [];
  const isUsingDriverMedia = driverMediaTypes.length > 0;
  const mediaTypes = isUsingDriverMedia ? driverMediaTypes : UNIVERSAL_FALLBACK_MEDIA_TYPES;
  const driverPaperSources = selectedPrinter?.paperSources || [];
  const paperSources =
    driverPaperSources.length > 0 ? driverPaperSources : UNIVERSAL_FALLBACK_PAPER_SOURCES;
  const supportsGlossy = hasDriverMediaSupport("glossy", driverMediaTypes);
  const matchedDriverSize = matchDriverPaperSizeLabel(
    paperShortName,
    paperWidthMm,
    paperHeightMm,
    selectedPrinter?.paperSizes
  );
  const matchedDriverQuality = matchDriverQualityLabel(printQuality, selectedPrinter?.qualities);
  const isMonochromeOnlyPrinter = Boolean(
    selectedPrinter?.colorModes &&
      selectedPrinter.colorModes.length > 0 &&
      !selectedPrinter.colorModes.some((c) => /color/i.test(c.name) || /^color$/i.test(c.displayName))
  );

  const selectedMediaDisplay = useMemo(() => {
    const found = mediaTypes.find((m) => m.name === driverMediaType);
    if (found) return found.displayName;
    const pill = PAPER_TYPE_QUICK_PILLS.find((p) => p.id === paperTypePreset);
    return pill?.shortLabel || driverMediaType || "Glossy";
  }, [mediaTypes, driverMediaType, paperTypePreset]);

  const selectedSourceDisplay = useMemo(() => {
    const found = paperSources.find((s) => s.name === paperSource);
    return found?.displayName || "Auto Select";
  }, [paperSources, paperSource]);

  if (!isOpen) return null;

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

  const handleQuickPaperPill = (presetId: Exclude<PaperTypePresetKey, "custom">) => {
    setMediaNotice(null);
    if (isUsingDriverMedia && !hasDriverMediaSupport(presetId, driverMediaTypes)) {
      const resolved = matchDriverMediaType(presetId, driverMediaTypes);
      const found = driverMediaTypes.find((m) => m.name === resolved);
      const actualDisplay = found?.displayName || resolved;
      setDriverMediaType(resolved);
      setPaperTypePreset(inferPaperPresetFromMedia(actualDisplay));
      setMediaNotice(
        `"${selectedPrinter?.name}" driver does not include ${
          presetId === "glossy" ? "Glossy Photo Paper" : presetId === "matte" ? "Matte Paper" : "Plain Paper"
        } — using "${actualDisplay}". Attach an HP/Canon/Epson Inkjet printer for Glossy options.`
      );
      return;
    }
    setPaperTypePreset(presetId);
    setDriverMediaType(matchDriverMediaType(presetId, driverMediaTypes));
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
      ? `Printer "${selectedPrinter.name}" appears offline. Check power/USB/Wi-Fi or use Browser Print Dialog.`
      : selectedPrinter?.hasError
      ? `Printer "${selectedPrinter.name}" status: ${selectedPrinter.status}.`
      : null);

  const safePreviewIdx = Math.min(previewIdx, Math.max(0, sheetPages.length - 1));
  const activePage = sheetPages[safePreviewIdx] || sheetPages[0];
  const orientLabel = orientation === "landscape" ? "Landscape" : "Portrait";
  const qualityLabel =
    PRINT_QUALITY_PILLS.find((q) => q.id === printQuality)?.shortLabel || "Best";

  const handleDownloadBridgeBat = () => {
    const batContent = generateWindowsPrintBridgeBat();
    const blob = new Blob([batContent], { type: "application/x-bat" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "PhotoPDF_Print_Bridge.bat";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!bridgeConnected || !selectedPrinter) {
      onBrowserPrintFallback(colorMode);
      return;
    }
    setLocalError(null);
    void onConfirmPrint({
      printerName: selectedPrinter.name,
      paperTypePreset,
      driverMediaType,
      paperTypeDisplay: selectedMediaDisplay,
      paperSource,
      paperSourceDisplay: selectedSourceDisplay,
      printQuality,
      colorMode,
      copies,
      rememberDefault,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-studio-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[92dvh] flex flex-col rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden text-slate-900 dark:text-zinc-100">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-3 bg-slate-50/80 dark:bg-zinc-950/70 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Printer className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="print-studio-modal-title"
                className="text-sm sm:text-base font-bold tracking-tight truncate"
              >
                Print Studio — Direct Windows Printer
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                Exact 100% scale · Native driver Paper Type (Glossy/Photo/Matte) &amp; Quality
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Close Print Studio"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 dark:text-zinc-400 hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left Mini Live Preview + Right Driver Controls */}
        <form
          onSubmit={handleSubmit}
          className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 md:grid-cols-12"
        >
          {/* Left Column: Mini Live Sheet Preview */}
          <div className="md:col-span-5 p-4 sm:p-5 bg-slate-100/90 dark:bg-zinc-950 border-b md:border-b-0 md:border-r border-slate-200 dark:border-zinc-800 flex flex-col items-center justify-between gap-3">
            <div className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
              <span>Live Print Proof</span>
              <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {totalPhotosCount} Photos · 300+ DPI
              </span>
            </div>

            <div className="w-full flex-1 flex items-center justify-center py-2">
              {activePage ? (
                <div
                  className="bg-white rounded-sm shadow-[0_18px_42px_-12px_rgba(15,23,42,0.35)] dark:shadow-[0_20px_50px_-12px_rgba(0,0,0,0.9)] ring-1 ring-slate-900/15 dark:ring-white/15 overflow-hidden max-w-full"
                  style={{
                    aspectRatio: `${paperWidthMm} / ${paperHeightMm}`,
                    maxHeight: "260px",
                  }}
                >
                  <img
                    src={activePage.dataUrl}
                    alt={`Sheet preview ${safePreviewIdx + 1}`}
                    className={`w-full h-full object-contain block transition-[filter] duration-150 ${
                      colorMode === "grayscale" ? "grayscale contrast-110" : ""
                    }`}
                  />
                </div>
              ) : null}
            </div>

            <div className="w-full space-y-2">
              {sheetPages.length > 1 && (
                <div className="flex items-center justify-center gap-2 text-[11px] font-mono tabular-nums">
                  <button
                    type="button"
                    disabled={safePreviewIdx <= 0}
                    onClick={() => setPreviewIdx((p) => Math.max(0, p - 1))}
                    className="p-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 disabled:opacity-30 cursor-pointer"
                    aria-label="Previous sheet preview"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-semibold text-slate-700 dark:text-zinc-300">
                    Sheet {safePreviewIdx + 1} / {sheetPages.length}
                  </span>
                  <button
                    type="button"
                    disabled={safePreviewIdx >= sheetPages.length - 1}
                    onClick={() =>
                      setPreviewIdx((p) => Math.min(sheetPages.length - 1, p + 1))
                    }
                    className="p-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 disabled:opacity-30 cursor-pointer"
                    aria-label="Next sheet preview"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 px-3 py-2 space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-500 dark:text-zinc-400">Sheet &amp; Photo</span>
                  <span className="font-semibold text-slate-800 dark:text-zinc-200 font-mono tabular-nums">
                    {paperShortName} ({paperWidthMm}×{paperHeightMm} mm) · {photoSizeLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>Exact 100% Scale · Zero Margin · No Auto-Fit</span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Native Driver Controls */}
          <div className="md:col-span-7 p-4 sm:p-5 space-y-4">
            {/* 1. Printer Dropdown + Driver Properties */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="print-studio-printer-select"
                  className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400"
                >
                  1. Select PC Printer
                </label>
                {bridgeConnected && selectedPrinter ? (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      selectedPrinter.isOffline ||
                      selectedPrinter.isPaperOut ||
                      selectedPrinter.hasError
                        ? "bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-300/60 dark:border-red-800/60"
                        : "bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-300/60 dark:border-emerald-800/60"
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
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-300/60 dark:border-amber-800/60">
                    Bridge Not Connected
                  </span>
                )}
              </div>

              {bridgeConnected && printers.length > 0 ? (
                <div className="flex items-center gap-2">
                  <select
                    id="print-studio-printer-select"
                    value={selectedPrinter?.name || ""}
                    onChange={(e) => handlePrinterChange(e.target.value)}
                    className="flex-1 min-w-0 h-9 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-100 outline-none focus:border-amber-500"
                  >
                    {printers.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                        {p.isDefault ? " (Default)" : ""}
                        {p.isOffline ? " — Offline" : p.isPaperOut ? " — Out of Paper" : ""}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => void handleRefresh()}
                    disabled={isRefreshing || isSubmitting}
                    title="Refresh installed printers and tray status"
                    aria-label="Refresh printers"
                    className="h-9 w-9 shrink-0 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 flex items-center justify-center cursor-pointer disabled:opacity-40"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleOpenDriverPrefs()}
                    disabled={!selectedPrinter || isOpeningDriver || isSubmitting}
                    title="Open full Windows printer driver preferences (HP / Epson / Canon)"
                    className="h-9 px-2.5 shrink-0 rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <Settings className="w-3.5 h-3.5 shrink-0" />
                    <span>Driver Properties</span>
                  </button>
                </div>
              ) : (
                <div className="rounded-xl border border-amber-300/70 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/25 p-3 space-y-2">
                  <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    To auto-detect your HP / Epson / Canon printer and apply{" "}
                    <strong>Glossy / Photo</strong> driver profiles directly from this browser,
                    run the 1-click <strong>Windows Print Bridge</strong> on your PC (Port{" "}
                    <span className="font-mono">3100</span>), or click{" "}
                    <strong>Print via Browser</strong> below.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadBridgeBat}
                      className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      <span>Download Windows Print Bridge (.bat)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRefresh()}
                      disabled={isRefreshing || isSubmitting}
                      className="h-8 px-2.5 rounded-lg border border-amber-500/40 bg-white dark:bg-zinc-900 hover:bg-amber-100/70 dark:hover:bg-zinc-800 text-amber-900 dark:text-amber-200 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <RefreshCw className={`w-3 h-3 ${isRefreshing ? "animate-spin" : ""}`} />
                      <span>{isRefreshing ? "Checking..." : "Retry Connection"}</span>
                    </button>
                  </div>
                  <p className="text-[10px] text-amber-800/90 dark:text-amber-300/90">
                    Or in Chrome&apos;s print dialog press{" "}
                    <kbd className="px-1 py-0.5 rounded bg-amber-200/70 dark:bg-amber-900/60 font-mono">
                      Ctrl+Shift+P
                    </kbd>{" "}
                    (System Dialog → Preferences) to set Paper Type manually.
                  </p>
                </div>
              )}
            </div>

            {/* 2. Paper Type (Required: Glossy / Matte / Plain + Driver Media Dropdown) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="print-studio-media-select"
                  className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400"
                >
                  2. Paper Type (Driver Media Profile)
                </label>
                <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 inline-flex items-center gap-1 shrink-0">
                  <Sparkles className="w-2.5 h-2.5" />
                  {isUsingDriverMedia && !supportsGlossy
                    ? "Laser/Mono driver"
                    : "Glossy recommended"}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Paper Type Quick Presets">
                {PAPER_TYPE_QUICK_PILLS.map((pill) => {
                  const active = paperTypePreset === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleQuickPaperPill(pill.id)}
                      className={`h-8 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        active
                          ? "border-amber-500 bg-amber-600 text-white shadow-xs"
                          : "border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                      }`}
                    >
                      {active && <Check className="w-3 h-3 shrink-0" />}
                      <span className="truncate">{pill.label}</span>
                    </button>
                  );
                })}
              </div>

              <select
                id="print-studio-media-select"
                value={driverMediaType}
                onChange={(e) => handleDriverMediaSelect(e.target.value)}
                className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-medium text-slate-800 dark:text-zinc-200 outline-none focus:border-amber-500"
              >
                {mediaTypes.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.displayName}
                  </option>
                ))}
              </select>

              {(mediaNotice || (isUsingDriverMedia && !supportsGlossy)) && (
                <p className="text-[11px] leading-snug text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 rounded-lg px-2.5 py-1.5">
                  {mediaNotice ||
                    `${selectedPrinter?.name} is a Laser/Mono driver (no Glossy option in driver). On HP Smart Tank, Canon, or Epson photo printers, all Glossy & Photo Paper profiles appear automatically.`}
                </p>
              )}
            </div>

            {/* 3. Paper Source (Tray) + 4. Paper Size & Scale */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="print-studio-source-select"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400"
                >
                  3. Paper Source (Tray)
                </label>
                <select
                  id="print-studio-source-select"
                  value={paperSource}
                  onChange={(e) => setPaperSource(e.target.value)}
                  className="w-full h-[38px] px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-medium text-slate-800 dark:text-zinc-200 outline-none focus:border-amber-500"
                >
                  {paperSources.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                    4. Paper Size &amp; Scale
                  </span>
                  {matchedDriverSize && (
                    <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400 truncate">
                      Driver: {matchedDriverSize}
                    </span>
                  )}
                </div>
                <div className="h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-zinc-200 truncate">
                    {paperShortName} ({paperWidthMm}×{paperHeightMm} mm) · {orientLabel}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold shrink-0">
                    100%
                  </span>
                </div>
              </div>
            </div>

            {/* 5. Print Quality + 6. Color Mode & Copies */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                  5. Print Quality
                </span>
                {matchedDriverQuality && (
                  <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400">
                    Driver: {matchedDriverQuality}
                  </span>
                )}
              </div>
              <div
                className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800"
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
                      className={`py-1.5 px-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? "bg-amber-600 text-white shadow-xs"
                          : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                      }`}
                    >
                      {q.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 6. Color Mode & Copies Stepper */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                    6. Color Mode
                  </span>
                  {isMonochromeOnlyPrinter && (
                    <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400">
                      Mono printer
                    </span>
                  )}
                </div>
                <div
                  className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800"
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
                        onClick={() => setColorMode(opt.id)}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                          active
                            ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                  Copies
                </span>
                <div className="h-[38px] px-2 rounded-xl bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                  <button
                    type="button"
                    disabled={copies <= 1 || isSubmitting}
                    onClick={() => setCopies((c) => Math.max(1, c - 1))}
                    aria-label="Decrease print copies"
                    className="w-7 h-7 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 flex items-center justify-center text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-35 cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-zinc-100">
                    {copies} {copies === 1 ? "Sheet" : "Sheets"}
                  </span>
                  <button
                    type="button"
                    disabled={copies >= 99 || isSubmitting}
                    onClick={() => setCopies((c) => Math.min(99, c + 1))}
                    aria-label="Increase print copies"
                    className="w-7 h-7 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 flex items-center justify-center text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-35 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* 6. Remember as My Shop Default */}
            <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-950/70 border border-slate-200 dark:border-zinc-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberDefault}
                onChange={(e) => setRememberDefault(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded accent-amber-600 cursor-pointer"
              />
              <div className="text-xs leading-snug">
                <span className="font-bold text-slate-800 dark:text-zinc-200 block">
                  Remember as My Shop Default
                </span>
                <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Saves Printer + {selectedMediaDisplay} + {qualityLabel} for 1-click ⚡ Quick Print
                </span>
              </div>
            </label>

            {/* Clear Error Banner */}
            {activeError && (
              <div
                role="alert"
                className="px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{activeError}</span>
              </div>
            )}

            {/* Primary Actions */}
            <div className="pt-1 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => onBrowserPrintFallback(colorMode)}
                className="text-xs font-semibold text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200 inline-flex items-center justify-center gap-1.5 py-2 px-2 cursor-pointer disabled:opacity-40"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Browser Print Dialog</span>
              </button>

              <button
                type="submit"
                disabled={isSubmitting}
                className="py-2.5 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white text-sm font-bold shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50"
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
                      Print Now ({copies > 1 ? `${copies}× ` : ""}100% Scale)
                    </span>
                  </>
                ) : (
                  <>
                    <Printer className="w-4 h-4" />
                    <span>Print via Browser (100% Scale)</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

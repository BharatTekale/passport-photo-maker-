/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Clean, responsive Photo EXIF Metadata & Print Quality Inspector.
 * Supports:
 *  - variant="popover": Compact studio toolbar trigger + anchored inspection card
 *  - variant="inline-print": Pre-print readiness card embedded in Step 4 Print Set Sheet
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Calendar,
  CheckCircle2,
  ChevronDown,
  FileImage,
  HardDrive,
  Info,
  Maximize2,
  Printer,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import {
  GENERAL_PRINT_PRESETS,
  ImageExifMetadata,
  PrintPresetOption,
  PrintQualityAssessment,
  PrintQualityLevel,
  evaluatePrintQuality,
} from "../utils/exifMetadata";
import { PassportSize } from "../types";

interface PhotoMetadataPanelProps {
  metadata: ImageExifMetadata | null;
  intendedWidthMm: number;
  intendedHeightMm: number;
  intendedSizeLabel?: string;
  cropScalePct?: number;
  variant?: "popover" | "inline-print";
  /** Allow switching intended print size inside the inspector (useful in Image Compressor) */
  allowPrintSizeSelect?: boolean;
  /** Optional callback to apply optimal print size in Passport Studio */
  onApplyOptimalSize?: (target: {
    preset?: PassportSize | null;
    widthMm: number;
    heightMm: number;
  }) => void;
}

const QUALITY_STYLES: Record<
  PrintQualityLevel,
  {
    dot: string;
    text: string;
    subtleBg: string;
    border: string;
    bar: string;
    triggerBorder: string;
  }
> = {
  high: {
    dot: "bg-emerald-500",
    text: "text-emerald-700 dark:text-emerald-400",
    subtleBg: "bg-emerald-50/80 dark:bg-emerald-950/30",
    border: "border-emerald-200 dark:border-emerald-900/60",
    bar: "bg-emerald-500",
    triggerBorder: "border-emerald-200/90 dark:border-emerald-900/60",
  },
  medium: {
    dot: "bg-amber-500",
    text: "text-amber-700 dark:text-amber-400",
    subtleBg: "bg-amber-50/80 dark:bg-amber-950/30",
    border: "border-amber-200 dark:border-amber-900/60",
    bar: "bg-amber-500",
    triggerBorder: "border-amber-200/90 dark:border-amber-900/60",
  },
  low: {
    dot: "bg-red-500",
    text: "text-red-700 dark:text-red-400",
    subtleBg: "bg-red-50/85 dark:bg-red-950/35",
    border: "border-red-200 dark:border-red-900/60",
    bar: "bg-red-500",
    triggerBorder: "border-red-300/90 dark:border-red-900/70",
  },
};

function QualityIcon({ level, className }: { level: PrintQualityLevel; className?: string }) {
  if (level === "high") return <CheckCircle2 className={className} />;
  if (level === "medium") return <AlertTriangle className={className} />;
  return <ShieldAlert className={className} />;
}

function getDpiBarPercent(dpi: number): number {
  return Math.max(6, Math.min(100, Math.round((dpi / 320) * 100)));
}

function formatEmbeddedDpi(meta: ImageExifMetadata): string {
  if (!meta.embeddedDpiX) return "Not embedded";
  if (meta.embeddedDpiY && meta.embeddedDpiY !== meta.embeddedDpiX) {
    return `${meta.embeddedDpiX}×${meta.embeddedDpiY} DPI (${meta.dpiSource})`;
  }
  return `${meta.embeddedDpiX} DPI (${meta.dpiSource})`;
}

export const PhotoMetadataPanel: React.FC<PhotoMetadataPanelProps> = ({
  metadata,
  intendedWidthMm,
  intendedHeightMm,
  intendedSizeLabel,
  cropScalePct = 100,
  variant = "popover",
  allowPrintSizeSelect = false,
  onApplyOptimalSize,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [selectedGeneralPreset, setSelectedGeneralPreset] = useState<PrintPresetOption>(
    GENERAL_PRINT_PRESETS[2] // Default 4×6 in for general image compressor inspection
  );
  const containerRef = useRef<HTMLDivElement | null>(null);

  const activeWidthMm = allowPrintSizeSelect ? selectedGeneralPreset.widthMm : intendedWidthMm;
  const activeHeightMm = allowPrintSizeSelect ? selectedGeneralPreset.heightMm : intendedHeightMm;
  const activeSizeLabel = allowPrintSizeSelect
    ? selectedGeneralPreset.label
    : intendedSizeLabel || `${activeWidthMm}×${activeHeightMm} mm`;

  const quality: PrintQualityAssessment | null = useMemo(() => {
    if (!metadata || metadata.width <= 0 || metadata.height <= 0) return null;
    return evaluatePrintQuality(metadata, activeWidthMm, activeHeightMm, cropScalePct);
  }, [metadata, activeWidthMm, activeHeightMm, cropScalePct]);

  // Close popover on click outside or Escape
  useEffect(() => {
    if (variant !== "popover" || !isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [variant, isOpen]);

  if (!metadata || !quality) return null;

  const style = QUALITY_STYLES[quality.level];
  const dpiBarPct = getDpiBarPercent(quality.effectiveDpi);

  // Determine whether an optimal size button makes sense (only if current size is larger than optimal & callback supplied)
  const canApplyOptimal =
    Boolean(onApplyOptimalSize) &&
    quality.level !== "high" &&
    (quality.optimal300WidthMm < quality.intendedWidthMm ||
      quality.optimal300HeightMm < quality.intendedHeightMm);

  const handleApplyOptimal = () => {
    if (!onApplyOptimalSize) return;
    const preset = quality.suggestedPassportPreset;
    // Prefer standard passport preset only if it is smaller than current intended size
    const usePreset =
      preset &&
      preset.widthMm * preset.heightMm < quality.intendedWidthMm * quality.intendedHeightMm
        ? preset
        : null;

    if (usePreset) {
      onApplyOptimalSize({
        preset: usePreset,
        widthMm: usePreset.widthMm,
        heightMm: usePreset.heightMm,
      });
    } else {
      onApplyOptimalSize({
        preset: null,
        widthMm: Math.max(15, quality.optimal300WidthMm),
        heightMm: Math.max(15, quality.optimal300HeightMm),
      });
    }
    setIsOpen(false);
  };

  // =========================================================================
  // VARIANT 1: INLINE PRE-PRINT CARD (Step 4 Print Set Sheet Sidebar)
  // =========================================================================
  if (variant === "inline-print") {
    return (
      <div className={`rounded-xl border ${style.border} ${style.subtleBg} p-2.5 space-y-2`}>
        {/* Top Row: Print Quality Status + Effective DPI */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <QualityIcon level={quality.level} className={`w-3.5 h-3.5 shrink-0 ${style.text}`} />
            <span className={`text-[11px] font-bold truncate ${style.text}`}>
              {quality.headline}
            </span>
          </div>
          <span className={`font-mono tabular-nums text-[11px] font-bold shrink-0 ${style.text}`}>
            {quality.effectiveDpi} DPI
          </span>
        </div>

        {/* Crisp Horizontal DPI Meter */}
        <div className="space-y-1">
          <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-zinc-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
              style={{ width: `${dpiBarPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
            <span>Target: {activeSizeLabel}</span>
            <span>
              {metadata.width}×{metadata.height} px
            </span>
          </div>
        </div>

        {/* Low / Medium Advisory + Optimal Print Size */}
        <div className="text-[11px] leading-snug text-slate-700 dark:text-zinc-300 space-y-1.5">
          <p>{quality.summary}</p>
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/60 dark:border-zinc-800/80 text-[11px]">
            <span className="text-slate-500 dark:text-zinc-400">Optimal sharp size:</span>
            <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-zinc-200">
              up to {quality.optimal300WidthMm}×{quality.optimal300HeightMm} mm
            </span>
          </div>
          {canApplyOptimal && (
            <button
              type="button"
              onClick={handleApplyOptimal}
              className="w-full py-1.5 px-2.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 hover:border-amber-500 text-[11px] font-semibold text-slate-800 dark:text-zinc-100 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                {quality.suggestedPassportPreset &&
                quality.suggestedPassportPreset.widthMm * quality.suggestedPassportPreset.heightMm <
                  quality.intendedWidthMm * quality.intendedHeightMm
                  ? `Switch to ${quality.suggestedPassportPreset.name} (${quality.suggestedPassportPreset.widthMm}×${quality.suggestedPassportPreset.heightMm} mm)`
                  : `Use Optimal Size (${Math.max(15, quality.optimal300WidthMm)}×${Math.max(15, quality.optimal300HeightMm)} mm)`}
              </span>
            </button>
          )}
        </div>

        {/* Collapsible Full EXIF Specs (keeps sidebar clean & zero-scroll) */}
        <div className="pt-1 border-t border-slate-200/60 dark:border-zinc-800/80">
          <button
            type="button"
            onClick={() => setDetailsExpanded((prev) => !prev)}
            className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 cursor-pointer py-0.5"
          >
            <span className="flex items-center gap-1">
              <Info className="w-3 h-3" />
              <span>Photo EXIF &amp; File Details</span>
            </span>
            <ChevronDown
              className={`w-3 h-3 transition-transform ${detailsExpanded ? "rotate-180" : ""}`}
            />
          </button>

          {detailsExpanded && (
            <div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-zinc-800/80 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-zinc-400">Camera</span>
                <span
                  className={`truncate max-w-[175px] font-medium ${
                    metadata.cameraDisplay
                      ? "text-slate-800 dark:text-zinc-200"
                      : "text-slate-500 dark:text-zinc-400 italic"
                  }`}
                  title={metadata.cameraDisplay || "Not embedded"}
                >
                  {metadata.cameraDisplay || "Not embedded"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-zinc-400">Date Taken</span>
                <span
                  className={`font-mono tabular-nums ${
                    metadata.dateTakenFormatted
                      ? "text-slate-800 dark:text-zinc-200"
                      : "text-slate-500 dark:text-zinc-400 italic font-sans"
                  }`}
                >
                  {metadata.dateTakenFormatted || "Not embedded"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-zinc-400">Dimensions</span>
                <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-zinc-200">
                  {metadata.width}×{metadata.height} px ({metadata.megapixels} MP)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-zinc-400">Embedded DPI</span>
                <span
                  className={`font-mono tabular-nums ${
                    metadata.embeddedDpiX
                      ? "text-slate-800 dark:text-zinc-200"
                      : "text-slate-500 dark:text-zinc-400 italic font-sans"
                  }`}
                >
                  {formatEmbeddedDpi(metadata)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-zinc-400">File Size</span>
                <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-zinc-200">
                  {metadata.fileSizeFormatted} · {metadata.formatLabel}
                </span>
              </div>
              {metadata.exposureSummary && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-zinc-400">Exposure</span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-zinc-300">
                    {metadata.exposureSummary}
                  </span>
                </div>
              )}
              {metadata.missingExifReason && (
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 pt-1 leading-snug">
                  {metadata.missingExifReason}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // VARIANT 2: STUDIO HEADER POPOVER TRIGGER + FULL METADATA INSPECTOR CARD
  // =========================================================================
  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        title="Inspect EXIF metadata, DPI, and print quality readiness"
        className={`px-2.5 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          isOpen
            ? "border-amber-600 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
            : `${style.triggerBorder} bg-white dark:bg-zinc-950 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200`
        }`}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
        <span className={style.text}>{quality.label}</span>
        <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">
          ·
        </span>
        <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-zinc-300">
          {quality.effectiveDpi} DPI
        </span>
        <ChevronDown
          className={`w-3 h-3 text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Photo EXIF metadata and print quality details"
          className="absolute right-0 top-full mt-1.5 z-50 w-[330px] sm:w-[372px] max-w-[calc(100vw-24px)] rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-2xl overflow-hidden text-left"
        >
          {/* Card Header */}
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <FileImage className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-xs font-bold text-slate-900 dark:text-zinc-100 truncate">
                  {metadata.fileName}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                  {metadata.formatLabel} · {metadata.fileSizeFormatted} · {metadata.aspectRatioLabel}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close metadata inspector"
              className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-3.5 space-y-3 max-h-[75vh] overflow-y-auto">
            {/* Print Quality Meter Section */}
            <div className={`rounded-xl border ${style.border} ${style.subtleBg} p-3 space-y-2`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <QualityIcon level={quality.level} className={`w-4 h-4 shrink-0 ${style.text}`} />
                  <span className={`text-xs font-bold ${style.text}`}>{quality.headline}</span>
                </div>
                <span className={`font-mono tabular-nums text-xs font-extrabold ${style.text}`}>
                  {quality.effectiveDpi} DPI
                </span>
              </div>

              {/* 3-Zone Visual DPI Progress Bar */}
              <div className="space-y-1">
                <div className="h-1.5 w-full rounded-full bg-slate-200/90 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
                    style={{ width: `${dpiBarPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                  <span>Low &lt;150</span>
                  <span>Medium 150–249</span>
                  <span>High 250+</span>
                </div>
              </div>

              {/* Optional Intended Print Size Selector (for Image Compressor) */}
              {allowPrintSizeSelect ? (
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/60 dark:border-zinc-800/80">
                  <label
                    htmlFor="meta-print-size-select"
                    className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 whitespace-nowrap"
                  >
                    Print Size:
                  </label>
                  <select
                    id="meta-print-size-select"
                    value={selectedGeneralPreset.id}
                    onChange={(e) => {
                      const found = GENERAL_PRINT_PRESETS.find((p) => p.id === e.target.value);
                      if (found) setSelectedGeneralPreset(found);
                    }}
                    className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold text-slate-800 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-amber-500 cursor-pointer"
                  >
                    {GENERAL_PRINT_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/60 dark:border-zinc-800/80">
                  <span className="text-slate-500 dark:text-zinc-400">Intended Print Size</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-zinc-200">
                    {activeSizeLabel}
                  </span>
                </div>
              )}

              <p className="text-[11px] leading-snug text-slate-700 dark:text-zinc-300">
                {quality.summary}
              </p>

              {/* Optimal Print Size Recommendation */}
              <div className="rounded-lg bg-white/80 dark:bg-zinc-900/80 border border-slate-200/80 dark:border-zinc-800 px-2.5 py-2 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-slate-600 dark:text-zinc-400 flex items-center gap-1">
                    <Printer className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                    <span>Optimal Print Size</span>
                  </span>
                  <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-zinc-100">
                    up to {quality.optimal300WidthMm}×{quality.optimal300HeightMm} mm
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                  Sharp 300 DPI limit · Acceptable 200 DPI up to {quality.optimal200WidthMm}×
                  {quality.optimal200HeightMm} mm
                </div>

                {allowPrintSizeSelect &&
                  quality.level === "low" &&
                  quality.suggestedGeneralPreset &&
                  quality.suggestedGeneralPreset.id !== selectedGeneralPreset.id && (
                    <button
                      type="button"
                      onClick={() => setSelectedGeneralPreset(quality.suggestedGeneralPreset!)}
                      className="mt-1 w-full py-1 px-2 rounded-md bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      Check Recommended: {quality.suggestedGeneralPreset.label}
                    </button>
                  )}

                {canApplyOptimal && (
                  <button
                    type="button"
                    onClick={handleApplyOptimal}
                    className="mt-1 w-full py-1.5 px-2.5 rounded-md bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 shrink-0" />
                    <span>
                      {quality.suggestedPassportPreset &&
                      quality.suggestedPassportPreset.widthMm *
                        quality.suggestedPassportPreset.heightMm <
                        quality.intendedWidthMm * quality.intendedHeightMm
                        ? `Apply ${quality.suggestedPassportPreset.name}`
                        : `Apply ${Math.max(15, quality.optimal300WidthMm)}×${Math.max(15, quality.optimal300HeightMm)} mm`}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Clean 2-Column EXIF & File Specification Grid */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Extracted Image Metadata (Read-Only)
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div className="p-2 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                    <Camera className="w-3 h-3 shrink-0" />
                    <span>Camera Model</span>
                  </div>
                  <div
                    className={`mt-0.5 text-[11px] font-semibold truncate ${
                      metadata.cameraDisplay
                        ? "text-slate-900 dark:text-zinc-100"
                        : "text-slate-500 dark:text-zinc-400 italic font-normal"
                    }`}
                    title={metadata.cameraDisplay || "Not embedded in file"}
                  >
                    {metadata.cameraDisplay || "Not embedded"}
                  </div>
                </div>

                <div className="p-2 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                    <Calendar className="w-3 h-3 shrink-0" />
                    <span>Date Taken</span>
                  </div>
                  <div
                    className={`mt-0.5 text-[11px] truncate ${
                      metadata.dateTakenFormatted
                        ? "font-mono tabular-nums font-semibold text-slate-900 dark:text-zinc-100"
                        : "text-slate-500 dark:text-zinc-400 italic"
                    }`}
                    title={metadata.dateTakenFormatted || "Not embedded in file"}
                  >
                    {metadata.dateTakenFormatted || "Not embedded"}
                  </div>
                </div>

                <div className="p-2 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                    <Maximize2 className="w-3 h-3 shrink-0" />
                    <span>Dimensions</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums font-semibold text-slate-900 dark:text-zinc-100">
                    {metadata.width} × {metadata.height} px
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                    {metadata.megapixels} MP
                  </div>
                </div>

                <div className="p-2 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                    <Printer className="w-3 h-3 shrink-0" />
                    <span>Effective Print Res</span>
                  </div>
                  <div className={`mt-0.5 text-[11px] font-mono tabular-nums font-bold ${style.text}`}>
                    {quality.effectiveDpi} DPI
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                    {quality.effectivePxW}×{quality.effectivePxH} crop px
                  </div>
                </div>

                <div className="p-2 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                    <Info className="w-3 h-3 shrink-0" />
                    <span>File DPI (Header)</span>
                  </div>
                  <div
                    className={`mt-0.5 text-[11px] truncate ${
                      metadata.embeddedDpiX
                        ? "font-mono tabular-nums font-semibold text-slate-900 dark:text-zinc-100"
                        : "text-slate-500 dark:text-zinc-400 italic"
                    }`}
                  >
                    {formatEmbeddedDpi(metadata)}
                  </div>
                </div>

                <div className="p-2 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                    <HardDrive className="w-3 h-3 shrink-0" />
                    <span>File Size</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums font-semibold text-slate-900 dark:text-zinc-100">
                    {metadata.fileSizeFormatted}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                    {metadata.formatLabel} · Original intact
                  </div>
                </div>
              </div>

              {metadata.exposureSummary && (
                <div className="px-2.5 py-1.5 rounded-lg border border-slate-200/70 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/40 flex items-center justify-between text-[11px]">
                  <span className="text-slate-500 dark:text-zinc-400 font-medium">
                    Capture Exposure
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-zinc-300">
                    {metadata.exposureSummary}
                  </span>
                </div>
              )}

              {metadata.missingExifReason && (
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-100/70 dark:bg-zinc-800/50 text-[11px] text-slate-600 dark:text-zinc-400 leading-snug flex items-start gap-1.5">
                  <Info className="w-3 h-3 shrink-0 mt-0.5 text-slate-400" />
                  <span>{metadata.missingExifReason}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

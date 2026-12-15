import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import type { PassportSize } from "../../types";
import { PRINT_BG_COLORS } from "../../constants/passportStudio";
import { getStudioBgDisplayName } from "../../utils/dressColor";

type PassportStep = "upload" | "crop" | "bg-clothes" | "adjust" | "print";
type AdvancedTab = "crop" | "bg" | "adjust";

interface QuickReadySidebarProps {
  currentStep: PassportStep;
  selectedSize: PassportSize;
  customSize: { widthMm: number; heightMm: number };
  backgroundColor: string;
  setBackgroundColor: (value: string) => void;
  bgAutoMode: boolean;
  setBgAutoMode: (next: boolean) => void;
  autoBgRemove: boolean;
  setAutoBgRemove: (value: boolean) => void;
  autoHdEnhance: boolean;
  setAutoHdEnhance: (value: boolean) => void;
  borderWidthPx: number;
  setBorderWidthPx: (value: number) => void;
  setBorderColor: (value: string) => void;
  mobileToolsOpen: boolean;
  onHideMobile: () => void;
  onOneClickPrintPreview: () => void;
  isEditingSheetPhoto?: boolean;
  isAiLoading: boolean;
  advancedPanels: {
    crop: ReactNode;
    bg: ReactNode;
    adjust: ReactNode;
  };
  onAdvancedStepChange: (step: "crop" | "bg-clothes" | "adjust") => void;
}

function ToggleSwitch({
  checked,
  onChange,
  label,
  icon,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  icon: ReactNode;
  hint?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
        checked
          ? "border-amber-300/80 bg-amber-50/45 dark:border-amber-800/60 dark:bg-amber-950/20"
          : "border-slate-200 bg-slate-50/70 hover:border-slate-300 dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700"
      }`}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span
          className={`shrink-0 ${
            checked ? "text-amber-600 dark:text-amber-400" : "text-slate-500 dark:text-zinc-400"
          }`}
        >
          {icon}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">
            {label}
          </span>
          {hint && (
            <span className="block truncate text-[10px] text-slate-500 dark:text-zinc-400">
              {hint}
            </span>
          )}
        </span>
      </span>
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? "bg-amber-600" : "bg-slate-300 dark:bg-zinc-700"
        }`}
        aria-hidden="true"
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
            checked ? "translate-x-[19px]" : "translate-x-[3px]"
          }`}
        />
      </span>
    </button>
  );
}

/**
 * Clean 2-step studio sidebar: background colour, auto-cutout and 2px border
 * are the only primary controls. Every manual/advanced tool lives inside the
 * collapsed Advanced Edit accordion so the 1-click CTA stays unmissable.
 */
export function QuickReadySidebar({
  currentStep,
  selectedSize,
  customSize,
  backgroundColor,
  setBackgroundColor,
  bgAutoMode,
  setBgAutoMode,
  autoBgRemove,
  setAutoBgRemove,
  autoHdEnhance,
  setAutoHdEnhance,
  borderWidthPx,
  setBorderWidthPx,
  setBorderColor,
  mobileToolsOpen,
  onHideMobile,
  onOneClickPrintPreview,
  isEditingSheetPhoto = false,
  isAiLoading,
  advancedPanels,
  onAdvancedStepChange,
}: QuickReadySidebarProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedTab, setAdvancedTab] = useState<AdvancedTab>("crop");

  // Keep Advanced Edit tab & drawer aligned when external flows jump straight
  // to Color Adjust (e.g. "Enable Name & Date Strip") or return to Crop.
  useEffect(() => {
    if (currentStep === "bg-clothes") {
      setAdvancedOpen(true);
      setAdvancedTab("bg");
    } else if (currentStep === "adjust") {
      setAdvancedOpen(true);
      setAdvancedTab("adjust");
    } else if (currentStep === "crop") {
      setAdvancedTab("crop");
    }
  }, [currentStep]);

  const widthMm = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
  const heightMm = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;
  const pxW = Math.round((widthMm / 25.4) * 300);
  const pxH = Math.round((heightMm / 25.4) * 300);
  const isPresetColor = PRINT_BG_COLORS.some(
    (color) => color.val.toLowerCase() === backgroundColor.toLowerCase()
  );
  const borderOn = borderWidthPx > 0;

  const selectTab = (tab: AdvancedTab) => {
    setAdvancedTab(tab);
    onAdvancedStepChange(tab === "crop" ? "crop" : tab === "bg" ? "bg-clothes" : "adjust");
  };

  const toggleAdvanced = () => {
    const next = !advancedOpen;
    setAdvancedOpen(next);
    onAdvancedStepChange(
      next ? (advancedTab === "bg" ? "bg-clothes" : advancedTab === "adjust" ? "adjust" : "crop") : "crop"
    );
  };

  return (
    <div
      className={`${
        currentStep === "print" ? "hidden" : mobileToolsOpen ? "flex" : "hidden md:flex"
      } order-2 max-h-[46dvh] shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 md:order-1 md:h-full md:max-h-none md:w-[272px] lg:w-[304px] xl:w-[328px]`}
    >
      {/* Mobile docked header */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-100 bg-slate-50/90 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950/60 md:hidden">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-slate-800 dark:text-zinc-100">
            1. Crop &amp; Ready
          </span>
          <span className="font-mono text-[10.5px] text-slate-500 tabular-nums dark:text-zinc-400">
            {widthMm}×{heightMm} mm
          </span>
        </div>
        <button
          type="button"
          onClick={onHideMobile}
          aria-label="Close tools drawer"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/80 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Fixed headline */}
      <div className="hidden shrink-0 border-b border-slate-100 px-4 pb-3 pt-3.5 dark:border-zinc-800 md:block">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-white">
            1. Crop &amp; Ready
          </h2>
          <span className="font-mono text-[10.5px] font-semibold text-amber-700 tabular-nums dark:text-amber-400">
            300 DPI
          </span>
        </div>
        <p className="mt-1 font-mono text-[10.5px] text-slate-500 tabular-nums dark:text-zinc-400">
          {widthMm}×{heightMm} mm · {pxW}×{pxH} px
        </p>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
        {/* Background Colour */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="h-3.5 w-3.5 shrink-0 rounded-full border border-slate-300 shadow-inner dark:border-zinc-600"
                style={{ backgroundColor }}
              />
              <span className="truncate text-xs font-bold text-slate-800 dark:text-zinc-100">
                Background Color
              </span>
            </div>
            <button
              type="button"
              onClick={() => setBgAutoMode(true)}
              aria-label="Smart Auto background"
              aria-pressed={bgAutoMode}
              title="Automatically choose contrasting Studio Blue or Red from outfit colour"
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[10.5px] font-bold transition-all ${
                bgAutoMode
                  ? "border-amber-500 bg-amber-50 text-amber-800 ring-1 ring-amber-500/20 dark:bg-amber-950/40 dark:text-amber-200"
                  : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-600"
              }`}
            >
              <Sparkles className="h-3 w-3 shrink-0" />
              <span>
                {bgAutoMode ? `Auto (${getStudioBgDisplayName(backgroundColor)})` : "Smart Auto"}
              </span>
            </button>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {PRINT_BG_COLORS.map((color) => {
              const active =
                !bgAutoMode && backgroundColor.toLowerCase() === color.val.toLowerCase();
              return (
                <button
                  key={color.val}
                  type="button"
                  onClick={() => {
                    setBgAutoMode(false);
                    setBackgroundColor(color.val);
                  }}
                  aria-label={`${color.label} background`}
                  aria-pressed={active}
                  className="group flex cursor-pointer flex-col items-center gap-1 rounded-lg py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                >
                  <span
                    className={`relative flex h-9 w-9 items-center justify-center rounded-full border-2 transition-transform ${
                      active
                        ? "scale-105 border-amber-500 ring-2 ring-amber-500/25"
                        : "border-slate-200 group-hover:scale-105 dark:border-zinc-700"
                    }`}
                    style={{ backgroundColor: color.val }}
                  >
                    {active && (
                      <Check
                        className={`h-4 w-4 ${
                          color.val === "#ffffff" || color.val === "#9ca3af"
                            ? "text-slate-900"
                            : "text-white"
                        }`}
                      />
                    )}
                  </span>
                  <span className="text-[10px] font-semibold text-slate-600 dark:text-zinc-400">
                    {color.label}
                  </span>
                </button>
              );
            })}

            {/* Custom colour picker */}
            <label className="group flex cursor-pointer flex-col items-center gap-1 py-0.5">
              <span
                className={`relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border-2 transition-transform ${
                  !bgAutoMode && !isPresetColor
                    ? "scale-105 border-amber-500 ring-2 ring-amber-500/25"
                    : "border-slate-200 group-hover:scale-105 dark:border-zinc-700"
                }`}
                style={{
                  background:
                    "conic-gradient(from 0deg, #ef4444, #f59e0b, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)",
                }}
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[13px] font-bold leading-none text-slate-700 dark:bg-zinc-900 dark:text-zinc-200">
                  +
                </span>
                <input
                  type="color"
                  value={isPresetColor ? "#8b5cf6" : backgroundColor}
                  onChange={(e) => {
                    setBgAutoMode(false);
                    setBackgroundColor(e.target.value);
                  }}
                  aria-label="Pick a custom background colour"
                  className="absolute inset-0 cursor-pointer opacity-0"
                />
              </span>
              <span className="text-[10px] font-semibold text-slate-600 dark:text-zinc-400">
                Custom
              </span>
            </label>
          </div>
        </div>

        {/* Smart toggles */}
        <div className="space-y-2">
          <ToggleSwitch
            checked={autoBgRemove}
            onChange={setAutoBgRemove}
            label="Auto BG Remove"
            hint="Runs automatically on 1-Click Preview"
            icon={<Wand2 className="h-4 w-4" />}
          />
          <ToggleSwitch
            checked={borderOn}
            onChange={(next) => {
              setBorderColor("#000000");
              setBorderWidthPx(next ? 2 : 0);
            }}
            label="2px Black Border"
            hint={borderOn ? "Solid outline around every photo" : "No outline"}
            icon={<span className="block h-4 w-4 rounded-[3px] border-2 border-current" />}
          />
          <ToggleSwitch
            checked={autoHdEnhance}
            onChange={setAutoHdEnhance}
            label="Auto HD Enhance"
            hint={
              autoHdEnhance
                ? "Upscales tight crops (600×771+ px) & sharpens"
                : "Original crop sharpness only"
            }
            icon={<Sparkles className="h-4 w-4" />}
          />
        </div>

        {/* Advanced Edit accordion */}
        <div className="border-t border-slate-100 pt-2 dark:border-zinc-800">
          <button
            type="button"
            onClick={toggleAdvanced}
            aria-expanded={advancedOpen}
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg py-1.5 text-left transition-colors hover:text-amber-700 dark:hover:text-amber-300"
          >
            <span className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-zinc-100">
              <SlidersHorizontal className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>Advanced Edit</span>
            </span>
            <ChevronDown
              className={`h-4 w-4 text-slate-400 transition-transform ${
                advancedOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {advancedOpen && (
            <div className="studio-enter space-y-2.5 pt-2">
              <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-zinc-800 dark:bg-zinc-950">
                {(
                  [
                    { id: "crop" as const, label: "Crop" },
                    { id: "bg" as const, label: "BG Touch-up" },
                    { id: "adjust" as const, label: "Color" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => selectTab(tab.id)}
                    className={`cursor-pointer whitespace-nowrap rounded-lg px-1 py-1.5 text-[10.5px] font-bold transition-colors ${
                      advancedTab === tab.id
                        ? "bg-amber-600 text-white shadow-xs"
                        : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/40">
                {advancedTab === "crop" && advancedPanels.crop}
                {advancedTab === "bg" && advancedPanels.bg}
                {advancedTab === "adjust" && advancedPanels.adjust}
              </div>

              <p className="text-[10px] leading-snug text-slate-500 dark:text-zinc-400">
                Manual brushes, defringe and colour grading run 100% offline.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Primary CTA pinned to the bottom */}
      <div className="shrink-0 border-t border-slate-100 bg-slate-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-900 sm:py-3">
        <button
          type="button"
          onClick={onOneClickPrintPreview}
          disabled={isAiLoading}
          className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-600 px-3 py-2.5 text-[13px] font-bold text-white shadow-xs transition-all hover:bg-amber-700 active:scale-[0.99] disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 dark:focus-within:ring-offset-zinc-900"
        >
          {isAiLoading && <Loader2 className="h-4 w-4 animate-spin" />}
          <span>
            {isAiLoading
              ? isEditingSheetPhoto
                ? "Updating Preview..."
                : "Preparing Preview..."
              : isEditingSheetPhoto
              ? "Update & Return to Preview"
              : "1-Click Print Preview"}
          </span>
          {!isAiLoading && <ArrowRight className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

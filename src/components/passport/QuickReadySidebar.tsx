import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Wand2,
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
      className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 px-2.5 py-2 hover:border-slate-300 dark:hover:border-zinc-700 transition-colors cursor-pointer text-left"
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="text-slate-500 dark:text-zinc-400 shrink-0">{icon}</span>
        <span className="min-w-0">
          <span className="block text-[11.5px] font-semibold text-slate-800 dark:text-zinc-100 truncate">
            {label}
          </span>
          {hint && (
            <span className="block text-[9.5px] text-slate-500 dark:text-zinc-400 truncate">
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
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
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
    onAdvancedStepChange(next ? (advancedTab === "bg" ? "bg-clothes" : advancedTab === "adjust" ? "adjust" : "crop") : "crop");
  };

  return (
    <div
      className={`${
        currentStep === "print" ? "hidden" : mobileToolsOpen ? "flex" : "hidden md:flex"
      } order-2 md:order-1 max-h-[46dvh] md:max-h-none md:w-[268px] lg:w-[300px] xl:w-[324px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
    >
      {/* Mobile docked header */}
      <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
        <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
          1. Crop &amp; Ready
        </span>
        <button
          type="button"
          onClick={onHideMobile}
          className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-zinc-800 text-[10px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-0.5 cursor-pointer"
        >
          <ChevronDown className="w-3 h-3" />
          <span>Hide</span>
        </button>
      </div>

      {/* Fixed headline */}
      <div className="hidden md:block px-3.5 pt-3.5 pb-2.5 border-b border-slate-100 dark:border-zinc-800 shrink-0">
        <h2 className="text-[13px] font-extrabold tracking-tight text-slate-900 dark:text-white">
          STEP 1: CROP &amp; READY
        </h2>
        <p className="text-[10.5px] text-slate-500 dark:text-zinc-400 mt-0.5">
          Crop photo and set basic options
        </p>
        <p className="mt-1 inline-flex items-center gap-1 text-[9.5px] font-semibold text-amber-700 dark:text-amber-400">
          <Check className="w-3 h-3" />
          {widthMm}×{heightMm} mm · 300 DPI print ready
        </p>
      </div>

      <div className="p-3 sm:p-3.5 space-y-3.5 flex-1 overflow-y-auto">
        {/* Background Colour */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-zinc-600 shadow-inner shrink-0"
                style={{ backgroundColor }}
              />
              <span className="text-[11.5px] font-bold text-slate-800 dark:text-zinc-100 truncate">
                Background Color
              </span>
            </div>
            <button
              type="button"
              onClick={() => setBgAutoMode(true)}
              aria-label="Smart Auto background"
              aria-pressed={bgAutoMode}
              title="Automatically choose contrasting Studio Blue or Red from outfit colour"
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-[10px] font-bold border transition-all cursor-pointer shrink-0 ${
                bgAutoMode
                  ? "border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 ring-2 ring-amber-500/20"
                  : "border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-600 dark:text-zinc-400 hover:border-slate-300 dark:hover:border-zinc-600"
              }`}
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>
                {bgAutoMode ? `Auto (${getStudioBgDisplayName(backgroundColor)})` : "Smart Auto"}
              </span>
              {bgAutoMode && (
                <span
                  className="w-2.5 h-2.5 rounded-full border border-white/80 dark:border-zinc-900 shadow-xs shrink-0"
                  style={{ backgroundColor }}
                />
              )}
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
                  className="flex flex-col items-center gap-1 cursor-pointer group"
                >
                  <span
                    className={`relative w-9 h-9 rounded-full border-2 transition-all flex items-center justify-center ${
                      active
                        ? "border-amber-500 ring-2 ring-amber-500/25 scale-105"
                        : "border-slate-200 dark:border-zinc-700 group-hover:scale-105"
                    }`}
                    style={{ backgroundColor: color.val }}
                  >
                    {active && (
                      <Check
                        className={`w-4 h-4 ${
                          color.val === "#ffffff" || color.val === "#9ca3af"
                            ? "text-slate-900"
                            : "text-white"
                        }`}
                      />
                    )}
                  </span>
                  <span className="text-[9.5px] font-semibold text-slate-600 dark:text-zinc-400">
                    {color.label}
                  </span>
                </button>
              );
            })}

            {/* Custom colour picker */}
            <label className="flex flex-col items-center gap-1 cursor-pointer group">
              <span
                className={`relative w-9 h-9 rounded-full border-2 flex items-center justify-center overflow-hidden transition-all ${
                  !bgAutoMode && !isPresetColor
                    ? "border-amber-500 ring-2 ring-amber-500/25 scale-105"
                    : "border-slate-200 dark:border-zinc-700 group-hover:scale-105"
                }`}
                style={{
                  background:
                    "conic-gradient(from 0deg, #ef4444, #f59e0b, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)",
                }}
              >
                <span className="w-5 h-5 rounded-full bg-white dark:bg-zinc-900 flex items-center justify-center text-slate-700 dark:text-zinc-200 text-[13px] font-bold leading-none">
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
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </span>
              <span className="text-[9.5px] font-semibold text-slate-600 dark:text-zinc-400">
                Custom
              </span>
            </label>
          </div>
        </div>

        {/* Smart toggles */}
        <div className="space-y-1.5">
          <ToggleSwitch
            checked={autoBgRemove}
            onChange={setAutoBgRemove}
            label="Auto BG Remove"
            hint="Runs automatically on 1-Click Preview"
            icon={<Wand2 className="w-4 h-4" />}
          />
          <ToggleSwitch
            checked={borderOn}
            onChange={(next) => {
              setBorderColor("#000000");
              setBorderWidthPx(next ? 2 : 0);
            }}
            label="2px Black Border"
            hint={borderOn ? "Solid outline around every photo" : "No outline"}
            icon={<span className="block w-4 h-4 border-2 border-current rounded-[3px]" />}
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
            icon={<Sparkles className="w-4 h-4" />}
          />
        </div>

        {/* Advanced Edit accordion (closed by default) */}
        <div className="pt-1 border-t border-slate-100 dark:border-zinc-800">
          <button
            type="button"
            onClick={toggleAdvanced}
            aria-expanded={advancedOpen}
            className="w-full flex items-center justify-between gap-2 py-1.5 cursor-pointer text-left"
          >
            <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-slate-800 dark:text-zinc-100">
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-600" />
              Advanced Edit
            </span>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 transition-transform ${
                advancedOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {advancedOpen && (
            <div className="pt-1.5 space-y-2">
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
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
                    className={`py-1 px-1 rounded-md text-[10px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                      advancedTab === tab.id
                        ? "bg-amber-700 text-white shadow-xs"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-slate-100 dark:border-zinc-800 bg-white/60 dark:bg-zinc-950/40 p-2">
                {advancedTab === "crop" && advancedPanels.crop}
                {advancedTab === "bg" && advancedPanels.bg}
                {advancedTab === "adjust" && advancedPanels.adjust}
              </div>

              <p className="text-[9.5px] leading-snug text-slate-500 dark:text-zinc-400 flex items-start gap-1">
                <Sparkles className="w-3 h-3 shrink-0 mt-0.5 text-emerald-500" />
                Manual brushes, defringe and colour grading stay 100% offline.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Primary CTA pinned to the bottom */}
      <div className="px-3 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900 shrink-0">
        <button
          type="button"
          onClick={onOneClickPrintPreview}
          disabled={isAiLoading}
          className="w-full py-2.5 px-3 bg-amber-600 hover:bg-amber-500 active:scale-[0.99] disabled:opacity-70 text-white font-bold rounded-xl text-[12.5px] shadow-sm shadow-amber-600/20 flex items-center justify-center gap-1.5 cursor-pointer transition-all"
        >
          {isAiLoading && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>
            {isAiLoading
              ? isEditingSheetPhoto
                ? "Updating Preview..."
                : "Preparing Preview..."
              : isEditingSheetPhoto
              ? "Update & Return to Preview"
              : "1-Click Print Preview"}
          </span>
          {!isAiLoading && <ArrowRight className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

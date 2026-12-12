import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CreditCard,
  Crop,
  FileSignature,
  Grid,
  Keyboard,
  Layers,
  LayoutGrid,
  Minimize2,
  Moon,
  Printer,
  Redo,
  RefreshCcw,
  Search,
  Sliders,
  Sun,
  Undo,
  Wand2,
  X,
} from "lucide-react";
import { PASSPORT_SIZES, type PassportSize, type SheetPhotoItem } from "../types";
import { PhotoMetadataPanel } from "./PhotoMetadataPanel";
import { PWAInstallButton } from "./PWAInstallButton";
import { QuickReprintPopover } from "./QuickReprintPopover";
import type { ImageExifMetadata } from "../utils/exifMetadata";
import type { DraftSummary } from "../utils/draftStorage";
import type { StudioHistoryDescriptor } from "../utils/studioUndoBus";
import type { ThemeMode } from "../hooks/useTheme";

type StudioAppId = "home" | "passport" | "image-studio" | "pdf" | "id-scan" | "compress";
type PassportStep = "upload" | "crop" | "bg-clothes" | "adjust" | "print";

interface StudioHeaderProps {
  activeApp: StudioAppId;
  activeHistory: StudioHistoryDescriptor | null;
  cropScale: number;
  currentStep: PassportStep;
  customSize: { widthMm: number; heightMm: number };
  isPassportEditorActive: boolean;
  selectedSize: PassportSize;
  sheetPhotos: SheetPhotoItem[];
  showToolSwitcherMenu: boolean;
  theme: ThemeMode;
  toolSwitcherRef: RefObject<HTMLDivElement | null>;
  uploadedMetadata: ImageExifMetadata | null;
  getEditorCanvasDataUrl: () => string;
  handleApplyOptimalPrintSize: (target: {
    preset?: PassportSize | null;
    widthMm: number;
    heightMm: number;
  }) => void;
  renderEditorCanvas: () => void;
  resetAll: () => void;
  toggleTheme: () => void;
  setActiveApp: Dispatch<SetStateAction<StudioAppId>>;
  setCurrentStep: Dispatch<SetStateAction<PassportStep>>;
  setCustomSize: Dispatch<SetStateAction<{ widthMm: number; heightMm: number }>>;
  setDismissedRecoveryBar: Dispatch<SetStateAction<boolean>>;
  setFinalProcessedImage: Dispatch<SetStateAction<string>>;
  setSavedDrafts: Dispatch<SetStateAction<DraftSummary[]>>;
  setSelectedSize: Dispatch<SetStateAction<PassportSize>>;
  setShowCommandPalette: Dispatch<SetStateAction<boolean>>;
  setShowShortcutHelp: Dispatch<SetStateAction<boolean>>;
  setShowToolSwitcherMenu: Dispatch<SetStateAction<boolean>>;
}

export function StudioHeader({
  activeApp,
  activeHistory,
  cropScale,
  currentStep,
  customSize,
  isPassportEditorActive,
  selectedSize,
  sheetPhotos,
  showToolSwitcherMenu,
  theme,
  toolSwitcherRef,
  uploadedMetadata,
  getEditorCanvasDataUrl,
  handleApplyOptimalPrintSize,
  renderEditorCanvas,
  resetAll,
  toggleTheme,
  setActiveApp,
  setCurrentStep,
  setCustomSize,
  setDismissedRecoveryBar,
  setFinalProcessedImage,
  setSavedDrafts,
  setSelectedSize,
  setShowCommandPalette,
  setShowShortcutHelp,
  setShowToolSwitcherMenu,
}: StudioHeaderProps) {
  return (
    <>
      {activeApp === "home" ? (
        <header className="bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-b border-slate-200 dark:border-zinc-800 sticky top-0 z-40 shrink-0">
          <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-auto md:h-13 py-2 md:py-0 flex flex-col md:flex-row items-center justify-between gap-2 md:gap-6">
            {/* Zone 1: Brand Wordmark */}
            <div className="flex items-center justify-between w-full md:w-auto gap-3">
              <button
                type="button"
                onClick={() => setActiveApp("home")}
                title="All Tools Home"
                className="flex items-center gap-2 cursor-pointer group rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <div className="bg-gradient-to-tr from-amber-500 to-amber-600 text-white p-1.5 rounded-lg shadow-xs shadow-amber-500/20 group-hover:brightness-105 transition-all">
                  <Printer className="w-4 h-4 stroke-[2.25]" />
                </div>
                <h1 className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap group-hover:text-amber-700 dark:group-hover:text-amber-400 transition-colors">
                  Photo &amp; PDF Studio
                </h1>
              </button>

              {/* Mobile right actions */}
              <div className="flex md:hidden items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowCommandPalette(true)}
                  aria-label="Quick switch tools"
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
                <QuickReprintPopover
                  onWipedAllData={() => {
                    setSavedDrafts([]);
                    setDismissedRecoveryBar(true);
                  }}
                />
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label="Toggle Light or Dark theme"
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 cursor-pointer transition-colors"
                >
                  {theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
                </button>
                <PWAInstallButton />
              </div>
            </div>

            {/* Zone 2: Clean Single-Line All-Tools Navigation Bar (Hidden on mobile where Bottom App Dock takes over) */}
            <nav
              aria-label="Primary studio workspaces"
              className="hidden md:flex items-center gap-1 sm:gap-1.5 w-full md:w-auto overflow-x-auto pb-0.5 md:pb-0"
            >
              {[
                { id: "home" as const, label: "All Tools", icon: LayoutGrid },
                { id: "passport" as const, label: "Passport Photo", icon: Printer },
                { id: "image-studio" as const, label: "AI Studio", icon: Wand2 },
                { id: "pdf" as const, label: "PDF Suite", icon: FileSignature },
                { id: "id-scan" as const, label: "ID & Scan", icon: CreditCard },
                { id: "compress" as const, label: "Compress", icon: Minimize2 },
              ].map((navItem) => {
                const NavIcon = navItem.icon;
                const isActive = activeApp === navItem.id;
                return (
                  <button
                    key={navItem.id}
                    type="button"
                    onClick={() => setActiveApp(navItem.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                      isActive
                        ? "text-amber-700 dark:text-amber-400 bg-amber-50/80 dark:bg-amber-950/35"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/80 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800/70"
                    }`}
                  >
                    <NavIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>{navItem.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: Quick Command, Reprints, Shortcuts, Theme & Install */}
            <div className="hidden md:flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowCommandPalette(true)}
                data-tip="Quick Tool Switcher (Ctrl+K)"
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 text-xs font-medium flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <span className="hidden lg:inline">Quick Jump</span>
                <kbd className="font-mono text-[10px] text-slate-500 dark:text-zinc-400">Ctrl+K</kbd>
              </button>
              <QuickReprintPopover
                onWipedAllData={() => {
                  setSavedDrafts([]);
                  setDismissedRecoveryBar(true);
                }}
              />
              <button
                type="button"
                onClick={() => setShowShortcutHelp(true)}
                data-tip="Keyboard Shortcuts (?)"
                aria-label="Open keyboard shortcuts cheatsheet"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 cursor-pointer transition-colors"
              >
                <Keyboard className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                data-tip={theme === "dark" ? "Light Mode" : "Dark Mode"}
                data-tip-align="right"
                aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 cursor-pointer transition-colors"
              >
                {theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
              </button>
              <PWAInstallButton />
            </div>
          </div>
        </header>
      ) : (
        /* Focused Desktop Studio Title & Command Bar (All-Tools top row hidden while working) */
        <header className="bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-b border-slate-200 dark:border-zinc-800 sticky top-0 z-40 shrink-0">
          {(() => {
            const ACTIVE_TOOL_META: Record<
              Exclude<typeof activeApp, "home">,
              { title: string; subtitle: string; icon: React.ComponentType<{ className?: string }> }
            > = {
              passport: {
                title: "Passport Photo",
                subtitle: "300 DPI Biometric Studio · Auto BG & Print Sheet",
                icon: Printer,
              },
              "image-studio": {
                title: "AI Image Studio",
                subtitle: "Generate & Retouch Studio Graphics",
                icon: Wand2,
              },
              pdf: {
                title: "PDF Suite",
                subtitle: "Edit, Merge, Split, Compress, Lock & Verify e-Aadhaar",
                icon: FileSignature,
              },
              "id-scan": {
                title: "ID & Doc Scanner",
                subtitle: "CR80 PVC Card & Multi-Page A4 Flattener",
                icon: CreditCard,
              },
              compress: {
                title: "Image Compressor",
                subtitle: "Exact MB to KB Optimizer for Govt Portals",
                icon: Minimize2,
              },
            };
            const meta = ACTIVE_TOOL_META[activeApp];
            const ActiveIcon = meta.icon;

            return (
              <div className="max-w-[1440px] mx-auto px-2 sm:px-3.5 h-[44px] flex flex-nowrap items-center justify-between gap-1 lg:gap-2">
                {/* Left: Back to All Tools + Tool Switcher + Universal Top-Navbar Undo/Redo */}
                <div className="flex items-center gap-1 min-w-0 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setShowToolSwitcherMenu(false);
                      setActiveApp("home");
                    }}
                    data-tip="All Tools Home (Alt+H)"
                    data-tip-align="left"
                    aria-label="Close tool and return to All Tools"
                    className="h-7 px-1.5 2xl:px-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-zinc-300 dark:hover:text-white dark:hover:bg-zinc-800 flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                    <span className={isPassportEditorActive ? "hidden 2xl:inline" : "hidden sm:inline"}>
                      All Tools
                    </span>
                  </button>

                  <span className="h-4 w-px bg-slate-200 dark:bg-zinc-800 shrink-0" aria-hidden="true" />

                  <div className="relative" ref={toolSwitcherRef}>
                    <button
                      type="button"
                      onClick={() => setShowToolSwitcherMenu((v) => !v)}
                      aria-expanded={showToolSwitcherMenu}
                      aria-haspopup="menu"
                      data-tip="Switch Studio Tool"
                      data-tip-align="left"
                      className="h-7 px-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    >
                      <span className="p-1 rounded-md bg-amber-700 text-white shrink-0">
                        <ActiveIcon className="w-3 h-3" />
                      </span>
                      <span className={`text-xs font-bold text-slate-900 dark:text-white ${isPassportEditorActive ? "hidden lg:inline" : ""}`}>
                        {meta.title}
                      </span>
                      <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                    </button>

                    {showToolSwitcherMenu && (
                      <div
                        role="menu"
                        className="absolute left-0 top-full mt-1.5 w-60 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl shadow-xl py-1.5 z-50"
                      >
                        <div className="px-3 py-1 text-[10px] font-semibold text-slate-500 dark:text-zinc-400">
                          Switch Workspace
                        </div>
                        {(
                          [
                            { id: "passport", label: "Passport Photo Maker", icon: Printer },
                            { id: "pdf", label: "Complete PDF Suite", icon: FileSignature },
                            { id: "id-scan", label: "ID Card & Doc Scanner", icon: CreditCard },
                            { id: "compress", label: "Image Compressor", icon: Minimize2 },
                            { id: "image-studio", label: "AI Image Studio", icon: Wand2 },
                          ] as const
                        ).map((opt) => {
                          const OptIcon = opt.icon;
                          const isCurrent = activeApp === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setActiveApp(opt.id);
                                setShowToolSwitcherMenu(false);
                              }}
                              className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                isCurrent
                                  ? "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-bold"
                                  : "text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 font-medium"
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <OptIcon className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{opt.label}</span>
                              </span>
                              {isCurrent && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          );
                        })}
                        <div className="my-1 border-t border-slate-100 dark:border-zinc-800" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowToolSwitcherMenu(false);
                            setActiveApp("home");
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2 cursor-pointer transition-colors"
                        >
                          <X className="w-3.5 h-3.5 shrink-0" />
                          <span>Close Tool (All Tools Home)</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Universal Top-Navbar Undo & Redo Buttons (Active Across ALL Studio Tools) */}
                  <span className="h-4 w-px bg-slate-200 dark:bg-zinc-800 shrink-0" aria-hidden="true" />
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => activeHistory?.undo()}
                      disabled={!activeHistory?.canUndo}
                      data-tip={
                        activeHistory?.label
                          ? `Undo ${activeHistory.label} (Ctrl+Z)`
                          : "Undo (Ctrl+Z)"
                      }
                      aria-label="Undo"
                      className={`h-7 w-7 flex items-center justify-center rounded-lg border transition-colors ${
                        activeHistory?.canUndo
                          ? "border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-amber-50 hover:border-amber-400 hover:text-amber-700 dark:bg-zinc-950 dark:hover:bg-amber-950/40 dark:hover:text-amber-300 text-slate-700 dark:text-zinc-200 cursor-pointer"
                          : "border-slate-100 dark:border-zinc-800/60 bg-transparent text-slate-300 dark:text-zinc-700 cursor-not-allowed"
                      }`}
                    >
                      <Undo className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => activeHistory?.redo()}
                      disabled={!activeHistory?.canRedo}
                      data-tip={
                        activeHistory?.label
                          ? `Redo ${activeHistory.label} (Ctrl+Y)`
                          : "Redo (Ctrl+Y)"
                      }
                      aria-label="Redo"
                      className={`h-7 w-7 flex items-center justify-center rounded-lg border transition-colors ${
                        activeHistory?.canRedo
                          ? "border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-amber-50 hover:border-amber-400 hover:text-amber-700 dark:bg-zinc-950 dark:hover:bg-amber-950/40 dark:hover:text-amber-300 text-slate-700 dark:text-zinc-200 cursor-pointer"
                          : "border-slate-100 dark:border-zinc-800/60 bg-transparent text-slate-300 dark:text-zinc-700 cursor-not-allowed"
                      }`}
                    >
                      <Redo className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Center: Desktop Integrated Passport 4-Step Tabs (Hidden on mobile where Bottom App Icon Dock is shown) */}
                {isPassportEditorActive ? (
                  <nav
                    className="hidden md:flex items-center gap-0.5 overflow-x-auto no-scrollbar min-w-0"
                    aria-label="Editor steps"
                  >
                    {[
                      { id: "crop", num: "1", shortLabel: "Crop", medLabel: "Crop", fullLabel: "Crop & Straighten", icon: Crop },
                      { id: "bg-clothes", num: "2", shortLabel: "BG", medLabel: "Background", fullLabel: "Background", icon: Layers },
                      { id: "adjust", num: "3", shortLabel: "Color", medLabel: "Color", fullLabel: "Color Adjust", icon: Sliders },
                      { id: "print", num: "4", shortLabel: "Print", medLabel: "Print Sheet", fullLabel: "Print Sheet", icon: Printer },
                    ].map((step) => {
                      const StepIcon = step.icon;
                      const isCurrent = currentStep === step.id;
                      const isPast =
                        ["crop", "bg-clothes", "adjust", "print"].indexOf(currentStep) >
                        ["crop", "bg-clothes", "adjust", "print"].indexOf(step.id);

                      return (
                        <button
                          key={step.id}
                          type="button"
                          data-tip={`${step.num}. ${step.fullLabel}`}
                          onClick={() => {
                            if (step.id === "print") {
                              renderEditorCanvas();
                              const dataUrl = getEditorCanvasDataUrl();
                              if (dataUrl) setFinalProcessedImage(dataUrl);
                            }
                            setCurrentStep(step.id as any);
                          }}
                          className={`relative flex items-center gap-1 px-2 xl:px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                            isCurrent
                              ? "bg-amber-700 text-white shadow-xs"
                              : isPast
                              ? "text-emerald-700 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800"
                          }`}
                        >
                          <StepIcon className="w-3.5 h-3.5 shrink-0" />
                          <span className="lg:hidden">
                            {step.num}. {step.shortLabel}
                          </span>
                          <span className="hidden lg:inline 2xl:hidden">
                            {step.num}. {step.medLabel}
                          </span>
                          <span className="hidden 2xl:inline">
                            {step.num}. {step.fullLabel}
                          </span>
                        </button>
                      );
                    })}
                  </nav>
                ) : (
                  <p className="hidden lg:block text-xs text-slate-500 dark:text-zinc-400 truncate">
                    {meta.subtitle}
                  </p>
                )}

                {/* Right: Contextual Passport Utilities + Compact Desktop Window Controls + Close Tool (×) */}
                <div className="flex items-center gap-1 lg:gap-1.5 shrink-0">
                  {isPassportEditorActive && (
                    <>
                      <select
                        aria-label="Target Passport Size"
                        value={selectedSize.id}
                        onChange={(e) => {
                          const sz = PASSPORT_SIZES.find((p) => p.id === e.target.value);
                          if (sz) setSelectedSize(sz);
                        }}
                        className="h-7 px-1.5 lg:px-2 border border-slate-200 dark:border-zinc-700 rounded-lg bg-slate-50 dark:bg-zinc-950 text-slate-800 dark:text-zinc-100 text-[11px] font-semibold focus:ring-1 focus:ring-amber-500 focus:outline-none cursor-pointer max-w-[110px] sm:max-w-[130px] lg:max-w-[145px] xl:max-w-[165px] 2xl:max-w-[200px]"
                      >
                        {PASSPORT_SIZES.map((sz) => (
                          <option key={sz.id} value={sz.id}>
                            {sz.name} ({sz.widthMm}×{sz.heightMm}mm)
                          </option>
                        ))}
                      </select>

                      {selectedSize.id === "custom" && (
                        <div className="hidden sm:flex items-center gap-0.5">
                          <input
                            type="number"
                            min={10}
                            max={300}
                            aria-label="Custom width mm"
                            value={customSize.widthMm}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              setCustomSize({
                                ...customSize,
                                widthMm: Number.isFinite(parsed) ? Math.max(10, Math.min(300, parsed)) : 35,
                              });
                            }}
                            className="w-10 h-7 px-1 border border-slate-200 dark:border-zinc-700 rounded-md bg-slate-50 dark:bg-zinc-950 text-[11px] text-center font-mono tabular-nums font-bold outline-none"
                          />
                          <span className="text-[10px] text-slate-400">×</span>
                          <input
                            type="number"
                            min={10}
                            max={300}
                            aria-label="Custom height mm"
                            value={customSize.heightMm}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              setCustomSize({
                                ...customSize,
                                heightMm: Number.isFinite(parsed) ? Math.max(10, Math.min(300, parsed)) : 45,
                              });
                            }}
                            className="w-10 h-7 px-1 border border-slate-200 dark:border-zinc-700 rounded-md bg-slate-50 dark:bg-zinc-950 text-[11px] text-center font-mono tabular-nums font-bold outline-none"
                          />
                        </div>
                      )}

                      {uploadedMetadata && (
                        <div className="hidden lg:block">
                          <PhotoMetadataPanel
                            metadata={uploadedMetadata}
                            intendedWidthMm={
                              selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm
                            }
                            intendedHeightMm={
                              selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm
                            }
                            intendedSizeLabel={`${selectedSize.name} (${
                              selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm
                            }×${
                              selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm
                            } mm)`}
                            cropScalePct={cropScale}
                            variant="popover"
                            onApplyOptimalSize={handleApplyOptimalPrintSize}
                          />
                        </div>
                      )}

                      {sheetPhotos.length > 1 && currentStep !== "print" && (
                        <button
                          type="button"
                          onClick={() => setCurrentStep("print")}
                          data-tip="Return to Multi-Photo Print Sheet"
                          className="h-7 px-2 rounded-lg border border-amber-300/80 dark:border-amber-800/60 bg-amber-50 hover:bg-amber-100/80 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hidden 2xl:flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <Grid className="w-3 h-3" />
                          <span>Sheet ({sheetPhotos.length})</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={resetAll}
                        data-tip="Load New Photo"
                        aria-label="Load a new photo"
                        className="h-7 px-1.5 2xl:px-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:border-amber-500 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                      >
                        <RefreshCcw className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden 2xl:inline">New Photo</span>
                      </button>

                      <span className="hidden sm:inline h-4 w-px bg-slate-200 dark:bg-zinc-800 shrink-0" aria-hidden="true" />
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowCommandPalette(true)}
                    data-tip="Quick Jump (Ctrl+K)"
                    aria-label="Open Quick Tool Switcher"
                    className="hidden sm:flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors"
                  >
                    <Search className="w-3.5 h-3.5" />
                  </button>

                  <div className="hidden xl:flex items-center gap-1.5">
                    <QuickReprintPopover
                      onWipedAllData={() => {
                        setSavedDrafts([]);
                        setDismissedRecoveryBar(true);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowShortcutHelp(true)}
                      data-tip="Keyboard Shortcuts (?)"
                      aria-label="Open keyboard shortcuts cheatsheet"
                      className="h-7 w-7 flex items-center justify-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors"
                    >
                      <Keyboard className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={toggleTheme}
                    data-tip={theme === "dark" ? "Light Mode" : "Dark Mode"}
                    aria-label="Toggle Light or Dark theme"
                    className="h-7 w-7 flex items-center justify-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors"
                  >
                    {theme === "dark" ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowToolSwitcherMenu(false);
                      setActiveApp("home");
                    }}
                    data-tip="Close Tool (Alt+H)"
                    data-tip-align="right"
                    aria-label="Close active tool and return to All Tools"
                    className="h-7 px-1.5 2xl:px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-rose-50 hover:border-rose-300 hover:text-rose-700 dark:bg-zinc-950 dark:hover:bg-rose-950/40 dark:hover:border-rose-800 dark:hover:text-rose-300 text-slate-600 dark:text-zinc-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <X className="w-3.5 h-3.5 shrink-0" />
                    <span className={isPassportEditorActive ? "hidden 2xl:inline" : "hidden sm:inline"}>
                      Close
                    </span>
                  </button>
                </div>
              </div>
            );
          })()}
        </header>
      )}
    </>
  );
}

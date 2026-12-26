import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Crop,
  FileSignature,
  Grid,
  Keyboard,
  Minimize2,
  Moon,
  Printer,
  Redo,
  RefreshCcw,
  Search,
  Sun,
  Undo,
  Wand2,
  X,
} from "lucide-react";
import {
  PASSPORT_SIZES,
  type ManualSizePreset,
  type PassportSize,
  type SheetPhotoItem,
} from "../types";
import { ManualSizeControls } from "./ManualSizeControls";
import { formatMm } from "../utils/passportSheetLayout";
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
  customPhotoPresets: ManualSizePreset[];
  customSize: { widthMm: number; heightMm: number };
  isPassportEditorActive: boolean;
  manualPhotoAspectLocked: boolean;
  selectedSize: PassportSize;
  sheetPhotos: SheetPhotoItem[];
  showToolSwitcherMenu: boolean;
  theme: ThemeMode;
  toolSwitcherRef: RefObject<HTMLDivElement | null>;
  uploadedMetadata: ImageExifMetadata | null;
  handleApplyOptimalPrintSize: (target: {
    preset?: PassportSize | null;
    widthMm: number;
    heightMm: number;
  }) => void;
  onOpenPrintPreview: () => void;
  resetAll: () => void;
  toggleTheme: () => void;
  setActiveApp: Dispatch<SetStateAction<StudioAppId>>;
  setCurrentStep: Dispatch<SetStateAction<PassportStep>>;
  setCustomPhotoPresets: Dispatch<SetStateAction<ManualSizePreset[]>>;
  setCustomSize: Dispatch<SetStateAction<{ widthMm: number; heightMm: number }>>;
  setDismissedRecoveryBar: Dispatch<SetStateAction<boolean>>;
  setManualPhotoAspectLocked: Dispatch<SetStateAction<boolean>>;
  setSavedDrafts: Dispatch<SetStateAction<DraftSummary[]>>;
  setSelectedSize: Dispatch<SetStateAction<PassportSize>>;
  setShowCommandPalette: Dispatch<SetStateAction<boolean>>;
  setShowShortcutHelp: Dispatch<SetStateAction<boolean>>;
  setShowToolSwitcherMenu: Dispatch<SetStateAction<boolean>>;
}

const HOME_NAV_ITEMS = [
  { id: "passport" as const, label: "Passport Photo" },
  { id: "pdf" as const, label: "PDF Suite" },
  { id: "id-scan" as const, label: "ID & Scan" },
  { id: "compress" as const, label: "Compress" },
  { id: "image-studio" as const, label: "AI Studio" },
] as const;

export function StudioHeader({
  activeApp,
  activeHistory,
  cropScale,
  currentStep,
  customPhotoPresets,
  customSize,
  isPassportEditorActive,
  manualPhotoAspectLocked,
  selectedSize,
  sheetPhotos,
  showToolSwitcherMenu,
  theme,
  toolSwitcherRef,
  uploadedMetadata,
  handleApplyOptimalPrintSize,
  onOpenPrintPreview,
  resetAll,
  toggleTheme,
  setActiveApp,
  setCurrentStep,
  setCustomPhotoPresets,
  setCustomSize,
  setDismissedRecoveryBar,
  setManualPhotoAspectLocked,
  setSavedDrafts,
  setSelectedSize,
  setShowCommandPalette,
  setShowShortcutHelp,
  setShowToolSwitcherMenu,
}: StudioHeaderProps) {
  const [showManualPhotoSize, setShowManualPhotoSize] = useState(false);
  const manualSizePopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showManualPhotoSize) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        manualSizePopoverRef.current &&
        !manualSizePopoverRef.current.contains(e.target as Node)
      ) {
        setShowManualPhotoSize(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowManualPhotoSize(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showManualPhotoSize]);
  const customPhotoSizeEntry = PASSPORT_SIZES.find((sz) => sz.id === "custom");
  const photoManualWidthMm =
    selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
  const photoManualHeightMm =
    selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;
  const photoManualPresets: ManualSizePreset[] = PASSPORT_SIZES.filter(
    (sz) => sz.id !== "custom"
  ).map((sz) => ({
    id: `photo-${sz.id}`,
    name: `${sz.name} (${sz.widthMm} × ${sz.heightMm} mm)`,
    widthMm: sz.widthMm,
    heightMm: sz.heightMm,
  }));

  const applyPhotoManualDimensions = (next: { widthMm: number; heightMm: number }) => {
    if (selectedSize.id !== "custom" && customPhotoSizeEntry) {
      setSelectedSize(customPhotoSizeEntry);
    }
    setCustomSize(next);
  };

  const handleSelectPhotoPreset = (preset: ManualSizePreset) => {
    const match = PASSPORT_SIZES.find((sz) => `photo-${sz.id}` === preset.id);
    if (match) {
      setSelectedSize(match);
      setCustomSize({ widthMm: preset.widthMm, heightMm: preset.heightMm });
      return;
    }
    if (customPhotoSizeEntry) setSelectedSize(customPhotoSizeEntry);
    setCustomSize({ widthMm: preset.widthMm, heightMm: preset.heightMm });
  };

  const handleSavePhotoPreset = (preset: {
    name: string;
    widthMm: number;
    heightMm: number;
  }) => {
    setCustomPhotoPresets((prev) => [
      ...prev,
      {
        id: `photo-custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: preset.name,
        widthMm: preset.widthMm,
        heightMm: preset.heightMm,
      },
    ]);
  };

  const handleResetPhotoManualSize = () => {
    const defaultPhoto = PASSPORT_SIZES.find((sz) => sz.id === "india-passport");
    setCustomSize({ widthMm: 35, heightMm: 45 });
    if (defaultPhoto) setSelectedSize(defaultPhoto);
    setManualPhotoAspectLocked(false);
  };

  const photoManualPreviewWidth = photoManualWidthMm;
  const photoManualPreviewHeight = photoManualHeightMm;
  const photoManualPreviewAspect =
    photoManualPreviewHeight > 0 ? photoManualPreviewWidth / photoManualPreviewHeight : 0;

  return (
    <>
      {activeApp === "home" ? (
        <header className="sticky top-0 z-40 shrink-0 border-b border-slate-200/85 bg-white/95 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/95">
          <div className="flex h-[52px] w-full items-center justify-between gap-3 px-4 sm:px-6 lg:gap-4 lg:px-8 xl:gap-6">
            {/* Zone 1: Clean single-line brand wordmark */}
            <button
              type="button"
              onClick={() => setActiveApp("home")}
              title="Sunil Xerox Studio Home"
              className="group flex shrink-0 cursor-pointer items-center gap-2.5 rounded-xl text-left whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              <span className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200/80 bg-zinc-950 shadow-xs dark:border-zinc-700">
                <img
                  src="/icon.svg"
                  alt=""
                  width={32}
                  height={32}
                  className="h-8 w-8 object-contain transition-transform duration-200 group-hover:scale-105"
                />
              </span>
              <span className="text-[14.5px] font-extrabold tracking-tight text-slate-950 dark:text-white whitespace-nowrap">
                Sunil Xerox Studio
              </span>
            </button>

            {/* Zone 2: Clean typographic workspace links */}
            <nav
              aria-label="Primary studio workspaces"
              className="hidden min-w-0 items-center gap-3.5 overflow-x-auto no-scrollbar md:flex lg:gap-4 xl:gap-6"
            >
              {HOME_NAV_ITEMS.map((navItem) => (
                <button
                  key={navItem.id}
                  type="button"
                  onClick={() => setActiveApp(navItem.id)}
                  className="relative shrink-0 cursor-pointer whitespace-nowrap py-1 text-[13px] font-semibold text-slate-600 transition-colors hover:text-amber-700 dark:text-zinc-400 dark:hover:text-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded-md after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:scale-x-0 after:rounded-full after:bg-amber-600 after:transition-transform hover:after:scale-x-100 dark:after:bg-amber-400"
                >
                  {navItem.label}
                </button>
              ))}
            </nav>

            {/* Zone 3: Quick command search + compact utility actions */}
            <div className="hidden shrink-0 items-center gap-1.5 md:flex">
              <div className="hidden lg:block">
                <PWAInstallButton />
              </div>
              <div className="lg:hidden">
                <PWAInstallButton compact />
              </div>

              <button
                type="button"
                onClick={() => setShowCommandPalette(true)}
                aria-label="Quick jump Ctrl+K: search tools and shortcuts"
                title="Search tools & shortcuts (Ctrl+K)"
                className="flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/90 px-3 text-left text-xs font-medium text-slate-600 transition-colors hover:border-amber-400 hover:bg-white hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-400 dark:hover:border-amber-600/70 dark:hover:bg-zinc-900 dark:hover:text-zinc-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="hidden xl:inline">Quick jump</span>{" "}
                <kbd className="hidden shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 xl:inline-block">
                  Ctrl+K
                </kbd>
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
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-slate-50/90 text-slate-600 transition-colors hover:border-amber-400 hover:bg-white hover:text-amber-700 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-300 dark:hover:border-amber-600/70 dark:hover:text-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <Keyboard className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                data-tip={theme === "dark" ? "Light Mode" : "Dark Mode"}
                data-tip-align="right"
                aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-slate-50/90 text-slate-600 transition-colors hover:border-amber-400 hover:bg-white dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-300 dark:hover:border-amber-600/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-slate-600" />
                )}
              </button>
            </div>

            {/* Mobile actions */}
            <div className="flex shrink-0 items-center gap-1.5 md:hidden">
              <button
                type="button"
                onClick={() => setShowCommandPalette(true)}
                aria-label="Search tools and shortcuts"
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:border-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"
              >
                <Search className="h-4 w-4" />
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
                aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:border-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-slate-600" />
                )}
              </button>
              <PWAInstallButton compact />
            </div>
          </div>
        </header>
      ) : (
        /* Focused Studio Command Bar when a tool is active */
        <header className="sticky top-0 z-40 shrink-0 border-b border-slate-200/90 bg-white/95 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/95">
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
                subtitle: "Generate & Retouch Studio Portraits",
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
              <div className="flex h-[52px] w-full flex-nowrap items-center justify-between gap-1 px-2 sm:gap-2 sm:px-4 lg:gap-2.5 lg:px-6">
                <h1 className="sr-only">{meta.title}</h1>
                {/* Left: Breadcrumb Back + Tool Switcher + Contextual Undo/Redo */}
                <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowToolSwitcherMenu(false);
                      setActiveApp("home");
                    }}
                    data-tip="All Tools Home (Alt+H)"
                    data-tip-align="left"
                    aria-label="Home — close tool and return to All Tools"
                    className="flex h-9 min-w-[36px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 sm:h-8"
                  >
                    <ArrowLeft className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
                    <span className={isPassportEditorActive ? "hidden 2xl:inline" : "hidden sm:inline"}>
                      Home
                    </span>
                  </button>

                  <span className="hidden h-4 w-px shrink-0 bg-slate-200 dark:bg-zinc-800 sm:inline-block" aria-hidden="true" />

                  <div className="relative min-w-0" ref={toolSwitcherRef}>
                    <button
                      type="button"
                      onClick={() => setShowToolSwitcherMenu((v) => !v)}
                      aria-expanded={showToolSwitcherMenu}
                      aria-haspopup="menu"
                      data-tip="Switch Studio Tool"
                      data-tip-align="left"
                      className="flex h-9 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-lg px-1.5 transition-colors hover:bg-slate-100 dark:hover:bg-zinc-800 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 sm:h-8 sm:px-2"
                    >
                      <span className="shrink-0 rounded-md bg-amber-700 p-1 text-white shadow-xs">
                        <ActiveIcon className="h-3.5 w-3.5" />
                      </span>
                      <span className={`min-w-0 truncate text-xs font-bold text-slate-900 dark:text-white ${isPassportEditorActive ? "hidden lg:inline" : ""}`}>
                        {meta.title}
                      </span>
                      <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform ${showToolSwitcherMenu ? "rotate-180" : ""}`} aria-hidden="true" />
                    </button>

                    {showToolSwitcherMenu && (
                      <div
                        role="menu"
                        className="studio-enter absolute left-0 top-full z-50 mt-1.5 w-64 rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
                      >
                        <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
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
                              className={`flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-500 ${
                                isCurrent
                                  ? "bg-amber-50 font-bold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                                  : "font-medium text-slate-700 hover:bg-slate-50 dark:text-zinc-200 dark:hover:bg-zinc-800"
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2.5">
                                <OptIcon className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{opt.label}</span>
                              </span>
                              {isCurrent && <Check className="h-3.5 w-3.5 shrink-0" />}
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
                          className="flex min-h-[44px] w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rose-500 dark:text-rose-400 dark:hover:bg-rose-950/30"
                        >
                          <X className="h-3.5 w-3.5 shrink-0" />
                          <span>Close Tool (All Tools Home)</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Contextual Top-Navbar Undo & Redo (only shown when active workspace supports undo history) */}
                  {activeHistory && (
                    <>
                      <span className="hidden h-4 w-px shrink-0 bg-slate-200 dark:bg-zinc-800 sm:inline-block" aria-hidden="true" />
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => activeHistory.undo()}
                          disabled={!activeHistory.canUndo}
                          data-tip={
                            activeHistory.label
                              ? `Undo ${activeHistory.label} (Ctrl+Z)`
                              : "Undo (Ctrl+Z)"
                          }
                          aria-label="Undo"
                          className={`flex h-9 w-8 items-center justify-center rounded-lg border transition-colors sm:h-8 ${
                            activeHistory.canUndo
                              ? "cursor-pointer border-slate-200 bg-slate-50 text-slate-700 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-amber-950/40 dark:hover:text-amber-300"
                              : "cursor-not-allowed border-slate-100 bg-transparent text-slate-300 dark:border-zinc-800/60 dark:text-zinc-700"
                          }`}
                        >
                          <Undo className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => activeHistory.redo()}
                          disabled={!activeHistory.canRedo}
                          data-tip={
                            activeHistory.label
                              ? `Redo ${activeHistory.label} (Ctrl+Y)`
                              : "Redo (Ctrl+Y)"
                          }
                          aria-label="Redo"
                          className={`flex h-9 w-8 items-center justify-center rounded-lg border transition-colors sm:h-8 ${
                            activeHistory.canRedo
                              ? "cursor-pointer border-slate-200 bg-slate-50 text-slate-700 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-amber-950/40 dark:hover:text-amber-300"
                              : "cursor-not-allowed border-slate-100 bg-transparent text-slate-300 dark:border-zinc-800/60 dark:text-zinc-700"
                          }`}
                        >
                          <Redo className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Center: Integrated 2-Step Passport Flow with directional cue */}
                {isPassportEditorActive ? (
                  <nav
                    className="hidden min-w-0 items-center gap-1 rounded-xl border border-slate-200/80 bg-slate-100/70 p-0.5 dark:border-zinc-800 dark:bg-zinc-950/80 md:flex"
                    aria-label="Editor steps"
                  >
                    {[
                      { id: "crop", num: "1", label: "Crop & Ready", icon: Crop },
                      { id: "print", num: "2", label: "Print Preview", icon: Printer },
                    ].map((step, idx) => {
                      const StepIcon = step.icon;
                      const isPrintStep = step.id === "print";
                      const isCurrent = isPrintStep
                        ? currentStep === "print"
                        : currentStep !== "print";
                      return (
                        <div key={step.id} className="flex items-center">
                          {idx > 0 && (
                            <ChevronRight
                              className="mx-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-zinc-600"
                              aria-hidden="true"
                            />
                          )}
                          <button
                            type="button"
                            data-tip={`${step.num}. ${step.label}`}
                            aria-current={isCurrent ? "step" : undefined}
                            onClick={() => {
                              if (isPrintStep) {
                                void onOpenPrintPreview();
                              } else {
                                setCurrentStep("crop");
                              }
                            }}
                            className={`relative flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                              isCurrent
                                ? "bg-amber-700 text-white shadow-xs"
                                : "text-slate-600 hover:bg-white/80 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                            }`}
                          >
                            <StepIcon className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              {step.num}. {step.label}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </nav>
                ) : (
                  <p className="hidden truncate text-xs font-medium text-slate-600 dark:text-zinc-300 lg:block">
                    {meta.subtitle}
                  </p>
                )}

                {/* Right: Contextual Passport Utilities + Global Actions */}
                <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                  {isPassportEditorActive && (
                    <>
                      <div ref={manualSizePopoverRef} className="relative flex items-center gap-1">
                        <select
                          aria-label="Target Passport Size"
                          value={selectedSize.id}
                          onChange={(e) => {
                            const sz = PASSPORT_SIZES.find((p) => p.id === e.target.value);
                            if (sz) {
                              setSelectedSize(sz);
                              if (sz.id === "custom") setShowManualPhotoSize(true);
                              if (sz.id !== "custom") {
                                setCustomSize({ widthMm: sz.widthMm, heightMm: sz.heightMm });
                              }
                            }
                          }}
                          className="h-9 max-w-[140px] cursor-pointer truncate rounded-lg border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-semibold text-slate-800 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 sm:h-8 sm:max-w-[155px] sm:px-2 sm:text-[11.5px] lg:max-w-[170px] xl:max-w-[190px] 2xl:max-w-[215px]"
                        >
                          {PASSPORT_SIZES.map((sz) => (
                            <option key={sz.id} value={sz.id}>
                              {sz.name} ({sz.widthMm}×{sz.heightMm}mm)
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          aria-expanded={showManualPhotoSize}
                          onClick={() => setShowManualPhotoSize((v) => !v)}
                          className={`inline-flex h-9 sm:h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                            showManualPhotoSize || selectedSize.id === "custom"
                              ? "border-amber-500 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                              : "border-slate-200 bg-slate-50 text-slate-600 hover:border-amber-400 hover:bg-white dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
                          }`}
                        >
                          <span>Photo Size</span>
                        </button>

                        {showManualPhotoSize && (
                          <div
                            data-testid="manual-photo-size-panel"
                            className="absolute right-0 top-full z-50 mt-1.5 w-[min(360px,calc(100vw-2rem))]"
                          >
                            <ManualSizeControls
                              kind="photo"
                              widthMm={photoManualWidthMm}
                              heightMm={photoManualHeightMm}
                              minWidthMm={10}
                              maxWidthMm={300}
                              minHeightMm={10}
                              maxHeightMm={300}
                              presets={photoManualPresets}
                              savedPresets={customPhotoPresets}
                              aspectLocked={manualPhotoAspectLocked}
                              onToggleAspectLock={() =>
                                setManualPhotoAspectLocked((v) => !v)
                              }
                              onChangeDimensions={applyPhotoManualDimensions}
                              onSelectPreset={handleSelectPhotoPreset}
                              onSavePreset={handleSavePhotoPreset}
                              onReset={handleResetPhotoManualSize}
                              widthInputAriaLabel="Custom width mm"
                              heightInputAriaLabel="Custom height mm"
                              testIdPrefix="photo"
                              livePreview={
                                <span data-testid="manual-photo-live-preview-text">
                                  Target {formatMm(photoManualPreviewWidth, 1)} ×{" "}
                                  {formatMm(photoManualPreviewHeight, 1)} mm · Aspect{" "}
                                  {photoManualPreviewAspect.toFixed(3)} · Output 300 DPI
                                </span>
                              }
                            />
                          </div>
                        )}
                      </div>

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
                          onClick={() => void onOpenPrintPreview()}
                          data-tip="Return to Multi-Photo Print Sheet"
                          className="hidden h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-300/80 bg-amber-50 px-2.5 text-[11.5px] font-semibold text-amber-800 transition-colors hover:bg-amber-100/80 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300 2xl:flex"
                        >
                          <Grid className="h-3.5 w-3.5" />
                          <span className="tabular-nums">Sheet ({sheetPhotos.length})</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={resetAll}
                        data-tip="Load New Photo"
                        aria-label="Load a new photo"
                        className="flex h-9 w-9 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 text-[11.5px] font-semibold text-slate-700 transition-colors hover:border-amber-500 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800 sm:h-8 sm:w-auto sm:px-2"
                      >
                        <RefreshCcw className="h-3.5 w-3.5 shrink-0" />
                        <span className="hidden 2xl:inline">New Photo</span>
                      </button>

                      <span className="hidden h-4 w-px shrink-0 bg-slate-200 dark:bg-zinc-800 sm:inline" aria-hidden="true" />
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowCommandPalette(true)}
                    data-tip="Quick Jump (Ctrl+K)"
                    aria-label="Open Quick Tool Switcher"
                    className={`${isPassportEditorActive ? "hidden sm:flex" : "flex"} h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:border-amber-400 hover:bg-slate-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 sm:h-8 sm:w-8`}
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>

                  <div className="hidden sm:flex">
                    <PWAInstallButton compact />
                  </div>

                  <div className="hidden items-center gap-1.5 xl:flex">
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
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:border-amber-400 hover:bg-slate-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      <Keyboard className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={toggleTheme}
                    data-tip={theme === "dark" ? "Light Mode" : "Dark Mode"}
                    data-tip-align="right"
                    aria-label="Toggle Light or Dark theme"
                    className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:border-amber-400 hover:bg-slate-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 sm:h-8 sm:w-8"
                  >
                    {theme === "dark" ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5 text-slate-600" />}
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

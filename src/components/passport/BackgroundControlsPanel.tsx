import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  Check,
  ChevronDown,
  Contrast,
  Eraser,
  Eye,
  EyeOff,
  Grid,
  Loader2,
  Minus,
  Paintbrush,
  Plus,
  RotateCcw,
  Scissors,
  Shield,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { QUICK_BG_COLORS, DROPDOWN_BG_COLORS } from "../../constants/passportStudio";

type StudioAppId = "home" | "passport" | "image-studio" | "pdf" | "id-scan" | "compress";
type BgMethod = "canvas" | "ai" | "none";
type BgTool =
  | "magic-wand"
  | "global-eraser"
  | "brush-erase"
  | "brush-restore"
  | "brush-protect"
  | "brush-unprotect";

interface BackgroundControlsPanelProps {
  aiError: string | null;
  aiFallbackNotice: { kind: "bg" | "enhance"; message: string } | null;
  backgroundColor: string;
  bgColorDropdownOpen: boolean;
  bgColorDropdownRef: RefObject<HTMLDivElement | null>;
  bgMethod: BgMethod;
  bgTool: BgTool;
  brushSize: number;
  edgeDefringe: number;
  edgeTrimPx: number;
  featherAmount: number;
  isAiLoading: boolean;
  isAutoSegmenting: boolean;
  isBgRemoved: boolean;
  lastBgActionRef: RefObject<"auto" | "magic-wand" | "global-eraser" | "brush" | null>;
  lastMagicClickPos: RefObject<{ x: number; y: number } | null>;
  maskCanvasRef: RefObject<HTMLCanvasElement | null>;
  maskRedoStack: RefObject<ImageData[]>;
  maskUndoStack: RefObject<ImageData[]>;
  neuralMatteCacheRef: RefObject<{
    key: string;
    fgProb: Float32Array;
    width: number;
    height: number;
  } | null>;
  previewMatte: boolean;
  segmentRequestIdRef: RefObject<number>;
  shieldCanvasRef: RefObject<HTMLCanvasElement | null>;
  showShieldOverlay: boolean;
  studioShadow: boolean;
  tolerance: number;
  setActiveApp: Dispatch<SetStateAction<StudioAppId>>;
  setAiError: Dispatch<SetStateAction<string | null>>;
  setAiFallbackNotice: Dispatch<SetStateAction<{ kind: "bg" | "enhance"; message: string } | null>>;
  setBackgroundColor: Dispatch<SetStateAction<string>>;
  setBgColorDropdownOpen: Dispatch<SetStateAction<boolean>>;
  setBgMethod: Dispatch<SetStateAction<BgMethod>>;
  setBgTool: Dispatch<SetStateAction<BgTool>>;
  setBrushSize: Dispatch<SetStateAction<number>>;
  setCanRedo: Dispatch<SetStateAction<boolean>>;
  setCanUndo: Dispatch<SetStateAction<boolean>>;
  setEdgeDefringe: Dispatch<SetStateAction<number>>;
  setEdgeTrimPx: Dispatch<SetStateAction<number>>;
  setFeatherAmount: Dispatch<SetStateAction<number>>;
  setIsAutoSegmenting: Dispatch<SetStateAction<boolean>>;
  setIsBgRemoved: Dispatch<SetStateAction<boolean>>;
  setShowShieldOverlay: Dispatch<SetStateAction<boolean>>;
  setStudioShadow: Dispatch<SetStateAction<boolean>>;
  setTolerance: Dispatch<SetStateAction<number>>;
  handleAiBackgroundRemove: () => void;
  renderEditorCanvas: () => void;
  runAutoProtectSubject: () => void;
  runAutoSegmentSubject: (forceRecompute?: boolean) => Promise<void>;
  runCleanScanBorders: () => void;
  togglePreviewMatte: () => void;
}

export function BackgroundControlsPanel({
  aiError,
  aiFallbackNotice,
  backgroundColor,
  bgColorDropdownOpen,
  bgColorDropdownRef,
  bgMethod,
  bgTool,
  brushSize,
  edgeDefringe,
  edgeTrimPx,
  featherAmount,
  isAiLoading,
  isAutoSegmenting,
  isBgRemoved,
  lastBgActionRef,
  lastMagicClickPos,
  maskCanvasRef,
  maskRedoStack,
  maskUndoStack,
  neuralMatteCacheRef,
  previewMatte,
  segmentRequestIdRef,
  shieldCanvasRef,
  showShieldOverlay,
  studioShadow,
  tolerance,
  setActiveApp,
  setAiError,
  setAiFallbackNotice,
  setBackgroundColor,
  setBgColorDropdownOpen,
  setBgMethod,
  setBgTool,
  setBrushSize,
  setCanRedo,
  setCanUndo,
  setEdgeDefringe,
  setEdgeTrimPx,
  setFeatherAmount,
  setIsAutoSegmenting,
  setIsBgRemoved,
  setShowShieldOverlay,
  setStudioShadow,
  setTolerance,
  handleAiBackgroundRemove,
  renderEditorCanvas,
  runAutoProtectSubject,
  runAutoSegmentSubject,
  runCleanScanBorders,
  togglePreviewMatte,
}: BackgroundControlsPanelProps) {

                  const isQuickColor = QUICK_BG_COLORS.some(
                    (c) => c.val.toLowerCase() === backgroundColor.toLowerCase()
                  );
                  const activeExtraPreset = DROPDOWN_BG_COLORS.find(
                    (c) => c.val.toLowerCase() === backgroundColor.toLowerCase()
                  );
                  const isExtraOrCustomActive = isBgRemoved && !isQuickColor;

                  const selectBackdropColor = (val: string) => {
                    setBackgroundColor(val);
                    if (!isBgRemoved || !maskCanvasRef.current || bgMethod === "none" || bgMethod === "ai") {
                      runAutoSegmentSubject();
                    } else {
                      setIsBgRemoved(true);
                    }
                  };

                  const resetBgEdits = () => {
                    maskCanvasRef.current = null;
                    shieldCanvasRef.current = null;
                    neuralMatteCacheRef.current = null;
                    segmentRequestIdRef.current++;
                    maskUndoStack.current = [];
                    maskRedoStack.current = [];
                    lastBgActionRef.current = null;
                    lastMagicClickPos.current = null;
                    setIsAutoSegmenting(false);
                    setCanUndo(false);
                    setCanRedo(false);
                    setIsBgRemoved(false);
                    setBgMethod("none");
                    setEdgeTrimPx(0);
                    setEdgeDefringe(1.5);
                    setFeatherAmount(1.2);
                    setStudioShadow(false);
                    setShowShieldOverlay(false);
                    setAiError(null);
                  };

  return (
                    <div className="space-y-2.5">
                      {/* 1. Backdrop Color Row + Dropdown Palette at End */}
                      <div className="space-y-1.5 relative" ref={bgColorDropdownRef}>
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
                            Backdrop Color / बैकग्राउंड रंग
                          </span>
                          {isBgRemoved && (
                            <button
                              type="button"
                              onClick={resetBgEdits}
                              className="text-[11px] font-semibold text-slate-500 hover:text-amber-600 dark:text-zinc-400 dark:hover:text-amber-400 flex items-center gap-1 cursor-pointer transition-colors"
                              title="Restore original photo background"
                            >
                              <RotateCcw className="w-2.5 h-2.5" /> Reset BG
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-5 gap-1">
                          {QUICK_BG_COLORS.map((col) => {
                            const active =
                              backgroundColor.toLowerCase() === col.val.toLowerCase() && isBgRemoved;
                            return (
                              <button
                                key={col.val}
                                type="button"
                                onClick={() => {
                                  selectBackdropColor(col.val);
                                  setBgColorDropdownOpen(false);
                                }}
                                title={col.label}
                                className={`py-1.5 px-1 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                                  active
                                    ? "border-amber-600 text-amber-700 dark:text-amber-400 bg-amber-50/70 dark:bg-amber-950/30"
                                    : "border-slate-200 dark:border-zinc-800 bg-slate-50/40 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                                }`}
                              >
                                {col.val === "transparent" ? (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                    style={{
                                      backgroundImage:
                                        "linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)",
                                      backgroundSize: "6px 6px",
                                      backgroundPosition: "0 0, 0 3px, 3px -3px, -3px 0",
                                      backgroundColor: "#ffffff",
                                    }}
                                  />
                                ) : (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                    style={{ backgroundColor: col.swatch }}
                                  />
                                )}
                                <span className="truncate">{col.label}</span>
                              </button>
                            );
                          })}

                          {/* Last Slot: Dropdown Color List Button */}
                          <button
                            type="button"
                            onClick={() => setBgColorDropdownOpen((prev) => !prev)}
                            title="More background colors & custom color picker"
                            className={`py-1.5 px-1 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-0.5 transition-colors cursor-pointer whitespace-nowrap ${
                              isExtraOrCustomActive || bgColorDropdownOpen
                                ? "border-amber-600 text-amber-700 dark:text-amber-400 bg-amber-50/70 dark:bg-amber-950/30"
                                : "border-slate-200 dark:border-zinc-800 bg-slate-50/40 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                            }`}
                          >
                            {isExtraOrCustomActive ? (
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                style={{ backgroundColor }}
                              />
                            ) : (
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                style={{
                                  background:
                                    "conic-gradient(#ef4444, #f59e0b, #10b981, #3b82f6, #8b5cf6, #ef4444)",
                                }}
                              />
                            )}
                            <span className="truncate">
                              {isExtraOrCustomActive
                                ? activeExtraPreset
                                  ? activeExtraPreset.label.split(" ")[0]
                                  : "Custom"
                                : "More"}
                            </span>
                            <ChevronDown
                              className={`w-2.5 h-2.5 shrink-0 transition-transform ${
                                bgColorDropdownOpen ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                        </div>

                        {/* Floating Dropdown Color Palette + Custom Picker */}
                        {bgColorDropdownOpen && (
                          <div className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-2xl p-2.5 space-y-2">
                            <div className="flex items-center justify-between pb-1 border-b border-slate-100 dark:border-zinc-800">
                              <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-200">
                                More Colors / और बैकग्राउंड रंग
                              </span>
                              <button
                                type="button"
                                aria-label="Close color palette"
                                onClick={() => setBgColorDropdownOpen(false)}
                                className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="grid grid-cols-2 gap-1 max-h-[210px] overflow-y-auto pr-0.5">
                              {DROPDOWN_BG_COLORS.map((col) => {
                                const active =
                                  backgroundColor.toLowerCase() === col.val.toLowerCase() &&
                                  isBgRemoved;
                                return (
                                  <button
                                    key={col.val}
                                    type="button"
                                    onClick={() => {
                                      selectBackdropColor(col.val);
                                      setBgColorDropdownOpen(false);
                                    }}
                                    className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
                                      active
                                        ? "border-amber-600 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 font-semibold"
                                        : "border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                                    }`}
                                  >
                                    <span className="flex items-center gap-1.5 min-w-0">
                                      <span
                                        className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                        style={{ backgroundColor: col.val }}
                                      />
                                      <span className="truncate">{col.label}</span>
                                    </span>
                                    {active && <Check className="w-3 h-3 text-amber-600 shrink-0" />}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Custom Hex Color Picker */}
                            <label className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-zinc-800 cursor-pointer">
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                                Custom Color / मनपसंद रंग:
                              </span>
                              <span className="flex items-center gap-1.5">
                                <span className="font-mono text-[11px] uppercase text-slate-500 dark:text-zinc-400">
                                  {backgroundColor === "transparent" ? "TRANSP" : backgroundColor}
                                </span>
                                <input
                                  type="color"
                                  value={backgroundColor === "transparent" ? "#2563eb" : backgroundColor}
                                  onChange={(e) => selectBackdropColor(e.target.value)}
                                  className="w-7 h-6 rounded border border-slate-300 dark:border-zinc-700 bg-transparent cursor-pointer p-0"
                                />
                              </span>
                            </label>
                          </div>
                        )}
                      </div>

                      {/* 2. 1-Click Auto Remove Row */}
                      <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                        <button
                          type="button"
                          onClick={() => runAutoSegmentSubject(true)}
                          disabled={isAutoSegmenting || isAiLoading}
                          className="py-2 px-2 bg-amber-700 hover:bg-amber-800 text-white rounded-lg text-[11px] font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-60"
                        >
                          {isAutoSegmenting ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                              <span>Removing BG...</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3.5 h-3.5 shrink-0" />
                              <span>Auto-Remove BG</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={handleAiBackgroundRemove}
                          disabled={isAiLoading}
                          className="py-2 px-2 border border-purple-300/70 dark:border-purple-800/70 bg-purple-50/60 hover:bg-purple-100/70 dark:bg-purple-950/30 dark:hover:bg-purple-950/50 text-purple-700 dark:text-purple-300 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <Wand2 className="w-3.5 h-3.5 shrink-0" />
                          <span>AI HD Remove</span>
                        </button>
                      </div>

                      {/* 3. Simplified Core Touch-Up Tools (2x2 Grid) */}
                      <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
                            Manual Touch-Up / मैन्युअल सुधार
                          </span>
                          <button
                            type="button"
                            onClick={togglePreviewMatte}
                            aria-pressed={previewMatte}
                            title="Display subject in high-contrast black & white alpha matte for precise edge touch-ups (Shortcut: M)"
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                              previewMatte
                                ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950 shadow-xs"
                                : "bg-white hover:bg-slate-100 border-slate-200 text-slate-700 dark:bg-zinc-950 dark:hover:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-300"
                            }`}
                          >
                            <Contrast className="w-3 h-3 shrink-0" />
                            <span>Preview Matte</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          {[
                            { id: "magic-wand", label: "Magic Click", icon: Sparkles },
                            { id: "global-eraser", label: "Wipe Color", icon: Grid },
                            { id: "brush-erase", label: "Erase Brush", icon: Eraser },
                            { id: "brush-restore", label: "Restore Brush", icon: Paintbrush },
                          ].map((tool) => {
                            const ToolIcon = tool.icon;
                            const isActive = bgMethod === "canvas" && bgTool === tool.id;
                            return (
                              <button
                                key={tool.id}
                                type="button"
                                onClick={() => {
                                  setBgMethod("canvas");
                                  setIsBgRemoved(true);
                                  setBgTool(tool.id as any);
                                }}
                                className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                                  isActive
                                    ? "bg-amber-700 border-amber-700 text-white"
                                    : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                                }`}
                              >
                                <ToolIcon className="w-3 h-3 shrink-0" />
                                <span className="truncate">{tool.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* 4. Compact 1-Row Face Shield Bar */}
                      <div className="p-2 rounded-xl bg-slate-50/70 dark:bg-zinc-950 border border-slate-200/80 dark:border-zinc-800 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 flex items-center gap-1">
                            <Shield className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            Face Shield (चेहरा सुरक्षित करें)
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setShowShieldOverlay((prev) => !prev);
                              setTimeout(renderEditorCanvas, 10);
                            }}
                            className={`text-[11px] font-semibold flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                              showShieldOverlay
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                                : "text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200"
                            }`}
                          >
                            {showShieldOverlay ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                            <span>{showShieldOverlay ? "Visible" : "Show"}</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-1">
                          <button
                            type="button"
                            onClick={runAutoProtectSubject}
                            className="py-1 px-1.5 rounded-md border border-emerald-300/70 dark:border-emerald-800/70 bg-emerald-50/60 hover:bg-emerald-100/70 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
                          >
                            Auto Shield
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBgMethod("canvas");
                              setIsBgRemoved(true);
                              setBgTool("brush-protect");
                            }}
                            className={`py-1 px-1.5 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                              bgMethod === "canvas" && bgTool === "brush-protect"
                                ? "bg-emerald-700 border-emerald-700 text-white"
                                : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:border-slate-300"
                            }`}
                          >
                            Paint
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBgMethod("canvas");
                              setIsBgRemoved(true);
                              setBgTool("brush-unprotect");
                            }}
                            className={`py-1 px-1.5 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                              bgMethod === "canvas" && bgTool === "brush-unprotect"
                                ? "bg-red-600 border-red-600 text-white"
                                : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:border-slate-300"
                            }`}
                          >
                            Unshield
                          </button>
                        </div>
                      </div>

                      {/* 5. Compact Precision Sliders (Tolerance/Brush + Edge Defringe & Shadow + Inward Soft Edge + Border Trim) */}
                      <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                        {bgTool === "magic-wand" || bgTool === "global-eraser" ? (
                          <div className="space-y-0.5">
                            <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                              <span>Color Tolerance / संवेदनशीलता</span>
                              <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                                {tolerance}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                aria-label="Decrease color tolerance"
                                onClick={() => setTolerance((prev) => Math.max(5, prev - 1))}
                                className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                              >
                                <Minus className="w-2.5 h-2.5" />
                              </button>
                              <input
                                type="range"
                                aria-label="Color tolerance"
                                min="5"
                                max="120"
                                value={tolerance}
                                onChange={(e) => setTolerance(parseInt(e.target.value, 10))}
                                className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                              />
                              <button
                                type="button"
                                aria-label="Increase color tolerance"
                                onClick={() => setTolerance((prev) => Math.min(120, prev + 1))}
                                className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                              >
                                <Plus className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                              <span>Brush Size / ब्रश आकार</span>
                              <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                                {brushSize}px
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                aria-label="Decrease brush size"
                                onClick={() => setBrushSize((prev) => Math.max(5, prev - 5))}
                                className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                              >
                                <Minus className="w-2.5 h-2.5" />
                              </button>
                              <input
                                type="range"
                                aria-label="Brush size"
                                min="5"
                                max="100"
                                value={brushSize}
                                onChange={(e) => setBrushSize(parseInt(e.target.value, 10))}
                                className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                              />
                              <button
                                type="button"
                                aria-label="Increase brush size"
                                onClick={() => setBrushSize((prev) => Math.min(100, prev + 5))}
                                className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                              >
                                <Plus className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Edge Defringe (White-Halo & Spill Removal) + Inline Studio Shadow Toggle */}
                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                            <span className="truncate">
                              Edge Defringe{" "}
                              <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                {edgeDefringe.toFixed(1)}px
                              </span>
                            </span>
                            <label
                              className="flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer select-none whitespace-nowrap"
                              title="Add subtle DSLR studio backdrop depth shadow behind subject"
                            >
                              <input
                                type="checkbox"
                                checked={studioShadow}
                                onChange={(e) => setStudioShadow(e.target.checked)}
                                className="w-3 h-3 rounded accent-amber-600 cursor-pointer"
                              />
                              <span>Studio Shadow</span>
                            </label>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label="Decrease edge defringe"
                              onClick={() =>
                                setEdgeDefringe((prev) => parseFloat(Math.max(0, prev - 0.5).toFixed(1)))
                              }
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                            <input
                              type="range"
                              aria-label="Edge defringe"
                              min="0"
                              max="6"
                              step="0.5"
                              value={edgeDefringe}
                              onChange={(e) => setEdgeDefringe(parseFloat(e.target.value))}
                              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-600"
                            />
                            <button
                              type="button"
                              aria-label="Increase edge defringe"
                              onClick={() =>
                                setEdgeDefringe((prev) => parseFloat(Math.min(6, prev + 0.5).toFixed(1)))
                              }
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>

                        {/* Strictly Inward Soft Edge (Zero White Halo!) */}
                        <div className="space-y-0.5">
                          <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                            <span>Soft Edge / किनारा सॉफ्ट</span>
                            <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                              {featherAmount.toFixed(1)}px
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label="Decrease soft edge feather"
                              onClick={() =>
                                setFeatherAmount((prev) => parseFloat(Math.max(0, prev - 0.2).toFixed(1)))
                              }
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                            <input
                              type="range"
                              aria-label="Soft edge feather"
                              min="0"
                              max="6"
                              step="0.2"
                              value={featherAmount}
                              onChange={(e) => setFeatherAmount(parseFloat(e.target.value))}
                              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                            />
                            <button
                              type="button"
                              aria-label="Increase soft edge feather"
                              onClick={() =>
                                setFeatherAmount((prev) => parseFloat(Math.min(6, prev + 0.2).toFixed(1)))
                              }
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>

                        {/* Scan Border Trim + 1-Click Clean Lines */}
                        <div className="space-y-0.5 pt-1.5 border-t border-slate-100 dark:border-zinc-800">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                              Border Line Trim{" "}
                              <span className="font-mono tabular-nums font-bold text-sky-700 dark:text-sky-400">
                                {edgeTrimPx}px
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={runCleanScanBorders}
                              className="px-2 py-0.5 rounded-md bg-sky-700 hover:bg-sky-600 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                            >
                              <Scissors className="w-2.5 h-2.5" /> Clean Lines
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label="Decrease border line trim"
                              onClick={() => setEdgeTrimPx((prev) => Math.max(0, prev - 2))}
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                            <input
                              type="range"
                              aria-label="Border line trim"
                              min="0"
                              max="24"
                              step="1"
                              value={edgeTrimPx}
                              onChange={(e) => setEdgeTrimPx(parseInt(e.target.value, 10))}
                              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-sky-600"
                            />
                            <button
                              type="button"
                              aria-label="Increase border line trim"
                              onClick={() => setEdgeTrimPx((prev) => Math.min(24, prev + 2))}
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>
                        {/* Formal attire is handled by the AI Image Studio preset (better quality, face preserved) */}
                        <div className="pt-2 border-t border-slate-100 dark:border-zinc-800">
                          <button
                            type="button"
                            onClick={() => setActiveApp("image-studio")}
                            className="w-full flex items-start gap-2 px-2.5 py-2 rounded-lg border border-amber-300/70 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/25 text-left cursor-pointer hover:bg-amber-100/70 dark:hover:bg-amber-950/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                          >
                            <Sparkles className="w-3.5 h-3.5 mt-0.5 text-amber-600 shrink-0" />
                            <span className="min-w-0">
                              <span className="block text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                                Need formal attire? Use the AI suit preset
                              </span>
                              <span className="block text-[11px] leading-snug text-amber-800 dark:text-amber-300">
                                Opens AI Image Studio with this photo → “Formal Blazer &amp; Tie”. Needs an internet connection.
                              </span>
                            </span>
                          </button>
                        </div>
                      </div>

                      {aiFallbackNotice?.kind === "bg" && (
                        <div
                          role="status"
                          className="studio-enter p-2.5 pr-7 relative bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/60 rounded-lg text-[11px] text-amber-900 dark:text-amber-200 font-medium leading-snug space-y-1.5"
                        >
                          <p>{aiFallbackNotice.message}</p>
                          <button
                            type="button"
                            disabled={isAiLoading}
                            onClick={handleAiBackgroundRemove}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Retry AI
                          </button>
                          <button
                            type="button"
                            onClick={() => setAiFallbackNotice(null)}
                            className="absolute top-1.5 right-1.5 p-0.5 rounded hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer transition-colors"
                            title="Dismiss"
                            aria-label="Dismiss fallback notice"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}

                      {aiError && (
                        <div className="studio-enter p-2 pr-6 relative bg-red-50 dark:bg-red-950/25 border border-red-200 dark:border-red-900/40 rounded-lg text-[11px] text-red-600 dark:text-red-400 font-medium leading-snug space-y-1.5">
                          <p>{aiError}</p>
                          <button
                            type="button"
                            disabled={isAiLoading}
                            onClick={handleAiBackgroundRemove}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Retry AI
                          </button>
                          <button
                            type="button"
                            onClick={() => setAiError(null)}
                            className="absolute top-1.5 right-1.5 p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
                            aria-label="Dismiss error"
                            title="Dismiss"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
  );
}

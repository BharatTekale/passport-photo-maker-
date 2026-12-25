import { lazy, Suspense, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import {
  Columns2,
  Contrast,
  Crop,
  Grid,
  Loader2,
  RefreshCcw,
  Redo,
  RotateCcw,
  RotateCw,
  ScanFace,
  Sparkles,
  Undo,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { PassportSize } from "../../types";
import type { FullImageCropStageHandle, NormalizedCropRect } from "../FullImageCropStage";

const FullImageCropStage = lazy(() =>
  import("../FullImageCropStage").then((m) => ({ default: m.FullImageCropStage }))
);

/**
 * Right-hand canvas stage: crop/mouse-crop viewport, before/after compare,
 * matte/brush/AR overlays and the pinned quick-control toolbar.
 * Ownership of every piece of state stays in App; this component only renders.
 */
interface PassportCanvasStageProps {
  currentStep: "upload" | "crop" | "bg-clothes" | "adjust" | "print";
  selectedSize: PassportSize;
  customSize: { widthMm: number; heightMm: number };
  activeToolHint: string;
  imageBase64: string | null;
  originalUploadedImage: string | null;
  cropViewMode: "mouse-crop" | "passport-frame";
  setCropViewMode: Dispatch<SetStateAction<"mouse-crop" | "passport-frame">>;
  previewMatte: boolean;
  setPreviewMatte: Dispatch<SetStateAction<boolean>>;
  togglePreviewMatte: () => void;
  showBeforeAfter: boolean;
  setShowBeforeAfter: Dispatch<SetStateAction<boolean>>;
  compareSplitPct: number;
  setCompareSplitPct: Dispatch<SetStateAction<number>>;
  bgMethod: "canvas" | "ai" | "none";
  bgTool: "magic-wand" | "global-eraser" | "brush-erase" | "brush-restore" | "brush-protect" | "brush-unprotect";
  brushCursor: { x: number; y: number } | null;
  brushSize: number;
  isAiLoading: boolean;
  aiActionLabel: string;
  isAutoSegmenting: boolean;
  showArGuides: boolean;
  setShowArGuides: Dispatch<SetStateAction<boolean>>;
  backgroundColor: string;
  cropScale: number;
  setCropScale: Dispatch<SetStateAction<number>>;
  cropRotate: number;
  setCropRotate: Dispatch<SetStateAction<number>>;
  fullCropLockAspect: boolean;
  setFullCropLockAspect: Dispatch<SetStateAction<boolean>>;
  fullCropRotation90: 0 | 90 | 180 | 270;
  setFullCropRotation90: Dispatch<SetStateAction<0 | 90 | 180 | 270>>;
  lastFullCropRect: NormalizedCropRect | null;
  setLastFullCropRect: Dispatch<SetStateAction<NormalizedCropRect | null>>;
  handleApplyFullImageCrop: (dataUrl: string, rect: NormalizedCropRect) => void;
  revertToOriginalImage: () => void;
  handleCanvasMouseDown: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  handleCanvasMouseMove: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  handleCanvasMouseUp: () => void;
  handleCanvasTouchStart: (e: React.TouchEvent<HTMLCanvasElement>) => void;
  handleCanvasTouchMove: (e: React.TouchEvent<HTMLCanvasElement>) => void;
  handleCanvasTouchEnd: () => void;
  handlePassportUndo: () => void;
  handlePassportRedo: () => void;
  canPassportUndo: boolean;
  canPassportRedo: boolean;
  resetEditorStates: () => void;
  renderEditorCanvas: () => void;
  fullCropStageRef: RefObject<FullImageCropStageHandle | null>;
  editorCanvasRef: RefObject<HTMLCanvasElement | null>;
  beforeCanvasRef: RefObject<HTMLCanvasElement | null>;
  originalImgRef: RefObject<HTMLImageElement | null>;
  originalUploadedImgRef: RefObject<HTMLImageElement | null>;
}

export function PassportCanvasStage({
  currentStep,
  selectedSize,
  customSize,
  activeToolHint,
  imageBase64,
  originalUploadedImage,
  cropViewMode,
  setCropViewMode,
  previewMatte,
  setPreviewMatte,
  togglePreviewMatte,
  showBeforeAfter,
  setShowBeforeAfter,
  compareSplitPct,
  setCompareSplitPct,
  bgMethod,
  bgTool,
  brushCursor,
  brushSize,
  isAiLoading,
  aiActionLabel,
  isAutoSegmenting,
  showArGuides,
  setShowArGuides,
  backgroundColor,
  cropScale,
  setCropScale,
  cropRotate,
  setCropRotate,
  fullCropLockAspect,
  setFullCropLockAspect,
  fullCropRotation90,
  setFullCropRotation90,
  lastFullCropRect,
  setLastFullCropRect,
  handleApplyFullImageCrop,
  revertToOriginalImage,
  handleCanvasMouseDown,
  handleCanvasMouseMove,
  handleCanvasMouseUp,
  handleCanvasTouchStart,
  handleCanvasTouchMove,
  handleCanvasTouchEnd,
  handlePassportUndo,
  handlePassportRedo,
  canPassportUndo,
  canPassportRedo,
  resetEditorStates,
  renderEditorCanvas,
  fullCropStageRef,
  editorCanvasRef,
  beforeCanvasRef,
  originalImgRef,
  originalUploadedImgRef,
}: PassportCanvasStageProps) {
  const stageViewportRef = useRef<HTMLDivElement | null>(null);
  const [stageBox, setStageBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  // Fit the framed canvas to the real available box. Percentage max-height does
  // not resolve reliably inside the mobile flex column, which used to clip the
  // photo when the tool sheet was open.
  useEffect(() => {
    const el = stageViewportRef.current;
    if (!el) return;
    const update = () => {
      const cs = window.getComputedStyle(el);
      const w =
        el.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0");
      const h =
        el.clientHeight - parseFloat(cs.paddingTop || "0") - parseFloat(cs.paddingBottom || "0");
      setStageBox({ w: Math.max(0, Math.floor(w)), h: Math.max(0, Math.floor(h)) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("orientationchange", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("orientationchange", update);
    };
  }, []);

  return (
              <div
                className={`${
                  currentStep === "print" ? "hidden" : "flex"
                } flex-1 min-h-0 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex-col`}
              >
                {/* Stage Top Header */}
                <div className="px-4 py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap justify-between items-center gap-2 shrink-0 min-h-[44px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-bold text-slate-900 dark:text-zinc-100 whitespace-nowrap">
                      {currentStep === "crop"
                        ? "Crop & Ready"
                        : currentStep === "bg-clothes"
                        ? "Advanced BG Touch-up"
                        : "Color & Enhance"}
                    </span>
                    <span className="hidden sm:inline text-slate-300 dark:text-zinc-700" aria-hidden="true">
                      ·
                    </span>
                    <span className="hidden sm:inline text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                      {activeToolHint}
                    </span>
                    {originalUploadedImage && imageBase64 !== originalUploadedImage && (
                      <button
                        type="button"
                        onClick={revertToOriginalImage}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-[11px] font-semibold text-slate-700 dark:text-zinc-300 cursor-pointer transition-colors shrink-0"
                        title="Revert AI edits back to original uploaded photo"
                      >
                        <Undo2 className="w-3 h-3" /> Revert Original
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {currentStep === "crop" && (
                      <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
                        <button
                          type="button"
                          aria-pressed={cropViewMode === "mouse-crop"}
                          onClick={() => setCropViewMode("mouse-crop")}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                            cropViewMode === "mouse-crop"
                              ? "bg-amber-700 text-white"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                          }`}
                        >
                          <Crop className="w-3 h-3" />
                          <span>Full Image Crop</span>
                        </button>
                        <button
                          type="button"
                          aria-pressed={cropViewMode === "passport-frame"}
                          onClick={() => setCropViewMode("passport-frame")}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                            cropViewMode === "passport-frame"
                              ? "bg-amber-700 text-white"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                          }`}
                        >
                          <ScanFace className="w-3 h-3" />
                          <span>Passport Frame</span>
                        </button>
                      </div>
                    )}
                    {currentStep === "bg-clothes" && previewMatte && (
                      <button
                        type="button"
                        onClick={togglePreviewMatte}
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-[11px] font-bold tracking-wide cursor-pointer hover:opacity-90 transition-opacity"
                        title="Click or press M to exit Matte Preview"
                      >
                        <Contrast className="w-3 h-3" />
                        <span>MATTE ON</span>
                        <X className="w-3 h-3 opacity-75" />
                      </button>
                    )}
                    <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-500 dark:text-zinc-400 whitespace-nowrap">
                      {selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm} ×{" "}
                      {selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm} mm
                    </span>
                  </div>
                </div>

                {/* Large Studio Drafting-Mat Canvas Viewport */}
                <div ref={stageViewportRef} className="flex-1 min-h-0 flex items-center justify-center p-2.5 sm:p-4 bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] overflow-hidden relative">
                  {/* Full-Image Interactive Mouse Cropper Stage (lazy-loaded) */}
                  {currentStep === "crop" &&
                    cropViewMode === "mouse-crop" &&
                    (originalUploadedImage || imageBase64) && (
                      <Suspense
                        fallback={
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-zinc-400">
                            <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                            <span>Loading Mouse Cropper...</span>
                          </div>
                        }
                      >
                        <FullImageCropStage
                          ref={fullCropStageRef}
                          sourceImage={originalUploadedImage || imageBase64!}
                          targetWidthMm={
                            selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm
                          }
                          targetHeightMm={
                            selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm
                          }
                          initialRect={lastFullCropRect}
                          lockAspect={fullCropLockAspect}
                          onLockAspectChange={setFullCropLockAspect}
                          rotation90={fullCropRotation90}
                          onRotation90Change={setFullCropRotation90}
                          showGuides={showArGuides}
                          onRectChange={setLastFullCropRect}
                          onApplyCrop={handleApplyFullImageCrop}
                          onSwitchToFrame={() => setCropViewMode("passport-frame")}
                        />
                      </Suspense>
                    )}

                  {/* Interactive Editor Canvas Frame (kept mounted so canvas/mask refs stay valid) */}
                  <div
                    className={`${
                      currentStep === "crop" && cropViewMode === "mouse-crop" ? "hidden" : "flex"
                    } relative border-[5px] border-white dark:border-zinc-800 shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] rounded-xl overflow-hidden items-center justify-center select-none max-w-full max-h-full shrink-0 transition-all duration-200 ${
                      showBeforeAfter
                        ? "cursor-ew-resize"
                        : currentStep === "crop"
                        ? "cursor-grab active:cursor-grabbing"
                        : "cursor-crosshair"
                    }`}
                    style={{
                      backgroundImage:
                        backgroundColor === "transparent"
                          ? "linear-gradient(45deg, #f3f4f6 25%, transparent 25%), linear-gradient(-45deg, #f3f4f6 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f3f4f6 75%), linear-gradient(-45deg, transparent 75%, #f3f4f6 75%)"
                          : "none",
                      backgroundSize: "12px 12px",
                      backgroundPosition: "0 0, 0 6px, 6px -6px, -6px 0px",
                      backgroundColor: backgroundColor === "transparent" ? "#ffffff" : "transparent",
                    }}
                  >
                    <canvas
                      ref={editorCanvasRef}
                      onMouseDown={handleCanvasMouseDown}
                      onMouseMove={handleCanvasMouseMove}
                      onMouseUp={handleCanvasMouseUp}
                      onMouseLeave={handleCanvasMouseUp}
                      onTouchStart={handleCanvasTouchStart}
                      onTouchMove={handleCanvasTouchMove}
                      onTouchEnd={handleCanvasTouchEnd}
                      style={{
                        maxWidth: stageBox.w ? stageBox.w - 12 : undefined,
                        maxHeight: stageBox.h ? stageBox.h - 12 : undefined,
                      }}
                      className="max-w-full w-auto h-auto block touch-none"
                    />

                    {/* Interactive Pixel-Aligned Before / After Split Comparison Overlay */}
                    {showBeforeAfter && originalUploadedImage && (
                      <div className="absolute inset-0 z-25 select-none">
                        <canvas
                          ref={beforeCanvasRef}
                          className="absolute inset-0 w-full h-full pointer-events-none block"
                          style={{ clipPath: `inset(0 ${100 - compareSplitPct}% 0 0)` }}
                        />
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.6)] pointer-events-none"
                          style={{ left: `${compareSplitPct}%` }}
                        >
                          <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-7 h-7 rounded-full bg-white text-zinc-900 shadow-lg border border-gray-200 flex items-center justify-center">
                            <Columns2 className="w-3.5 h-3.5" />
                          </div>
                        </div>
                        <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 text-white text-[11px] font-bold tracking-wider uppercase pointer-events-none">
                          Before
                        </span>
                        <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-amber-700/95 text-white text-[11px] font-bold tracking-wider uppercase pointer-events-none">
                          After
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={compareSplitPct}
                          onChange={(e) => setCompareSplitPct(parseInt(e.target.value, 10))}
                          aria-label="Before and After comparison slider"
                          className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-30"
                        />
                      </div>
                    )}

                    {/* Floating brush cursor preview */}
                    {!showBeforeAfter &&
                      currentStep === "bg-clothes" &&
                      bgMethod === "canvas" &&
                      brushCursor &&
                      (bgTool === "brush-erase" ||
                        bgTool === "brush-restore" ||
                        bgTool === "brush-protect" ||
                        bgTool === "brush-unprotect") && (
                        <div
                          className="absolute rounded-full border border-dashed pointer-events-none z-30"
                          style={{
                            left: brushCursor.x,
                            top: brushCursor.y,
                            width: `${
                              editorCanvasRef.current
                                ? brushSize *
                                  (editorCanvasRef.current.getBoundingClientRect().width /
                                    editorCanvasRef.current.width)
                                : brushSize
                            }px`,
                            height: `${
                              editorCanvasRef.current
                                ? brushSize *
                                  (editorCanvasRef.current.getBoundingClientRect().width /
                                    editorCanvasRef.current.width)
                                : brushSize
                            }px`,
                            transform: "translate(-50%, -50%)",
                            borderColor:
                              bgTool === "brush-protect"
                                ? "#10b981"
                                : bgTool === "brush-unprotect"
                                ? "#ef4444"
                                : bgTool === "brush-restore"
                                ? "#3b82f6"
                                : "#ef4444",
                            boxShadow:
                              "0 0 0 1px rgba(0,0,0,0.45), inset 0 0 0 1px rgba(255,255,255,0.65)",
                            backgroundColor:
                              bgTool === "brush-protect"
                                ? "rgba(16,185,129,0.15)"
                                : bgTool === "brush-unprotect"
                                ? "rgba(239,68,68,0.15)"
                                : bgTool === "brush-restore"
                                ? "rgba(59,130,246,0.15)"
                                : "rgba(239,68,68,0.15)",
                          }}
                        />
                      )}

                    {/* AI Loading State Overlay */}
                    {isAiLoading && (
                      <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center text-center p-4 backdrop-blur-xs z-30">
                        <div className="relative mb-3">
                          <div className="w-12 h-12 border-4 border-purple-500/20 border-t-purple-500 rounded-full animate-spin" />
                          <Sparkles className="w-5 h-5 text-purple-400 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                        </div>
                        <span className="text-white text-xs font-bold uppercase tracking-wider">
                          {aiActionLabel}
                        </span>
                        <span className="text-zinc-300 text-[11px] max-w-xs mt-1 leading-normal">
                          Processing studio image on server. Usually completes in 10–15 seconds.
                        </span>
                      </div>
                    )}

                    {/* Local Neural Multi-Background Cutout Overlay */}
                    {isAutoSegmenting && !isAiLoading && (
                      <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center text-center p-4 backdrop-blur-[2px] z-30">
                        <div className="relative mb-2.5">
                          <div className="w-11 h-11 border-4 border-amber-500/25 border-t-amber-500 rounded-full animate-spin" />
                          <Sparkles className="w-4 h-4 text-amber-400 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                        </div>
                        <span className="text-white text-xs font-bold uppercase tracking-wider">
                          Smart Subject Cutout
                        </span>
                        <span className="text-zinc-300 text-[11px] max-w-xs mt-1 leading-normal">
                          Detecting person &amp; removing multi-color background locally...
                        </span>
                      </div>
                    )}

                    {/* AR guidelines overlay */}
                    {!showBeforeAfter && !(previewMatte && currentStep === "bg-clothes") && showArGuides && (currentStep === "crop" || currentStep === "bg-clothes") && (
                      <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center select-none">
                        <div className="absolute top-3.5 left-3.5 w-5 h-5 border-t-2 border-l-2 border-amber-400/70" />
                        <div className="absolute top-3.5 right-3.5 w-5 h-5 border-t-2 border-r-2 border-amber-400/70" />
                        <div className="absolute bottom-3.5 left-3.5 w-5 h-5 border-b-2 border-l-2 border-amber-400/70" />
                        <div className="absolute bottom-3.5 right-3.5 w-5 h-5 border-b-2 border-r-2 border-amber-400/70" />

                        <div className="absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-black/80 px-2.5 py-0.5 rounded-md border border-amber-400/40 text-[11px] font-mono font-bold tracking-wider text-amber-400 shadow-md whitespace-nowrap">
                          <span>PASSPORT ALIGNMENT GUIDE</span>
                        </div>

                        <div className="w-[66%] h-[78%] border border-dashed border-amber-400/60 rounded-[50%/60%_60%_40%_40%] relative flex flex-col items-center justify-center">
                          <div className="absolute left-[33.33%] top-0 bottom-0 border-l border-dashed border-amber-400/20" />
                          <div className="absolute left-[50%] top-0 bottom-0 border-l border-dotted border-amber-400/45" />
                          <div className="absolute left-[66.67%] top-0 bottom-0 border-l border-dashed border-amber-400/20" />

                          <div className="absolute top-[33.33%] left-0 right-0 border-t-2 border-amber-400/80 flex justify-between px-2.5">
                            <span className="text-[11px] font-mono text-amber-400 bg-black/75 px-1 rounded-sm border border-amber-400/20 -translate-y-1/2 font-extrabold uppercase tracking-wider">
                              EYE LEVEL (1/3)
                            </span>
                            <span className="text-[11px] font-mono text-amber-400 bg-black/75 px-1 rounded-sm border border-amber-400/20 -translate-y-1/2 font-extrabold">
                              33.3%
                            </span>
                          </div>

                          <div className="absolute top-[66.67%] left-0 right-0 border-t-2 border-amber-400/80 flex justify-between px-2.5">
                            <span className="text-[11px] font-mono text-amber-400 bg-black/75 px-1 rounded-sm border border-amber-400/20 -translate-y-1/2 font-extrabold uppercase tracking-wider">
                              CHIN (2/3)
                            </span>
                            <span className="text-[11px] font-mono text-amber-400 bg-black/75 px-1 rounded-sm border border-amber-400/20 -translate-y-1/2 font-extrabold">
                              66.7%
                            </span>
                          </div>

                          <div className="absolute top-[33.33%] bottom-[33.33%] left-0 right-0 bg-emerald-500/10 dark:bg-emerald-500/5 border-y border-dashed border-emerald-400/50 flex items-center justify-center">
                            <div className="bg-black/85 text-emerald-400 text-[11px] font-extrabold tracking-widest uppercase px-2 py-0.5 rounded-sm border border-emerald-400/30 shadow-sm">
                              FACE ZONE
                            </div>
                          </div>

                          <div className="absolute top-[16%] text-[11px] font-extrabold tracking-wider text-amber-400 bg-black/75 px-2 py-0.5 rounded-sm border border-amber-400/15">
                            HEAD TOP
                          </div>

                          <div className="absolute bottom-[14%] text-[11px] font-extrabold tracking-wider text-amber-400 bg-black/75 px-2 py-0.5 rounded-sm border border-amber-400/15">
                            SHOULDERS
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Pinned Bottom Quick Controls Toolbar (hidden during Full-Image Mouse Crop which has its own toolbar) */}
                <div
                  className={`${
                    currentStep === "crop" && cropViewMode === "mouse-crop" ? "hidden" : "flex"
                  } px-2.5 sm:px-4 py-1.5 sm:py-2 bg-slate-50/80 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 shrink-0 flex-wrap items-center justify-center gap-1.5 sm:gap-2`}
                >
                  {/* ZOOM CONTROLS */}
                  <div className="flex items-center gap-1 border-r border-slate-200 dark:border-zinc-800 pr-2">
                    <button
                      type="button"
                      onClick={() => setCropScale((prev) => Math.max(30, prev - 5))}
                      className="w-7 h-7 flex items-center justify-center bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-lg text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer"
                      data-tip="Zoom Out"
                      data-tip-pos="top"
                      aria-label="Zoom Out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-600 dark:text-zinc-400 min-w-[34px] text-center">
                      {cropScale}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setCropScale((prev) => Math.min(500, prev + 5))}
                      className="w-7 h-7 flex items-center justify-center bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-lg text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer"
                      data-tip="Zoom In"
                      data-tip-pos="top"
                      aria-label="Zoom In"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* ROTATION CONTROLS */}
                  <div className="flex items-center gap-1 border-r border-slate-200 dark:border-zinc-800 pr-2">
                    <button
                      type="button"
                      onClick={() => setCropRotate((prev) => Math.max(-180, prev - 2))}
                      className="h-7 px-2 flex items-center justify-center gap-1 bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-lg text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer"
                      data-tip="Rotate Left"
                      data-tip-pos="top"
                      aria-label="Rotate Left"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline text-[11px] font-semibold">Rotate Left</span>
                    </button>
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-600 dark:text-zinc-400 min-w-[26px] text-center">
                      {cropRotate}°
                    </span>
                    <button
                      type="button"
                      onClick={() => setCropRotate((prev) => Math.min(180, prev + 2))}
                      className="h-7 px-2 flex items-center justify-center gap-1 bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-lg text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer"
                      data-tip="Rotate Right"
                      data-tip-pos="top"
                      aria-label="Rotate Right"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline text-[11px] font-semibold">Rotate Right</span>
                    </button>
                  </div>

                  {/* UNDO / REDO */}
                  <div className="hidden sm:flex items-center gap-1 border-r border-slate-200 dark:border-zinc-800 pr-2">
                    <button
                      type="button"
                      onClick={handlePassportUndo}
                      disabled={!canPassportUndo}
                      className={`w-7 h-7 flex items-center justify-center rounded-lg border transition-colors ${
                        canPassportUndo
                          ? "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 cursor-pointer"
                          : "bg-slate-50 dark:bg-zinc-950/30 text-slate-300 dark:text-zinc-700 border-slate-100 dark:border-zinc-800/50 cursor-not-allowed"
                      }`}
                      data-tip="Undo (Ctrl+Z)"
                      data-tip-pos="top"
                      aria-label="Undo"
                    >
                      <Undo className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handlePassportRedo}
                      disabled={!canPassportRedo}
                      className={`w-7 h-7 flex items-center justify-center rounded-lg border transition-colors ${
                        canPassportRedo
                          ? "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 cursor-pointer"
                          : "bg-slate-50 dark:bg-zinc-950/30 text-slate-300 dark:text-zinc-700 border-slate-100 dark:border-zinc-800/50 cursor-not-allowed"
                      }`}
                      data-tip="Redo (Ctrl+Y)"
                      data-tip-pos="top"
                      aria-label="Redo"
                    >
                      <Redo className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* PREVIEW MATTE QUICK TOGGLE (Step 2) */}
                  {currentStep === "bg-clothes" && (
                    <button
                      type="button"
                      onClick={togglePreviewMatte}
                      aria-pressed={previewMatte}
                      className={`h-7 px-2.5 flex items-center justify-center gap-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        previewMatte
                          ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                          : "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800"
                      }`}
                      data-tip="Matte Preview (M)"
                      data-tip-pos="top"
                    >
                      <Contrast className="w-3.5 h-3.5" />
                      <span>Matte</span>
                    </button>
                  )}

                  {/* BEFORE / AFTER COMPARE */}
                  {originalUploadedImage && (
                    <button
                      type="button"
                      aria-pressed={showBeforeAfter}
                      onClick={() => {
                        const next = !showBeforeAfter;
                        setShowBeforeAfter(next);
                        if (next) setPreviewMatte(false);
                      }}
                      className={`h-7 px-2.5 flex items-center justify-center gap-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        showBeforeAfter
                          ? "bg-amber-700 border-amber-700 text-white"
                          : "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800"
                      }`}
                      data-tip="Before / After Compare"
                      data-tip-pos="top"
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Compare</span>
                    </button>
                  )}

                  {/* GUIDELINES TOGGLE */}
                  <button
                    type="button"
                    aria-pressed={showArGuides}
                    onClick={() => setShowArGuides((prev) => !prev)}
                    className={`w-7 h-7 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                      showArGuides
                        ? "bg-amber-700 border-amber-700 text-white"
                        : "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800"
                    }`}
                    data-tip="Face Alignment Guides"
                    data-tip-pos="top"
                    aria-label="Toggle Face Alignment Guides"
                  >
                    <Grid className="w-3.5 h-3.5" />
                  </button>

                  {/* RESET ADJUSTMENTS */}
                  <button
                    type="button"
                    onClick={() => {
                      resetEditorStates();
                    }}
                    className="h-7 px-2 flex items-center justify-center gap-1 bg-red-50 hover:bg-red-100 dark:bg-red-950/20 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 border border-red-200/70 dark:border-red-900/40 rounded-lg transition-colors cursor-pointer"
                    data-tip="Reset All Adjustments"
                    data-tip-pos="top"
                    data-tip-align="right"
                    aria-label="Reset All Adjustments"
                  >
                    <RefreshCcw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline text-[11px] font-semibold">Reset</span>
                  </button>
                </div>

                {/* Pre-load containers for active & original uploaded image elements */}
                <img
                  ref={originalImgRef}
                  src={imageBase64 ?? undefined}
                  className="hidden"
                  alt="Active cache"
                  onLoad={renderEditorCanvas}
                />
                {originalUploadedImage && (
                  <img
                    ref={originalUploadedImgRef}
                    src={originalUploadedImage}
                    className="hidden"
                    alt="Original upload cache"
                    onLoad={() => {
                      if (showBeforeAfter) renderEditorCanvas();
                    }}
                  />
                )}
              </div>
  );
}

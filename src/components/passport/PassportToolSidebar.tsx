import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";

type PassportStep = "upload" | "crop" | "bg-clothes" | "adjust" | "print";

interface PassportToolSidebarProps {
  currentStep: PassportStep;
  cropViewMode: "mouse-crop" | "passport-frame";
  mobileToolsOpen: boolean;
  onHideMobile: () => void;
  onChangeStep: (step: Extract<PassportStep, "crop" | "bg-clothes" | "adjust">) => void;
  onApplyCropAndContinue: () => void;
  onPrintSheet: () => void;
  children: ReactNode;
}

/**
 * Left tool sidebar on desktop and docked bottom sheet on mobile. It owns the
 * mobile header, the scrollable body slot and the pinned step navigation.
 * The three tab panels are passed in as children.
 */
export function PassportToolSidebar({
  currentStep,
  cropViewMode,
  mobileToolsOpen,
  onHideMobile,
  onChangeStep,
  onApplyCropAndContinue,
  onPrintSheet,
  children,
}: PassportToolSidebarProps) {
  return (
    <div
      className={`${
        currentStep === "print"
          ? "hidden"
          : mobileToolsOpen
          ? "flex"
          : "hidden md:flex"
      } order-2 md:order-1 max-h-[30dvh] md:max-h-none md:w-[262px] lg:w-[308px] xl:w-[348px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
    >
              {/* Mobile Docked Tool Sheet Header (Shows active tool name + quick Hide button so photo stays unobstructed) */}
              <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
                <div className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                  <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
                    {currentStep === "crop"
                      ? "1. Crop & Straighten Tools"
                      : currentStep === "bg-clothes"
                      ? "2. Background & Outfit Tools"
                      : "3. Color, Enhance & DOP Tools"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onHideMobile}
                  className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-zinc-800 text-[10px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-0.5 cursor-pointer"
                >
                  <ChevronDown className="w-3 h-3" />
                  <span>Hide</span>
                </button>
              </div>

      {/* Compact Controls Body */}
      <div className="p-3 sm:p-3.5 space-y-3 flex-1 overflow-y-auto">
        {children}
      </div>

              {/* Pinned Bottom Step Navigation (Always Visible Without Scrolling) */}
              <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900 shrink-0 flex gap-2">
                {currentStep === "crop" && (
                  <button
                    type="button"
                    onClick={onApplyCropAndContinue}
                    className="w-full py-2 px-4 bg-amber-700 hover:bg-amber-800 text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <span>
                      {cropViewMode === "mouse-crop"
                        ? "Apply Crop & Continue to Background"
                        : "Continue to Background"}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}

                {currentStep === "bg-clothes" && (
                  <>
                    <button
                      type="button"
                      onClick={() => onChangeStep("crop")}
                      className="flex-1 py-2 px-3 border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1 text-slate-700 dark:text-zinc-300"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" /> Back
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeStep("adjust")}
                      className="flex-1 py-2 px-3 bg-amber-700 hover:bg-amber-800 text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer transition-colors"
                    >
                      <span>Color Adjust</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}

                {currentStep === "adjust" && (
                  <>
                    <button
                      type="button"
                      onClick={() => onChangeStep("bg-clothes")}
                      className="flex-1 py-2 px-3 border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1 text-slate-700 dark:text-zinc-300"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" /> Back
                    </button>
                    <button
                      type="button"
                      onClick={onPrintSheet}
                      className="flex-1 py-2 px-3 bg-amber-700 hover:bg-amber-800 text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer transition-colors"
                    >
                      <span>Print Sheet</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
    </div>
  );
}

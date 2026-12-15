import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Download,
  History,
  Keyboard,
  Minimize2,
  Moon,
  Printer,
  Search,
  Sun,
  Wand2,
  X,
} from "lucide-react";
import type { LocalReprintJob } from "../../utils/draftStorage";
import { printReprintJob } from "../../utils/reprintActions";
import type { ThemeMode } from "../../hooks/useTheme";
import type { StudioAppId } from "./MobileAppDock";

interface MobileMoreSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenApp: (app: Extract<StudioAppId, "image-studio" | "compress">) => void;
  onOpenCommandPalette: () => void;
  reprints: LocalReprintJob[];
  showReprints: boolean;
  onToggleReprints: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenShortcuts: () => void;
}

/** Slide-up mobile sheet: AI Studio, compressor, reprints, theme and shortcuts. */
export function MobileMoreSheet({
  open,
  onClose,
  onOpenApp,
  onOpenCommandPalette,
  reprints,
  showReprints,
  onToggleReprints,
  theme,
  onToggleTheme,
  onOpenShortcuts,
}: MobileMoreSheetProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end md:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="More Studio Tools"
    >
      <button
        type="button"
        aria-label="Close More menu"
        onClick={onClose}
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
      />
      <div className="studio-sheet-enter relative z-10 max-h-[82dvh] overflow-y-auto rounded-t-3xl border-t border-slate-200 bg-white px-4 pt-2.5 pb-safe shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-zinc-700" />
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
              More Studio Tools
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              AI Studio, Image Compressor &amp; Quick Utilities
            </p>
          </div>
          <button
            type="button"
            aria-label="Close More menu"
            onClick={onClose}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Primary Creative Tools Grid */}
        <div className="mb-3 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onOpenApp("image-studio")}
            className="flex min-h-[68px] cursor-pointer items-center gap-2.5 rounded-2xl border border-amber-200/80 bg-amber-50/70 p-3 text-left transition-transform active:scale-[0.98] dark:border-amber-900/50 dark:bg-amber-950/30"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-600 text-white shadow-xs">
              <Wand2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-slate-900 dark:text-zinc-100">
                AI Studio
              </div>
              <div className="truncate text-[10.5px] text-slate-500 dark:text-zinc-400">
                AI Generate &amp; Edit
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onOpenApp("compress")}
            className="flex min-h-[68px] cursor-pointer items-center gap-2.5 rounded-2xl border border-emerald-200/80 bg-emerald-50/70 p-3 text-left transition-transform active:scale-[0.98] dark:border-emerald-900/50 dark:bg-emerald-950/30"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <Minimize2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-slate-900 dark:text-zinc-100">
                Compress
              </div>
              <div className="truncate text-[10.5px] text-slate-500 dark:text-zinc-400">
                Govt KB &amp; Batch
              </div>
            </div>
          </button>
        </div>

        {/* Studio Utilities List */}
        <div className="mb-2 space-y-1.5">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="flex min-h-[46px] w-full cursor-pointer items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs font-semibold text-slate-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
          >
            <span className="flex items-center gap-2.5">
              <Search className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span>Quick Jump / Search All Tools</span>
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
          </button>

          <button
            type="button"
            onClick={onToggleReprints}
            className="flex min-h-[46px] w-full cursor-pointer items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs font-semibold text-slate-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
          >
            <span className="flex items-center gap-2.5">
              <History className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span className="tabular-nums">Quick Reprints ({reprints.length})</span>
            </span>
            {showReprints ? (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {showReprints && (
            <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-950">
              {reprints.length === 0 ? (
                <p className="py-2 text-center text-[11px] text-slate-500 dark:text-zinc-400">
                  No recent print exports saved on this device yet.
                </p>
              ) : (
                reprints.map((job) => (
                  <div
                    key={job.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2 dark:bg-zinc-900"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[11.5px] font-semibold text-slate-800 dark:text-zinc-200">
                        {job.title}
                      </div>
                      <div className="truncate text-[10px] text-slate-500 dark:text-zinc-400">
                        {job.subtitle}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          void printReprintJob(job);
                        }}
                        aria-label={`Reprint ${job.title}`}
                        className="flex min-h-[36px] cursor-pointer items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                      >
                        <Printer className="h-3 w-3" />
                        <span>Print</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const url = URL.createObjectURL(job.blob);
                          const link = document.createElement("a");
                          link.href = url;
                          link.download = job.filename;
                          link.click();
                          setTimeout(() => URL.revokeObjectURL(url), 5000);
                        }}
                        aria-label={`Save ${job.title}`}
                        className="flex min-h-[36px] cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              {theme === "dark" ? (
                <Sun className="w-4 h-4 text-amber-500" />
              ) : (
                <Moon className="w-4 h-4 text-slate-600" />
              )}
              <span>Appearance: {theme === "dark" ? "Dark Mode" : "Light Mode"}</span>
            </span>
            <span className="text-[10.5px] font-bold text-amber-600 dark:text-amber-400">
              Switch
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenShortcuts}
            className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              <Keyboard className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Keyboard Shortcuts &amp; Tips</span>
            </span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          </button>
        </div>
      </div>
    </div>
  );
}

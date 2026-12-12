import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Download,
  History,
  Keyboard,
  Minimize2,
  Moon,
  Search,
  Sun,
  Wand2,
  X,
} from "lucide-react";
import type { LocalReprintJob } from "../../utils/draftStorage";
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
      className="md:hidden fixed inset-0 z-50 flex flex-col justify-end"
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
      <div className="relative z-10 bg-white dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800 rounded-t-3xl px-4 pt-2.5 pb-safe shadow-2xl max-h-[82dvh] overflow-y-auto">
        <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-zinc-700 mx-auto mb-3" />
        <div className="flex items-center justify-between mb-3">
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
            className="w-9 h-9 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Primary Creative Tools Grid */}
        <div className="grid grid-cols-2 gap-2.5 mb-3">
          <button
            type="button"
            onClick={() => onOpenApp("image-studio")}
            className="min-h-[68px] p-3 rounded-2xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/30 flex items-center gap-2.5 text-left cursor-pointer active:scale-[0.98] transition-transform"
          >
            <div className="w-10 h-10 rounded-xl bg-amber-700 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Wand2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 dark:text-zinc-100 truncate">
                AI Studio
              </div>
              <div className="text-[10.5px] text-slate-500 dark:text-zinc-400 truncate">
                AI Generate &amp; Edit
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onOpenApp("compress")}
            className="min-h-[68px] p-3 rounded-2xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center gap-2.5 text-left cursor-pointer active:scale-[0.98] transition-transform"
          >
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Minimize2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 dark:text-zinc-100 truncate">
                Compress
              </div>
              <div className="text-[10.5px] text-slate-500 dark:text-zinc-400 truncate">
                Govt KB &amp; Batch
              </div>
            </div>
          </button>
        </div>

        {/* Studio Utilities List */}
        <div className="space-y-1.5 mb-2">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              <Search className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Quick Jump / Search All Tools</span>
            </span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          </button>

          <button
            type="button"
            onClick={onToggleReprints}
            className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              <History className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Quick Reprints ({reprints.length})</span>
            </span>
            {showReprints ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {showReprints && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-2 space-y-1.5">
              {reprints.length === 0 ? (
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 text-center py-2">
                  No recent print exports saved on this device yet.
                </p>
              ) : (
                reprints.map((job) => (
                  <div
                    key={job.id}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-zinc-900"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-800 dark:text-zinc-200 truncate">
                        {job.title}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                        {job.subtitle}
                      </div>
                    </div>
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
                      className="shrink-0 min-h-[36px] px-2.5 py-1 rounded-lg bg-amber-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Save</span>
                    </button>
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

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useRef, useState } from "react";
import {
  History,
  Download,
  Printer,
  Trash2,
  ShieldAlert,
  FileText,
  CreditCard,
  Grid,
  Check,
  X,
} from "lucide-react";
import {
  LocalReprintJob,
  MAX_REPRINT_JOBS,
  listReprintJobs,
  deleteReprintJob,
  clearAllWorkspaceDrafts,
  REPRINT_SYNC_EVENT,
} from "../utils/draftStorage";
import {
  downloadReprintJob,
  formatReprintAgo,
  formatReprintBytes,
  printReprintJob,
} from "../utils/reprintActions";

interface QuickReprintPopoverProps {
  onWipedAllData?: () => void;
}

export const QuickReprintPopover: React.FC<QuickReprintPopoverProps> = ({
  onWipedAllData,
}) => {
  const [open, setOpen] = useState(false);
  const [jobs, setJobs] = useState<LocalReprintJob[]>([]);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [wipedToast, setWipedToast] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const wipedToastTimerRef = useRef<number | null>(null);
  const panelId = useId();
  const refreshSeqRef = useRef(0);

  const closeAndRestoreFocus = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const refreshJobs = async () => {
    const seq = ++refreshSeqRef.current;
    const list = await listReprintJobs();
    if (seq !== refreshSeqRef.current) return;
    setJobs(list.slice(0, MAX_REPRINT_JOBS));
  };

  useEffect(() => {
    refreshJobs();
    const onSync = () => {
      refreshJobs();
    };
    window.addEventListener(REPRINT_SYNC_EVENT, onSync);
    return () => {
      window.removeEventListener(REPRINT_SYNC_EVENT, onSync);
      if (wipedToastTimerRef.current !== null) {
        window.clearTimeout(wipedToastTimerRef.current);
        wipedToastTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setConfirmWipe(false);
      setErrorMsg(null);
      return;
    }
    refreshJobs();
    panelRef.current?.focus({ preventScroll: true });
    const onOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        closeAndRestoreFocus();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        closeAndRestoreFocus();
      }
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleDeleteJob = async (id: string) => {
    refreshSeqRef.current += 1;
    setErrorMsg(null);
    setJobs((prev) => prev.filter((j) => j.id !== id));
    try {
      await deleteReprintJob(id);
    } catch {
      setErrorMsg("Could not remove that job from local storage. It is still saved on this PC.");
      await refreshJobs();
    }
  };

  const handleConfirmWipeAll = async () => {
    setErrorMsg(null);
    try {
      await clearAllWorkspaceDrafts();
    } catch {
      setErrorMsg(
        "Could not wipe local data from this browser. Your drafts and reprints are still saved. Close other tabs using the app and try again."
      );
      await refreshJobs();
      return;
    }
    try {
      window.localStorage.removeItem("photopdf_wifi_scanner_ip");
    } catch {
      // ignore storage restrictions
    }
    refreshSeqRef.current += 1;
    setJobs([]);
    setConfirmWipe(false);
    setWipedToast(true);
    onWipedAllData?.();
    window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });
    if (wipedToastTimerRef.current !== null) {
      window.clearTimeout(wipedToastTimerRef.current);
    }
    wipedToastTimerRef.current = window.setTimeout(() => {
      setWipedToast(false);
      wipedToastTimerRef.current = null;
    }, 2600);
  };

  const categoryIcon = (cat: LocalReprintJob["category"]) => {
    if (cat === "passport-sheet") return <Grid className="w-3.5 h-3.5 text-amber-600" />;
    if (cat === "pvc-sheet") return <CreditCard className="w-3.5 h-3.5 text-emerald-600" />;
    return <FileText className="w-3.5 h-3.5 text-blue-600" />;
  };

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Reprints — Quick Reprint Queue, ${jobs.length} saved ${jobs.length === 1 ? "job" : "jobs"}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={panelId}
        title={`Quick Reprint Queue (Last ${MAX_REPRINT_JOBS} local exports) & Privacy Data Wipe`}
        className={`h-8 px-2.5 rounded-lg border text-[11.5px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
          jobs.length > 0
            ? "border-amber-500/50 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-950/50"
            : "border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-900 hover:bg-slate-200 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300"
        }`}
      >
        <History className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden xl:inline">Reprints</span>
        {jobs.length > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-amber-700 text-white text-[11px] font-bold leading-4 tabular-nums">
            {jobs.length}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Quick Reprint Queue"
          tabIndex={-1}
          className="fixed inset-x-3 top-14 z-50 w-auto max-w-[calc(100vw-24px)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl shadow-2xl overflow-hidden text-xs outline-none"
        >
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-zinc-950/60">
            <div>
              <h3 className="font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                Quick Reprint Queue
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Last {MAX_REPRINT_JOBS} exported sheets stored locally on this PC
              </p>
            </div>
            <button
              type="button"
              onClick={closeAndRestoreFocus}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-slate-400 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:hover:text-zinc-200 cursor-pointer"
              aria-label="Close Quick Reprint Queue"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800">
            {jobs.length === 0 ? (
              <div className="px-4 py-7 text-center text-slate-500 dark:text-zinc-400">
                <History className="w-6 h-6 mx-auto mb-1.5 opacity-40" />
                <p className="font-semibold text-slate-700 dark:text-zinc-300">
                  No recent print jobs yet
                </p>
                <p className="text-[11px] mt-0.5">
                  Exported Passport Sheets, PVC Cards, and Scanned PDFs appear here automatically for instant 1-click reprint.
                </p>
              </div>
            ) : (
              jobs.map((job) => (
                <div
                  key={job.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-zinc-800/40 transition-colors"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="mt-0.5 p-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 shrink-0">
                      {categoryIcon(job.category)}
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-zinc-100 truncate">
                        {job.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                        {job.subtitle} · {formatReprintBytes(job.sizeBytes)} · {formatReprintAgo(job.createdAt)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => printReprintJob(job)}
                      className="min-h-[44px] sm:min-h-[32px] px-2.5 sm:px-2 py-1 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-zinc-900"
                      title={`Direct Print ${job.filename}`}
                    >
                      <Printer className="w-3 h-3" aria-hidden="true" />
                      <span>Print</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadReprintJob(job)}
                      className="min-h-[44px] sm:min-h-[32px] px-2.5 sm:px-2 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-zinc-900"
                      title={`Download ${job.filename}`}
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      <span>
                        {job.mimeType === "application/pdf" || /\.pdf$/i.test(job.filename)
                          ? "PDF"
                          : job.mimeType === "image/png" || /\.png$/i.test(job.filename)
                          ? "PNG"
                          : job.mimeType === "image/jpeg" || /\.jpe?g$/i.test(job.filename)
                          ? "JPG"
                          : "Save"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteJob(job.id)}
                      className="flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-md text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-400 dark:hover:bg-rose-950/40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                      title="Remove from queue"
                      aria-label="Remove job"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* CSC Shop Privacy Footer */}
          <div className="p-3 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
            {errorMsg && (
              <div
                role="alert"
                className="mb-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-medium leading-relaxed text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
              >
                {errorMsg}
              </div>
            )}
            {wipedToast ? (
              <div
                role="status"
                aria-live="polite"
                className="py-1.5 px-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold flex items-center justify-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>All local customer drafts &amp; reprints wiped cleanly!</span>
              </div>
            ) : confirmWipe ? (
              <div className="space-y-2">
                <p className="text-[11px] text-rose-700 dark:text-rose-300 font-semibold">
                  Delete all saved Passport drafts, Scanned docs, PVC batches &amp; Reprint queue?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleConfirmWipeAll()}
                    className="min-h-[44px] sm:min-h-[36px] flex-1 py-1.5 px-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900"
                  >
                    Yes, Wipe Everything
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmWipe(false)}
                    className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmWipe(true)}
                className="min-h-[44px] sm:min-h-[36px] w-full py-1.5 px-2.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/25 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-rose-700 dark:text-rose-300 font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Wipe All Local Customer Data (Privacy)</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

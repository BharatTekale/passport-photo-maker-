/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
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
  listReprintJobs,
  deleteReprintJob,
  clearAllWorkspaceDrafts,
  REPRINT_SYNC_EVENT,
} from "../utils/draftStorage";

interface QuickReprintPopoverProps {
  onWipedAllData?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAgo(ts: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export const QuickReprintPopover: React.FC<QuickReprintPopoverProps> = ({
  onWipedAllData,
}) => {
  const [open, setOpen] = useState(false);
  const [jobs, setJobs] = useState<LocalReprintJob[]>([]);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [wipedToast, setWipedToast] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const refreshJobs = async () => {
    const list = await listReprintJobs();
    setJobs(list);
  };

  useEffect(() => {
    refreshJobs();
    const onSync = () => {
      refreshJobs();
    };
    window.addEventListener(REPRINT_SYNC_EVENT, onSync);
    return () => window.removeEventListener(REPRINT_SYNC_EVENT, onSync);
  }, []);

  useEffect(() => {
    if (!open) {
      setConfirmWipe(false);
      return;
    }
    refreshJobs();
    const onOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [open]);

  const handleDownloadJob = (job: LocalReprintJob) => {
    const url = URL.createObjectURL(job.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = job.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handlePrintJob = (job: LocalReprintJob) => {
    const url = URL.createObjectURL(job.blob);
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.position = "fixed";
    iframe.style.left = "-9999px";
    iframe.style.top = "-9999px";
    iframe.style.width = "210mm";
    iframe.style.height = "297mm";
    iframe.style.opacity = "0";
    iframe.style.pointerEvents = "none";
    iframe.style.border = "0";

    let cleaned = false;
    let fallbackTimer = 0;
    let postPrintTimer = 0;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.clearTimeout(fallbackTimer);
      window.clearTimeout(postPrintTimer);
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      URL.revokeObjectURL(url);
    };

    iframe.onload = () => {
      window.clearTimeout(fallbackTimer);
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        handleDownloadJob(job);
      }
      postPrintTimer = window.setTimeout(cleanup, 60_000);
    };

    iframe.onerror = () => {
      handleDownloadJob(job);
      cleanup();
    };

    // Safety fallback if browser blocks embedded PDF iframe without firing onload/onerror
    fallbackTimer = window.setTimeout(() => {
      handleDownloadJob(job);
      cleanup();
    }, 10_000);

    iframe.src = url;
    document.body.appendChild(iframe);
  };

  const handleDeleteJob = async (id: string) => {
    await deleteReprintJob(id);
    setJobs((prev) => prev.filter((j) => j.id !== id));
  };

  const handleConfirmWipeAll = async () => {
    await clearAllWorkspaceDrafts();
    try {
      window.localStorage.removeItem("photopdf_wifi_scanner_ip");
    } catch {
      // ignore storage restrictions
    }
    setJobs([]);
    setConfirmWipe(false);
    setWipedToast(true);
    onWipedAllData?.();
    setTimeout(() => setWipedToast(false), 2600);
  };

  const categoryIcon = (cat: LocalReprintJob["category"]) => {
    if (cat === "passport-sheet") return <Grid className="w-3.5 h-3.5 text-amber-600" />;
    if (cat === "pvc-sheet") return <CreditCard className="w-3.5 h-3.5 text-emerald-600" />;
    return <FileText className="w-3.5 h-3.5 text-blue-600" />;
  };

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Quick Reprint Queue (Last 5 local exports) & Privacy Data Wipe"
        className={`h-8 px-2.5 rounded-lg border text-[11.5px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
          jobs.length > 0
            ? "border-amber-500/50 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-950/50"
            : "border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-900 hover:bg-slate-200 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300"
        }`}
      >
        <History className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden xl:inline">Reprints</span>
        {jobs.length > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-amber-600 text-white text-[10px] font-bold leading-4 tabular-nums">
            {jobs.length}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 z-50 w-80 sm:w-96 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl shadow-2xl overflow-hidden text-xs">
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-zinc-950/60">
            <div>
              <h4 className="font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-amber-600" />
                Quick Reprint Queue
              </h4>
              <p className="text-[10.5px] text-slate-500 dark:text-zinc-400">
                Last 5 exported sheets stored locally on this PC
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 cursor-pointer"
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
                      <p className="text-[10.5px] text-slate-500 dark:text-zinc-400 truncate">
                        {job.subtitle} · {formatBytes(job.sizeBytes)} · {formatAgo(job.createdAt)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handlePrintJob(job)}
                      className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      title={`Direct Print ${job.filename}`}
                    >
                      <Printer className="w-3 h-3" />
                      <span>Print</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadJob(job)}
                      className="px-2 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      title={`Download ${job.filename}`}
                    >
                      <Download className="w-3 h-3" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteJob(job.id)}
                      className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      title="Remove from queue"
                      aria-label="Remove job"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* CSC Shop Privacy Footer */}
          <div className="p-3 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
            {wipedToast ? (
              <div className="py-1.5 px-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold flex items-center justify-center gap-1.5">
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
                    onClick={handleConfirmWipeAll}
                    className="flex-1 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
                  >
                    Yes, Wipe Everything
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmWipe(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmWipe(true)}
                className="w-full py-1.5 px-2.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/25 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-rose-700 dark:text-rose-300 font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Wipe All Local Customer Data (Privacy)</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

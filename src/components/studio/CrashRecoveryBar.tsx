import { useState } from "react";
import { History, ShieldAlert, X } from "lucide-react";
import { DraftSummary } from "../../utils/draftStorage";
import { ConfirmDialog } from "../ui/ConfirmDialog";

interface CrashRecoveryBarProps {
  visibleRecoveryDrafts: DraftSummary[];
  onResumeDraft: (draft: DraftSummary) => Promise<void>;
  onWipeLocalData: () => Promise<void>;
  onDismiss: () => void;
}

export function CrashRecoveryBar({
  visibleRecoveryDrafts,
  onResumeDraft,
  onWipeLocalData,
  onDismiss,
}: CrashRecoveryBarProps) {
  const [showWipeConfirm, setShowWipeConfirm] = useState(false);

  if (visibleRecoveryDrafts.length === 0) return null;

  return (
    <>
      <div className="shrink-0 border-b border-amber-200/80 bg-amber-50/95 px-2.5 py-1.5 dark:border-amber-900/50 dark:bg-amber-950/35 sm:px-5">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-0.5 sm:pb-0">
            <span className="hidden shrink-0 items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200 sm:inline-flex">
              <History className="h-3.5 w-3.5 text-amber-600" />
              <span>Saved Session:</span>
            </span>
            <History className="h-3.5 w-3.5 shrink-0 text-amber-600 sm:hidden" aria-hidden="true" />
            {visibleRecoveryDrafts.map((d) => (
              <button
                key={d.key}
                type="button"
                onClick={() => void onResumeDraft(d)}
                className="inline-flex min-h-[44px] sm:min-h-[34px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-lg bg-amber-700 px-2.5 py-1 text-[11.5px] font-bold text-white shadow-xs transition-colors hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 disabled:opacity-60"
              >
                Resume {d.label}
              </button>
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setShowWipeConfirm(true)}
              aria-label="Wipe saved local drafts"
              aria-haspopup="dialog"
              className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:text-rose-300 dark:hover:bg-rose-950/50"
              title="Wipe all saved customer drafts and reprints from this browser"
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Wipe Local Data</span>
              <span className="sm:hidden">Wipe</span>
            </button>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss saved session banner"
              className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg text-amber-800 transition-colors hover:bg-amber-200/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:text-amber-300 dark:hover:bg-amber-900/50 sm:h-8 sm:w-auto sm:px-2"
            >
              <X className="h-4 w-4 sm:hidden" />
              <span className="hidden text-[11px] font-semibold sm:inline">Dismiss</span>
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={showWipeConfirm}
        title="Wipe all saved local data?"
        description="This permanently deletes saved Passport drafts, scanned documents, PVC batches, Wi-Fi scanner settings, and the Quick Reprint queue from this browser. This action cannot be undone."
        confirmLabel="Yes, Wipe Everything"
        cancelLabel="Cancel"
        tone="danger"
        onConfirm={onWipeLocalData}
        onClose={() => setShowWipeConfirm(false)}
      />
    </>
  );
}

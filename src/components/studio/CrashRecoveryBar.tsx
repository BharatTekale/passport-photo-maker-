import { History, ShieldAlert } from "lucide-react";
import { DraftSummary } from "../../utils/draftStorage";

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
  if (visibleRecoveryDrafts.length === 0) return null;

  return (
    <div className="bg-amber-50/95 dark:bg-amber-950/35 border-b border-amber-200/80 dark:border-amber-900/50 px-3 sm:px-5 py-1.5 shrink-0">
      <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
            <History className="w-3.5 h-3.5 text-amber-600" />
            <span>Auto-Saved Session Found:</span>
          </span>
          {visibleRecoveryDrafts.map((d) => (
            <button
              key={d.key}
              type="button"
              onClick={() => void onResumeDraft(d)}
              className="px-2.5 py-0.5 rounded-md bg-amber-700 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer transition-colors"
            >
              Resume {d.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void onWipeLocalData()}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
            title="Wipe all saved customer drafts and reprints from this browser"
          >
            <ShieldAlert className="w-3 h-3" />
            <span>Wipe Local Data</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}

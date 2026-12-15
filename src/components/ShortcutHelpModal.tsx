/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from "react";
import { X, Keyboard } from "lucide-react";

interface ShortcutHelpModalProps {
  open?: boolean;
  onClose: () => void;
}

const SHORTCUT_ROWS: Array<{ keys: string; action: string; scope: string }> = [
  { keys: "Ctrl + K", action: "Open Quick Tool Switcher & Command Palette", scope: "All Workspaces" },
  { keys: "Alt + H", action: "Close Active Tool & Return to All Tools Home", scope: "Any Open Tool" },
  { keys: "Ctrl + P", action: "Open Print Preview / Direct Print", scope: "Scanner · PVC · Passport" },
  { keys: "Ctrl + Z", action: "Undo last crop, corner, or filter edit", scope: "Scanner · PVC · Passport" },
  { keys: "Ctrl + Y", action: "Redo undone edit", scope: "Scanner · PVC · Passport" },
  { keys: "Ctrl + V", action: "Paste scanned image directly from clipboard", scope: "Document Scanner" },
  { keys: "← / →", action: "Switch to previous / next scanned page", scope: "Document Scanner · Preview" },
  { keys: "Delete", action: "Remove currently selected scanned page", scope: "Document Scanner" },
  { keys: "?", action: "Toggle Keyboard Shortcuts Cheatsheet", scope: "All Workspaces" },
];

export const ShortcutHelpModal: React.FC<ShortcutHelpModalProps> = ({ open = true, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-amber-700 text-white">
              <Keyboard className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                Operator Keyboard Shortcuts
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Fast keyboard workflow for studio &amp; CSC counters
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts dialog"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 divide-y divide-slate-100 dark:divide-zinc-800 text-xs">
          {SHORTCUT_ROWS.map((row) => (
            <div key={row.keys} className="py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800 dark:text-zinc-100">{row.action}</div>
                <div className="text-[10.5px] text-slate-500 dark:text-zinc-400">{row.scope}</div>
              </div>
              <kbd className="px-2 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 font-mono text-[11px] font-bold text-slate-700 dark:text-zinc-200 whitespace-nowrap shrink-0">
                {row.keys}
              </kbd>
            </div>
          ))}
        </div>

        <div className="px-4 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};

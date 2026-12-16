/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { X, Keyboard } from "lucide-react";
import { Modal } from "./ui/Modal";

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
  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="shortcut-help-title"
      initialFocus="panel"
      overlayClassName="items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
      panelClassName="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-zinc-800">
        <div className="flex min-w-0 items-center gap-2">
          <div className="rounded-lg bg-amber-700 p-1.5 text-white" aria-hidden="true">
            <Keyboard className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 id="shortcut-help-title" className="text-sm font-bold text-slate-900 dark:text-zinc-100">
              Operator Keyboard Shortcuts
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Fast keyboard workflow for studio &amp; CSC counters
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close shortcuts dialog"
          className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:hover:bg-zinc-800 dark:focus-visible:ring-offset-zinc-900"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="max-h-[60dvh] divide-y divide-slate-100 overflow-y-auto p-4 text-xs dark:divide-zinc-800">
        {SHORTCUT_ROWS.map((row) => (
          <div key={row.keys} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="font-semibold text-slate-800 dark:text-zinc-100">{row.action}</div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-400">{row.scope}</div>
            </div>
            <kbd className="shrink-0 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] font-bold text-slate-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200">
              {row.keys}
            </kbd>
          </div>
        ))}
      </div>

      <div className="flex justify-end border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/50">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] cursor-pointer rounded-lg bg-amber-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 sm:min-h-[36px] dark:focus-visible:ring-offset-zinc-900"
        >
          Got it
        </button>
      </div>
    </Modal>
  );
};

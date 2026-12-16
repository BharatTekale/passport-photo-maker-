/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared toast/status primitive with polite live region announcement and auto-dismiss.
 */

import React, { useEffect } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

export type ToastTone = "success" | "error" | "info";

interface ToastProps {
  message: string | null;
  tone?: ToastTone;
  onDismiss?: () => void;
  durationMs?: number;
}

export const Toast: React.FC<ToastProps> = ({
  message,
  tone = "success",
  onDismiss,
  durationMs = 4000,
}) => {
  useEffect(() => {
    if (!message || !onDismiss || durationMs <= 0) return;
    const timer = window.setTimeout(onDismiss, durationMs);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss, durationMs]);

  if (!message) return null;

  const toneClasses =
    tone === "error"
      ? "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/80 dark:text-rose-200"
      : tone === "info"
      ? "border-slate-300 bg-white text-slate-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
      : "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-200";

  const Icon = tone === "error" ? AlertTriangle : tone === "info" ? Info : CheckCircle2;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-20 z-[130] flex justify-center px-3 sm:bottom-6"
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? "assertive" : "polite"}
    >
      <div
        className={`studio-enter pointer-events-auto flex max-w-md items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold shadow-xl ${toneClasses}`}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{message}</span>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="ml-1 inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current sm:h-8 sm:w-8"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
};

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LocalReprintJob } from "./draftStorage";

/** Human-friendly relative time for locally stored reprint jobs. */
export function formatReprintAgo(timestamp: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - timestamp) / 60000));
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? "Yesterday" : `${days}d ago`;
}

export function formatReprintBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Download a locally saved job without round-tripping through any server. */
export function downloadReprintJob(job: LocalReprintJob): void {
  const url = URL.createObjectURL(job.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = job.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Sends a saved print-ready job straight to the browser print dialog.
 * Falls back to a normal download if an embedded viewer cannot print.
 */
export function printReprintJob(job: LocalReprintJob): void {
  const isMobilePdf =
    typeof navigator !== "undefined" &&
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  if (isMobilePdf) {
    downloadReprintJob(job);
    return;
  }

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
    window.removeEventListener("afterprint", cleanup);
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    URL.revokeObjectURL(url);
  };

  window.addEventListener("afterprint", cleanup, { once: true });

  iframe.onload = () => {
    window.clearTimeout(fallbackTimer);
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      downloadReprintJob(job);
      cleanup();
      return;
    }
    postPrintTimer = window.setTimeout(cleanup, 60_000);
  };

  iframe.onerror = () => {
    downloadReprintJob(job);
    cleanup();
  };

  // Safety fallback when a browser blocks an embedded PDF viewer without
  // firing either onload or onerror.
  fallbackTimer = window.setTimeout(() => {
    downloadReprintJob(job);
    cleanup();
  }, 10_000);

  iframe.src = url;
  document.body.appendChild(iframe);
}

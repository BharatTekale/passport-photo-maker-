/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, runtime-agnostic PDF page range parser and byte formatting helpers.
 * Kept separate from pdfjs-dist worker imports so Node/CLI tests and workers
 * can verify range math without browser bundler hooks.
 */

export interface PageRangeResult {
  pages: number[];
  error: string | null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function parsePageRange(rangeStr: string, totalPages: number): PageRangeResult {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return { pages: [], error: "PDF has no valid pages." };
  }

  const trimmed = rangeStr.trim();
  if (!trimmed) {
    return { pages: Array.from({ length: totalPages }, (_, i) => i + 1), error: null };
  }

  const pageSet = new Set<number>();
  const tokens = trimmed.split(",").map((t) => t.trim()).filter(Boolean);
  const strictIntRe = /^\d+$/;

  for (const token of tokens) {
    if (token.includes("-")) {
      const parts = token.split("-").map((p) => p.trim());
      if (parts.length !== 2 || !strictIntRe.test(parts[0]) || !strictIntRe.test(parts[1])) {
        return { pages: [], error: `Invalid range "${token}". Use format like 1-3, 5.` };
      }
      const start = Number(parts[0]);
      const end = Number(parts[1]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < 1) {
        return { pages: [], error: `Invalid numbers in "${token}".` };
      }
      if (start > totalPages || end > totalPages) {
        return { pages: [], error: `Range "${token}" exceeds total pages (${totalPages}).` };
      }
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let i = lo; i <= hi; i++) pageSet.add(i);
    } else {
      if (!strictIntRe.test(token)) {
        return { pages: [], error: `Invalid page "${token}". Use whole numbers like 1, 3-5.` };
      }
      const num = Number(token);
      if (!Number.isSafeInteger(num) || num < 1 || num > totalPages) {
        return { pages: [], error: `Page "${token}" is out of range (1–${totalPages}).` };
      }
      pageSet.add(num);
    }
  }

  const pages = Array.from(pageSet).sort((a, b) => a - b);
  return pages.length ? { pages, error: null } : { pages: [], error: "No valid pages selected." };
}

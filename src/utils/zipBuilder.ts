/**
 * Unified ZIP Archive Builder backed by JSZip
 * Keeps a clean, backward-compatible createZipArchive() API while avoiding
 * duplicate ZIP encoder implementations across the codebase.
 */

import JSZip from "jszip";

export interface ZipEntryInput {
  filename: string;
  blob: Blob;
}

const WINDOWS_RESERVED_NAME_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

export function sanitizeZipEntryName(rawName: string): string {
  const cleaned = String(rawName || "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/^[\s._]+|[\s.]+$/g, "")
    .slice(0, 120);

  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "file.bin";
  }
  if (WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    return `file_${cleaned}`;
  }
  return cleaned;
}

function deduplicateName(rawName: string, seen: Set<string>): string {
  const sanitized = sanitizeZipEntryName(rawName);
  if (!seen.has(sanitized.toLowerCase())) {
    seen.add(sanitized.toLowerCase());
    return sanitized;
  }
  const dotIdx = sanitized.lastIndexOf(".");
  const base = dotIdx > 0 ? sanitized.slice(0, dotIdx) : sanitized;
  const ext = dotIdx > 0 ? sanitized.slice(dotIdx) : "";
  let counter = 2;
  while (seen.has(`${base}_${counter}${ext}`.toLowerCase())) {
    counter++;
  }
  const unique = `${base}_${counter}${ext}`;
  seen.add(unique.toLowerCase());
  return unique;
}

export async function createZipArchive(entries: ZipEntryInput[]): Promise<Blob> {
  const zip = new JSZip();
  const seenNames = new Set<string>();

  for (const entry of entries) {
    const safeName = deduplicateName(entry.filename, seenNames);
    const data = await entry.blob.arrayBuffer();
    zip.file(safeName, data, { compression: "STORE" });
  }

  return await zip.generateAsync({ type: "blob" });
}

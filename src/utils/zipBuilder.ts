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

function deduplicateName(rawName: string, seen: Set<string>): string {
  const sanitized = rawName.replace(/[\\/:*?"<>|]+/g, "_").trim() || "file.bin";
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

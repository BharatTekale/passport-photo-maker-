/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Cross-platform Web Share API helper (WhatsApp / Android / iOS / Desktop share sheet)
 * with graceful automatic download fallback on unsupported browsers.
 */

export function canNativeShareFiles(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
    return false;
  }
  return typeof navigator.canShare === "function";
}

export async function dataUrlToFile(dataUrl: string, filename: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], filename, { type: blob.type || "image/jpeg" });
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Shares a generated photo/PDF directly to WhatsApp or the OS Share Sheet when supported;
 * falls back cleanly to standard file download on desktop browsers without file-share support.
 * Returns "shared" | "cancelled" | "downloaded".
 */
export async function shareOrDownloadBlob(
  blob: Blob,
  filename: string,
  title: string,
  text?: string
): Promise<"shared" | "cancelled" | "downloaded"> {
  const file = new File([blob], filename, {
    type: blob.type || "application/octet-stream",
  });

  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function"
  ) {
    try {
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title,
          text: text || title,
        });
        return "shared";
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        return "cancelled";
      }
      // Fall through to direct download on unsupported platforms / iframe restrictions
    }
  }

  triggerFileDownload(blob, filename);
  return "downloaded";
}

export async function shareOrDownloadDataUrl(
  dataUrl: string,
  filename: string,
  title: string,
  text?: string
): Promise<"shared" | "cancelled" | "downloaded"> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return shareOrDownloadBlob(blob, filename, title, text);
}

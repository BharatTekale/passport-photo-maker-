/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Centralized Blob & Object URL Memory Pool.
 *
 * Storing multi-page high-resolution scans and passport photos as Blobs with
 * managed Object URLs avoids ~33% Base64 encoding overhead and duplicate JS
 * string copies on 4GB/8GB studio PCs.
 */

const activeUrls = new Set<string>();

export function createManagedObjectUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  activeUrls.add(url);
  return url;
}

export function revokeManagedObjectUrl(url: string | null | undefined): void {
  if (!url || !url.startsWith("blob:")) return;
  if (activeUrls.has(url)) {
    activeUrls.delete(url);
  }
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore already-revoked URLs
  }
}

export function revokeAllManagedObjectUrls(): void {
  for (const url of activeUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  activeUrls.clear();
}

export function getManagedUrlCount(): number {
  return activeUrls.size;
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  if (dataUrl.startsWith("blob:")) {
    const res = await fetch(dataUrl);
    if (!res.ok) {
      throw new Error(`Failed to read object URL (${res.status})`);
    }
    return await res.blob();
  }
  const commaIdx = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || commaIdx === -1) {
    throw new Error("Invalid data URL");
  }
  const meta = dataUrl.slice(5, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const isBase64 = /;base64$/i.test(meta);
  const mime = meta.split(";")[0]?.trim() || "image/jpeg";

  if (!isBase64) {
    let decoded = body;
    try {
      decoded = decodeURIComponent(body);
    } catch {
      // Fallback for unescaped '%' sequences (e.g. inline SVG width="100%")
      decoded = body;
    }
    return new Blob([decoded], { type: mime });
  }

  const cleanBase64 = body.replace(/\s+/g, "");
  const binStr = atob(cleanBase64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read Blob as DataURL"));
    reader.readAsDataURL(blob);
  });
}

export async function urlOrDataToBlob(src: string): Promise<Blob> {
  if (src.startsWith("blob:") || src.startsWith("http:") || src.startsWith("https:")) {
    const res = await fetch(src);
    if (!res.ok) {
      throw new Error(`Failed to load image resource (${res.status})`);
    }
    return await res.blob();
  }
  return await dataUrlToBlob(src);
}

export async function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: "image/jpeg" | "image/png" | "image/webp" = "image/jpeg",
  quality = 0.92
): Promise<Blob> {
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas serialization returned null"));
      },
      mimeType,
      quality
    );
  });
}

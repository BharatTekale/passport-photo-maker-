/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** Returns the file extension matching a data URL's declared image MIME type. */
export function getImageExtensionFromDataUrl(dataUrl: string): string {
  const match = /^data:image\/([a-zA-Z0-9.+-]+)[;,]/i.exec(dataUrl || "");
  const subtype = (match?.[1] || "png").toLowerCase();
  if (subtype === "jpeg" || subtype === "jpg" || subtype === "pjpeg") return "jpg";
  if (subtype === "webp") return "webp";
  if (subtype === "gif") return "gif";
  if (subtype === "bmp" || subtype === "x-ms-bmp") return "bmp";
  if (subtype === "svg+xml" || subtype === "svg") return "svg";
  if (subtype === "avif") return "avif";
  return "png";
}

/** Returns the image MIME type declared by a data URL. */
export function getImageMimeFromDataUrl(dataUrl: string): string {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+)[;,]/i.exec(dataUrl || "");
  return (match?.[1] || "image/png").toLowerCase();
}

/** Matches the server-side 28M-character (~21 MB decoded) image payload ceiling. */
export const MAX_AI_IMAGE_DATA_URL_LENGTH = 28 * 1024 * 1024;
export const AI_IMAGE_TOO_LARGE_MESSAGE =
  "Image is too large for AI processing (maximum about 21 MB). Compress or resize the photo and try again.";

/** Client-side pre-check so oversized images fail fast with a clear message. */
export function isAiImageDataUrlOversized(dataUrl: string | null | undefined): boolean {
  return typeof dataUrl === "string" && dataUrl.length > MAX_AI_IMAGE_DATA_URL_LENGTH;
}

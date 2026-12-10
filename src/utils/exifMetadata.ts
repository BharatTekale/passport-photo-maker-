/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only binary EXIF / JFIF / PNG pHYs / WebP EXIF metadata extractor
 * and Print Quality / Optimal Print Size evaluator.
 * Never mutates or re-encodes the original uploaded image.
 */

import { PASSPORT_SIZES, PassportSize } from "../types";

export type PrintQualityLevel = "high" | "medium" | "low";

export interface ImageExifMetadata {
  fileName: string;
  fileSizeBytes: number;
  fileSizeFormatted: string;
  mimeType: string;
  formatLabel: string;
  width: number;
  height: number;
  megapixels: number;
  aspectRatioLabel: string;

  // Embedded EXIF / container fields (null when absent — handled gracefully)
  cameraMake: string | null;
  cameraModel: string | null;
  cameraDisplay: string | null;
  dateTakenRaw: string | null;
  dateTakenFormatted: string | null;
  embeddedDpiX: number | null;
  embeddedDpiY: number | null;
  dpiSource: "EXIF" | "JFIF" | "PNG pHYs" | null;
  exposureSummary: string | null;
  orientation: number | null;

  hasExif: boolean;
  missingExifReason: string | null;
}

export interface PrintPresetOption {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
}

export const GENERAL_PRINT_PRESETS: PrintPresetOption[] = [
  { id: "passport-35x45", label: "Passport (35×45 mm)", widthMm: 35, heightMm: 45 },
  { id: "visa-51x51", label: "2×2 in Visa (51×51 mm)", widthMm: 51, heightMm: 51 },
  { id: "photo-4x6", label: "4×6 in Photo (102×152 mm)", widthMm: 102, heightMm: 152 },
  { id: "photo-5x7", label: "5×7 in Photo (127×178 mm)", widthMm: 127, heightMm: 178 },
  { id: "a4-sheet", label: "A4 Print (210×297 mm)", widthMm: 210, heightMm: 297 },
];

export interface PrintQualityAssessment {
  level: PrintQualityLevel;
  label: "High" | "Medium" | "Low";
  headline: string;
  summary: string;
  effectiveDpi: number;
  effectivePxW: number;
  effectivePxH: number;
  intendedWidthMm: number;
  intendedHeightMm: number;
  optimal300WidthMm: number;
  optimal300HeightMm: number;
  optimal200WidthMm: number;
  optimal200HeightMm: number;
  optimalPrintLabel: string;
  suggestedPassportPreset: PassportSize | null;
  suggestedGeneralPreset: PrintPresetOption | null;
  warningMessage: string | null;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 100 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

function getFormatLabel(mimeType: string, fileName: string, view: DataView): string {
  // Inspect magic bytes first (read-only)
  if (view.byteLength >= 3 && view.getUint8(0) === 0xff && view.getUint8(1) === 0xd8 && view.getUint8(2) === 0xff) {
    return "JPEG";
  }
  if (
    view.byteLength >= 8 &&
    view.getUint8(0) === 0x89 &&
    view.getUint8(1) === 0x50 &&
    view.getUint8(2) === 0x4e &&
    view.getUint8(3) === 0x47
  ) {
    return "PNG";
  }
  if (
    view.byteLength >= 12 &&
    readAscii(view, 0, 4) === "RIFF" &&
    readAscii(view, 8, 4) === "WEBP"
  ) {
    return "WebP";
  }
  if (view.byteLength >= 12 && readAscii(view, 4, 4) === "ftyp") {
    const brand = readAscii(view, 8, 4).toLowerCase();
    if (brand.includes("avif")) return "AVIF";
    if (brand.includes("heic") || brand.includes("heix") || brand.includes("mif1")) return "HEIC";
  }

  const lowerMime = (mimeType || "").toLowerCase();
  if (lowerMime.includes("jpeg") || lowerMime.includes("jpg")) return "JPEG";
  if (lowerMime.includes("png")) return "PNG";
  if (lowerMime.includes("webp")) return "WebP";
  if (lowerMime.includes("avif")) return "AVIF";
  if (lowerMime.includes("gif")) return "GIF";
  if (lowerMime.includes("bmp")) return "BMP";

  const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
  return extMatch ? extMatch[1].toUpperCase() : "IMAGE";
}

function readAscii(view: DataView, offset: number, length: number): string {
  const maxEnd = Math.min(view.byteLength, offset + length);
  if (offset < 0 || offset >= view.byteLength) return "";
  let out = "";
  for (let i = offset; i < maxEnd; i++) {
    const ch = view.getUint8(i);
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) {
      out += String.fromCharCode(ch);
    }
  }
  return out.trim();
}

function formatAspectRatio(w: number, h: number): string {
  if (w <= 0 || h <= 0) return "—";
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(Math.round(w), Math.round(h));
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  if (rw <= 20 && rh <= 20) return `${rw}:${rh}`;
  const ratio = w / h;
  if (Math.abs(ratio - 1) < 0.02) return "1:1";
  if (Math.abs(ratio - 4 / 3) < 0.03) return "4:3";
  if (Math.abs(ratio - 3 / 4) < 0.03) return "3:4";
  if (Math.abs(ratio - 3 / 2) < 0.03) return "3:2";
  if (Math.abs(ratio - 2 / 3) < 0.03) return "2:3";
  if (Math.abs(ratio - 16 / 9) < 0.03) return "16:9";
  if (Math.abs(ratio - 9 / 16) < 0.03) return "9:16";
  if (Math.abs(ratio - 35 / 45) < 0.03) return "7:9";
  return `${ratio.toFixed(2)}:1`;
}

function formatExifDate(raw: string | null): string | null {
  if (!raw) return null;
  // Standard EXIF format: "YYYY:MM:DD HH:MM:SS"
  const m = raw.match(/^(\d{4})[:\-](\d{2})[:\-](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return raw;

  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  const hour = m[4] ? parseInt(m[4], 10) : 0;
  const minute = m[5] ? parseInt(m[5], 10) : 0;
  const second = m[6] ? parseInt(m[6], 10) : 0;

  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const dt = new Date(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(dt.getTime())) return null;

  try {
    const datePart = new Intl.DateTimeFormat(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(dt);
    if (m[4] && m[5]) {
      const timePart = new Intl.DateTimeFormat(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).format(dt);
      return `${datePart}, ${timePart}`;
    }
    return datePart;
  } catch {
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
}

function combineCameraDisplay(make: string | null, model: string | null): string | null {
  const cleanMake = make?.replace(/\s+/g, " ").trim() || null;
  const cleanModel = model?.replace(/\s+/g, " ").trim() || null;

  if (!cleanMake && !cleanModel) return null;
  if (cleanMake && !cleanModel) return cleanMake;
  if (!cleanMake && cleanModel) return cleanModel;

  // Avoid duplicating brand prefix (e.g., "Canon" + "Canon EOS R6" -> "Canon EOS R6")
  if (cleanModel!.toLowerCase().startsWith(cleanMake!.toLowerCase())) {
    return cleanModel!;
  }
  const makeFirstWord = cleanMake!.split(" ")[0].toLowerCase();
  if (makeFirstWord.length >= 3 && cleanModel!.toLowerCase().startsWith(makeFirstWord)) {
    return cleanModel!;
  }
  return `${cleanMake} ${cleanModel}`;
}

interface ParsedBinaryExif {
  cameraMake: string | null;
  cameraModel: string | null;
  dateTakenRaw: string | null;
  embeddedDpiX: number | null;
  embeddedDpiY: number | null;
  dpiSource: "EXIF" | "JFIF" | "PNG pHYs" | null;
  exposureSummary: string | null;
  orientation: number | null;
  hasExif: boolean;
}

const EMPTY_PARSED_EXIF: ParsedBinaryExif = {
  cameraMake: null,
  cameraModel: null,
  dateTakenRaw: null,
  embeddedDpiX: null,
  embeddedDpiY: null,
  dpiSource: null,
  exposureSummary: null,
  orientation: null,
  hasExif: false,
};

function parseTiffBlock(view: DataView, tiffStart: number, maxLength: number): ParsedBinaryExif {
  const result: ParsedBinaryExif = { ...EMPTY_PARSED_EXIF };
  const tiffEnd = Math.min(view.byteLength, tiffStart + maxLength);
  if (tiffStart < 0 || tiffEnd - tiffStart < 8) return result;

  const byteOrder = view.getUint16(tiffStart, false);
  let littleEndian: boolean;
  if (byteOrder === 0x4949) {
    littleEndian = true; // "II" Intel
  } else if (byteOrder === 0x4d4d) {
    littleEndian = false; // "MM" Motorola
  } else {
    return result;
  }

  const magic42 = view.getUint16(tiffStart + 2, littleEndian);
  if (magic42 !== 0x002a) return result;

  const ifd0RelOffset = view.getUint32(tiffStart + 4, littleEndian);
  const ifd0Offset = tiffStart + ifd0RelOffset;
  if (ifd0Offset < tiffStart + 8 || ifd0Offset + 2 > tiffEnd) return result;

  result.hasExif = true;

  const readRational = (valueOffset: number): number | null => {
    if (valueOffset < tiffStart || valueOffset + 8 > tiffEnd) return null;
    const num = view.getUint32(valueOffset, littleEndian);
    const den = view.getUint32(valueOffset + 4, littleEndian);
    if (!den || !Number.isFinite(num / den)) return null;
    return num / den;
  };

  const readIfdAscii = (entryOffset: number, count: number): string | null => {
    if (count <= 0 || count > 256) return null;
    if (count <= 4) {
      const str = readAscii(view, entryOffset + 8, count);
      return str || null;
    }
    const rel = view.getUint32(entryOffset + 8, littleEndian);
    const abs = tiffStart + rel;
    if (abs < tiffStart || abs >= tiffEnd) return null;
    const str = readAscii(view, abs, Math.min(count, tiffEnd - abs));
    return str || null;
  };

  let rawXRes: number | null = null;
  let rawYRes: number | null = null;
  let resUnit: number = 2; // Default per EXIF spec: 2 = inches (DPI)
  let dateTimeFallback: string | null = null;
  let dateTimeOriginal: string | null = null;
  let dateTimeDigitized: string | null = null;
  let exifIfdRelOffset: number | null = null;

  // `null as number | null` keeps the declared type wide; a plain `: number | null`
  // annotation gets narrowed to `null` by control-flow analysis because these are only
  // assigned inside `parseIfd`, which makes later `.toFixed()` calls resolve to `never`.
  let exposureTime = null as number | null;
  let fNumber = null as number | null;
  let isoValue = null as number | null;

  const parseIfd = (offset: number, isExifSubIfd: boolean) => {
    if (offset < tiffStart || offset + 2 > tiffEnd) return;
    const entries = view.getUint16(offset, littleEndian);
    const safeEntries = Math.min(entries, 256);

    for (let i = 0; i < safeEntries; i++) {
      const entryOffset = offset + 2 + i * 12;
      if (entryOffset + 12 > tiffEnd) break;

      const tag = view.getUint16(entryOffset, littleEndian);
      const type = view.getUint16(entryOffset + 2, littleEndian);
      const count = view.getUint32(entryOffset + 4, littleEndian);

      if (!isExifSubIfd) {
        if (tag === 0x010f && type === 2) {
          result.cameraMake = readIfdAscii(entryOffset, count);
        } else if (tag === 0x0110 && type === 2) {
          result.cameraModel = readIfdAscii(entryOffset, count);
        } else if (tag === 0x0112 && type === 3) {
          result.orientation = view.getUint16(entryOffset + 8, littleEndian);
        } else if (tag === 0x011a && type === 5) {
          const valOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
          rawXRes = readRational(valOffset);
        } else if (tag === 0x011b && type === 5) {
          const valOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
          rawYRes = readRational(valOffset);
        } else if (tag === 0x0128 && type === 3) {
          resUnit = view.getUint16(entryOffset + 8, littleEndian);
        } else if (tag === 0x0132 && type === 2) {
          dateTimeFallback = readIfdAscii(entryOffset, count);
        } else if (tag === 0x8769 && (type === 4 || type === 3)) {
          exifIfdRelOffset =
            type === 4
              ? view.getUint32(entryOffset + 8, littleEndian)
              : view.getUint16(entryOffset + 8, littleEndian);
        }
      } else {
        if (tag === 0x9003 && type === 2) {
          dateTimeOriginal = readIfdAscii(entryOffset, count);
        } else if (tag === 0x9004 && type === 2) {
          dateTimeDigitized = readIfdAscii(entryOffset, count);
        } else if (tag === 0x829a && type === 5) {
          const valOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
          exposureTime = readRational(valOffset);
        } else if (tag === 0x829d && type === 5) {
          const valOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
          fNumber = readRational(valOffset);
        } else if (tag === 0x8827 && type === 3) {
          isoValue = view.getUint16(entryOffset + 8, littleEndian);
        }
      }
    }
  };

  parseIfd(ifd0Offset, false);
  if (exifIfdRelOffset !== null) {
    parseIfd(tiffStart + exifIfdRelOffset, true);
  }

  result.dateTakenRaw = dateTimeOriginal || dateTimeDigitized || dateTimeFallback;

  // Convert EXIF resolution to DPI (unit 2 = inches, unit 3 = centimeters)
  if ((resUnit === 2 || resUnit === 3) && rawXRes && rawXRes > 1) {
    const factor = resUnit === 3 ? 2.54 : 1;
    const dpiX = Math.round(rawXRes * factor);
    const dpiY = rawYRes && rawYRes > 1 ? Math.round(rawYRes * factor) : dpiX;
    if (dpiX >= 10 && dpiX <= 12000 && dpiY >= 10 && dpiY <= 12000) {
      result.embeddedDpiX = dpiX;
      result.embeddedDpiY = dpiY;
      result.dpiSource = "EXIF";
    }
  }

  const exposureParts: string[] = [];
  if (fNumber && fNumber > 0 && fNumber < 128) {
    exposureParts.push(`f/${Number(fNumber.toFixed(1))}`);
  }
  if (exposureTime && exposureTime > 0 && exposureTime < 120) {
    if (exposureTime < 1) {
      exposureParts.push(`1/${Math.round(1 / exposureTime)}s`);
    } else {
      exposureParts.push(`${Number(exposureTime.toFixed(1))}s`);
    }
  }
  if (isoValue && isoValue > 0 && isoValue <= 409600) {
    exposureParts.push(`ISO ${isoValue}`);
  }
  if (exposureParts.length > 0) {
    result.exposureSummary = exposureParts.join(" · ");
  }

  return result;
}

function parseJpegBinary(view: DataView): ParsedBinaryExif {
  let exifParsed: ParsedBinaryExif = { ...EMPTY_PARSED_EXIF };
  let jfifDpiX: number | null = null;
  let jfifDpiY: number | null = null;

  let offset = 2; // Skip 0xFFD8 SOI
  let safetyCounter = 0;

  while (offset + 4 <= view.byteLength && safetyCounter < 200) {
    safetyCounter++;
    if (view.getUint8(offset) !== 0xff) break;

    // Skip fill 0xFF bytes
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) {
      offset++;
    }
    if (offset >= view.byteLength) break;

    const marker = view.getUint8(offset);
    offset++;

    // Start of Scan (0xDA) or End of Image (0xD9) -> stop reading headers
    if (marker === 0xda || marker === 0xd9) break;
    // Standalone markers without length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;

    if (offset + 2 > view.byteLength) break;
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2 || offset + segmentLength > view.byteLength) break;

    const dataStart = offset + 2;
    const dataLength = segmentLength - 2;

    // APP1 EXIF ("Exif\0\0")
    if (
      marker === 0xe1 &&
      dataLength >= 14 &&
      view.getUint32(dataStart, false) === 0x45786966 &&
      view.getUint16(dataStart + 4, false) === 0x0000
    ) {
      const parsed = parseTiffBlock(view, dataStart + 6, dataLength - 6);
      if (parsed.hasExif) {
        exifParsed = parsed;
      }
    }

    // APP0 JFIF ("JFIF\0") fallback DPI
    if (
      marker === 0xe0 &&
      dataLength >= 14 &&
      view.getUint32(dataStart, false) === 0x4a464946 &&
      view.getUint8(dataStart + 4) === 0x00
    ) {
      const units = view.getUint8(dataStart + 7);
      const xDensity = view.getUint16(dataStart + 8, false);
      const yDensity = view.getUint16(dataStart + 10, false);
      if ((units === 1 || units === 2) && xDensity > 1 && yDensity > 1) {
        const factor = units === 2 ? 2.54 : 1;
        const dx = Math.round(xDensity * factor);
        const dy = Math.round(yDensity * factor);
        if (dx >= 10 && dx <= 12000 && dy >= 10 && dy <= 12000) {
          jfifDpiX = dx;
          jfifDpiY = dy;
        }
      }
    }

    offset += segmentLength;
  }

  if (!exifParsed.embeddedDpiX && jfifDpiX) {
    exifParsed.embeddedDpiX = jfifDpiX;
    exifParsed.embeddedDpiY = jfifDpiY;
    exifParsed.dpiSource = "JFIF";
  }

  return exifParsed;
}

function parsePngBinary(view: DataView): ParsedBinaryExif {
  let result: ParsedBinaryExif = { ...EMPTY_PARSED_EXIF };
  let physDpiX: number | null = null;
  let physDpiY: number | null = null;

  let offset = 8; // Skip PNG signature
  let safetyCounter = 0;

  while (offset + 12 <= view.byteLength && safetyCounter < 400) {
    safetyCounter++;
    const length = view.getUint32(offset, false);
    const chunkType = readAscii(view, offset + 4, 4);
    const dataStart = offset + 8;

    if (length > view.byteLength || dataStart + length + 4 > view.byteLength) break;

    if (chunkType === "pHYs" && length === 9) {
      const pxPerUnitX = view.getUint32(dataStart, false);
      const pxPerUnitY = view.getUint32(dataStart + 4, false);
      const unitSpecifier = view.getUint8(dataStart + 8);
      // unitSpecifier === 1 means meters -> convert pixels/meter to DPI
      if (unitSpecifier === 1 && pxPerUnitX > 0 && pxPerUnitY > 0) {
        const dx = Math.round(pxPerUnitX * 0.0254);
        const dy = Math.round(pxPerUnitY * 0.0254);
        if (dx >= 10 && dx <= 12000 && dy >= 10 && dy <= 12000) {
          physDpiX = dx;
          physDpiY = dy;
        }
      }
    } else if (chunkType === "eXIf" && length >= 8) {
      const parsed = parseTiffBlock(view, dataStart, length);
      if (parsed.hasExif) {
        result = parsed;
      }
    } else if (chunkType === "IEND") {
      break;
    }

    offset = dataStart + length + 4; // +4 CRC
  }

  if (!result.embeddedDpiX && physDpiX) {
    result.embeddedDpiX = physDpiX;
    result.embeddedDpiY = physDpiY;
    result.dpiSource = "PNG pHYs";
  }

  return result;
}

function parseWebpBinary(view: DataView): ParsedBinaryExif {
  let offset = 12; // Skip RIFF + size + WEBP
  let safetyCounter = 0;

  while (offset + 8 <= view.byteLength && safetyCounter < 100) {
    safetyCounter++;
    const fourCC = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    if (dataStart + chunkSize > view.byteLength) break;

    if (fourCC === "EXIF" && chunkSize >= 8) {
      // WebP EXIF chunks may either start directly with II/MM TIFF or "Exif\0\0"
      const hasPrefix =
        chunkSize >= 14 &&
        view.getUint32(dataStart, false) === 0x45786966 &&
        view.getUint16(dataStart + 4, false) === 0x0000;
      return parseTiffBlock(
        view,
        hasPrefix ? dataStart + 6 : dataStart,
        hasPrefix ? chunkSize - 6 : chunkSize
      );
    }

    offset = dataStart + chunkSize + (chunkSize % 2);
  }

  return { ...EMPTY_PARSED_EXIF };
}

function decodeBlobDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth || 0, height: img.naturalHeight || 0 };
      URL.revokeObjectURL(objectUrl);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: 0, height: 0 });
    };
    img.src = objectUrl;
  });
}

/**
 * Strictly read-only EXIF / container metadata extraction from a File or Blob.
 * Never mutates, re-encodes, or strips the original image.
 */
export async function extractImageMetadataFromBlob(
  blob: Blob | File,
  options?: {
    fileName?: string;
    knownWidth?: number;
    knownHeight?: number;
    sourceHint?: string;
  }
): Promise<ImageExifMetadata> {
  const fileName =
    options?.fileName ||
    ("name" in blob && typeof blob.name === "string" && blob.name ? blob.name : "Uploaded Photo");
  const mimeType = blob.type || "image/unknown";

  // Read only the first 512 KB for EXIF/container headers if the file is huge, or full buffer for PNG/WebP trailing EXIF
  const buffer = await blob.arrayBuffer();
  const view = new DataView(buffer);
  const formatLabel = getFormatLabel(mimeType, fileName, view);

  let dims =
    options?.knownWidth && options?.knownHeight
      ? { width: options.knownWidth, height: options.knownHeight }
      : await decodeBlobDimensions(blob);

  if (!dims.width || !dims.height) {
    dims = { width: 0, height: 0 };
  }

  let parsed: ParsedBinaryExif = { ...EMPTY_PARSED_EXIF };
  try {
    if (formatLabel === "JPEG") {
      parsed = parseJpegBinary(view);
    } else if (formatLabel === "PNG") {
      parsed = parsePngBinary(view);
    } else if (formatLabel === "WebP") {
      parsed = parseWebpBinary(view);
    }
  } catch {
    // Corrupted or non-standard EXIF block — degrade gracefully without throwing
    parsed = { ...EMPTY_PARSED_EXIF };
  }

  const cameraDisplay = combineCameraDisplay(parsed.cameraMake, parsed.cameraModel);
  const dateTakenFormatted = formatExifDate(parsed.dateTakenRaw);
  const megapixels =
    dims.width > 0 && dims.height > 0
      ? Number(((dims.width * dims.height) / 1_000_000).toFixed(2))
      : 0;

  const hasAnyCameraOrDate = Boolean(cameraDisplay || dateTakenFormatted || parsed.exposureSummary);
  const hasExif = parsed.hasExif && (hasAnyCameraOrDate || parsed.dpiSource === "EXIF");

  let missingExifReason: string | null = null;
  if (!hasExif) {
    if (options?.sourceHint) {
      missingExifReason = options.sourceHint;
    } else if (formatLabel === "PNG" || formatLabel === "WebP") {
      missingExifReason = `${formatLabel} file does not contain embedded camera EXIF metadata.`;
    } else {
      missingExifReason =
        "No camera EXIF embedded (common for screenshots, messenger downloads, or web exports).";
    }
  }

  return {
    fileName,
    fileSizeBytes: blob.size,
    fileSizeFormatted: formatFileSize(blob.size),
    mimeType,
    formatLabel,
    width: dims.width,
    height: dims.height,
    megapixels,
    aspectRatioLabel: formatAspectRatio(dims.width, dims.height),
    cameraMake: parsed.cameraMake,
    cameraModel: parsed.cameraModel,
    cameraDisplay,
    dateTakenRaw: parsed.dateTakenRaw,
    dateTakenFormatted,
    embeddedDpiX: parsed.embeddedDpiX,
    embeddedDpiY: parsed.embeddedDpiY,
    dpiSource: parsed.dpiSource,
    exposureSummary: parsed.exposureSummary,
    orientation: parsed.orientation,
    hasExif,
    missingExifReason,
  };
}

/**
 * Extracts read-only metadata from a data URL (e.g., webcam capture or cross-studio handoff).
 */
export async function extractImageMetadataFromDataUrl(
  dataUrl: string,
  options?: { fileName?: string; sourceHint?: string }
): Promise<ImageExifMetadata | null> {
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    return await extractImageMetadataFromBlob(blob, options);
  } catch {
    return null;
  }
}

/**
 * Evaluates real-world Print Quality (High / Medium / Low) based on actual pixel resolution,
 * intended physical print dimensions (mm), and optional crop zoom factor.
 * Suggests the optimal print size for sharp 300 DPI output.
 */
export function evaluatePrintQuality(
  meta: Pick<ImageExifMetadata, "width" | "height">,
  intendedWidthMm: number,
  intendedHeightMm: number,
  cropScalePct: number = 100
): PrintQualityAssessment {
  const safeWmm =
    Number.isFinite(intendedWidthMm) && intendedWidthMm > 0
      ? Math.max(10, Math.min(2000, intendedWidthMm))
      : 35;
  const safeHmm =
    Number.isFinite(intendedHeightMm) && intendedHeightMm > 0
      ? Math.max(10, Math.min(2000, intendedHeightMm))
      : 45;
  const imgW =
    Number.isFinite(meta.width) && meta.width > 0
      ? Math.max(1, Math.min(50000, Math.round(meta.width)))
      : 1;
  const imgH =
    Number.isFinite(meta.height) && meta.height > 0
      ? Math.max(1, Math.min(50000, Math.round(meta.height)))
      : 1;

  // Determine how many source pixels actually fill the intended print aspect ratio
  const srcRatio = imgW / imgH;
  const targetRatio = safeWmm / safeHmm;

  let coveredPxW: number;
  let coveredPxH: number;
  if (srcRatio > targetRatio) {
    coveredPxH = imgH;
    coveredPxW = imgH * targetRatio;
  } else {
    coveredPxW = imgW;
    coveredPxH = imgW / targetRatio;
  }

  // If the user zoomed in (> 100%), fewer source pixels span the physical print area
  const finiteScalePct =
    Number.isFinite(cropScalePct) && cropScalePct > 0
      ? Math.max(10, Math.min(1000, cropScalePct))
      : 100;
  const zoomDivisor = Math.max(1, finiteScalePct / 100);
  const effectivePxW = Math.max(1, Math.round(coveredPxW / zoomDivisor));
  const effectivePxH = Math.max(1, Math.round(coveredPxH / zoomDivisor));

  const dpiW = effectivePxW / (safeWmm / 25.4);
  const dpiH = effectivePxH / (safeHmm / 25.4);
  const effectiveDpi = Math.round(Math.min(dpiW, dpiH));

  // Optimal crisp print dimensions at 300 DPI and acceptable 200 DPI
  const optimal300WidthMm = Math.max(10, Math.floor((effectivePxW / 300) * 25.4));
  const optimal300HeightMm = Math.max(10, Math.floor((effectivePxH / 300) * 25.4));
  const optimal200WidthMm = Math.max(10, Math.floor((effectivePxW / 200) * 25.4));
  const optimal200HeightMm = Math.max(10, Math.floor((effectivePxH / 200) * 25.4));

  // Find the largest standard passport preset that achieves crisp print quality (>= 220 DPI, fallback >= 160 DPI)
  const standardPassportPresets = PASSPORT_SIZES.filter((p) => p.id !== "custom");
  const computePresetDpi = (wMm: number, hMm: number) => {
    const r = wMm / hMm;
    const cw = srcRatio > r ? imgH * r : imgW;
    const ch = srcRatio > r ? imgH : imgW / r;
    const ew = cw / zoomDivisor;
    const eh = ch / zoomDivisor;
    return Math.round(Math.min(ew / (wMm / 25.4), eh / (hMm / 25.4)));
  };

  let suggestedPassportPreset: PassportSize | null = null;
  const sortedPassport = [...standardPassportPresets].sort(
    (a, b) => b.widthMm * b.heightMm - a.widthMm * a.heightMm
  );
  for (const preset of sortedPassport) {
    if (computePresetDpi(preset.widthMm, preset.heightMm) >= 250) {
      suggestedPassportPreset = preset;
      break;
    }
  }
  if (!suggestedPassportPreset) {
    for (const preset of sortedPassport) {
      if (computePresetDpi(preset.widthMm, preset.heightMm) >= 160) {
        suggestedPassportPreset = preset;
        break;
      }
    }
  }

  let suggestedGeneralPreset: PrintPresetOption | null = null;
  const sortedGeneral = [...GENERAL_PRINT_PRESETS].sort(
    (a, b) => b.widthMm * b.heightMm - a.widthMm * a.heightMm
  );
  for (const preset of sortedGeneral) {
    if (computePresetDpi(preset.widthMm, preset.heightMm) >= 250) {
      suggestedGeneralPreset = preset;
      break;
    }
  }
  if (!suggestedGeneralPreset) {
    for (const preset of sortedGeneral) {
      if (computePresetDpi(preset.widthMm, preset.heightMm) >= 160) {
        suggestedGeneralPreset = preset;
        break;
      }
    }
  }

  let level: PrintQualityLevel;
  let label: "High" | "Medium" | "Low";
  let headline: string;
  let summary: string;
  let warningMessage: string | null = null;

  const optimalPrintLabel = `${optimal300WidthMm}×${optimal300HeightMm} mm @ 300 DPI`;

  if (effectiveDpi >= 250) {
    level = "high";
    label = "High";
    headline = "High Print Quality";
    summary = `Sharp photo-lab detail (${effectiveDpi} DPI) at ${safeWmm}×${safeHmm} mm.`;
  } else if (effectiveDpi >= 150) {
    level = "medium";
    label = "Medium";
    headline = "Medium Print Quality";
    summary = `Acceptable for standard prints (${effectiveDpi} DPI). For crisp 300 DPI sharpness, print up to ${optimal300WidthMm}×${optimal300HeightMm} mm.`;
  } else {
    level = "low";
    label = "Low";
    headline = "Low Print Quality";
    summary = `Resolution is only ${effectiveDpi} DPI at ${safeWmm}×${safeHmm} mm — fine details may appear soft or pixelated in print.`;
    warningMessage = `Low-resolution image (${effectiveDpi} DPI for ${safeWmm}×${safeHmm} mm). Printing at this size may look blurry. Optimal sharp print size: up to ${optimal300WidthMm}×${optimal300HeightMm} mm (300 DPI) or upload a higher-resolution photo.`;
  }

  return {
    level,
    label,
    headline,
    summary,
    effectiveDpi,
    effectivePxW,
    effectivePxH,
    intendedWidthMm: safeWmm,
    intendedHeightMm: safeHmm,
    optimal300WidthMm,
    optimal300HeightMm,
    optimal200WidthMm,
    optimal200HeightMm,
    optimalPrintLabel,
    suggestedPassportPreset,
    suggestedGeneralPreset,
    warningMessage,
  };
}

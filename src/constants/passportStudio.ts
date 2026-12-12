import {
  NameDateStripConfig,
  PhotoFilters,
} from "../types";

export type StudioAppId =
  | "home"
  | "passport"
  | "image-studio"
  | "pdf"
  | "id-scan"
  | "compress";

export type PassportStep =
  | "upload"
  | "crop"
  | "bg-clothes"
  | "adjust"
  | "print";

export interface SerializedSheetPhotoDraft {
  id: string;
  label: string;
  copies: number;
  dataBlob: Blob;
  rawBlob?: Blob;
}

export interface PassportDraftPayload {
  imageBlob: Blob;
  selectedSizeId: string;
  customSize: { widthMm: number; heightMm: number };
  cropScale: number;
  cropRotate: number;
  cropX: number;
  cropY: number;
  backgroundColor: string;
  nameDateStrip: NameDateStripConfig;
  filters?: PhotoFilters;
  activeSheetPhotoId?: string | null;
  sheetPhotos?: SerializedSheetPhotoDraft[];
}

export const QUICK_BG_COLORS = [
  { val: "#ffffff", label: "White", swatch: "#ffffff" },
  { val: "#3b82f6", label: "Blue", swatch: "#3b82f6" },
  { val: "#f1f5f9", label: "Grey", swatch: "#e2e8f0" },
  { val: "transparent", label: "Transp.", swatch: "transparent" },
] as const;

export const DROPDOWN_BG_COLORS = [
  { val: "#1d4ed8", label: "Passport Blue" },
  { val: "#38bdf8", label: "Sky Blue" },
  { val: "#dbeafe", label: "Visa Light Blue" },
  { val: "#1e3a8a", label: "Navy Blue" },
  { val: "#f8fafc", label: "Off-White" },
  { val: "#cbd5e1", label: "Studio Grey" },
  { val: "#475569", label: "Dark Slate" },
  { val: "#dc2626", label: "Visa Red" },
  { val: "#991b1b", label: "Maroon Red" },
  { val: "#fce7f3", label: "Soft Pink" },
  { val: "#d1fae5", label: "Mint Green" },
  { val: "#16a34a", label: "Studio Green" },
  { val: "#fef3c7", label: "Warm Cream" },
  { val: "#111827", label: "Pure Black" },
] as const;

export function getTodayDDMMYYYY(): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

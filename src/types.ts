/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface PassportSize {
  id: string;
  name: string;
  country: string;
  widthMm: number;
  heightMm: number;
  description: string;
}

export interface SheetSize {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  maxRecommendedPhotos: number;
  description: string;
}

/** User-saved manual width × height preset (photo size or paper size). */
export interface ManualSizePreset {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
}

export interface ClothingTemplate {
  id: string;
  name: string;
  category: "men" | "women" | "kids" | "traditional";
  svgPath: string;
  color: string;
}

export interface PhotoFilters {
  brightness: number; // 0 to 200 (default 100)
  contrast: number; // 0 to 200 (default 100)
  saturation: number; // 0 to 200 (default 100)
  warmth: number; // -50 to 50 (default 0)
  sharpen: boolean;
  greyscale: boolean;
}

export interface NameDateStripConfig {
  enabled: boolean;
  name: string;
  date: string;
  showDatePrefix: boolean;
}

import type { AutoHdTier } from "./utils/autoHdEnhance";

export interface SheetPhotoItem {
  id: string;
  label: string;
  dataUrl: string;
  rawSourceUrl?: string;
  /** Transparent-background subject cutout PNG for lossless instant BG swaps. */
  cutoutUrl?: string;
  copies: number;
  /** Per-photo flat background colour override (defaults to the studio default red). */
  bgColor?: string;
  /** Whether this photo uses Smart Dress-Aware Auto BG or a manual override. */
  bgMode?: "auto" | "manual";
  /** Adaptive Auto-HD tier applied when preparing this photo for print. */
  hdTier?: AutoHdTier;
}

export type GovtPresetCategory =
  | "ssc-police"
  | "upsc-neet"
  | "pan-passport-dl"
  | "aadhaar-pvc";

export interface GovtFormPreset {
  id: string;
  category: GovtPresetCategory;
  name: string;
  subtitle: string;
  widthPx: number;
  heightPx: number;
  maxKb: number;
  minKb?: number;
  format: "image/jpeg" | "image/png";
  requiresDopStrip?: boolean;
  signatureSpec?: {
    widthPx: number;
    heightPx: number;
    maxKb: number;
    minKb?: number;
    label: string;
  };
}

export const GOVT_PRESET_CATEGORIES: Array<{
  id: GovtPresetCategory;
  label: string;
  shortLabel: string;
}> = [
  { id: "ssc-police", label: "SSC · Railway · Police", shortLabel: "SSC / Police" },
  { id: "upsc-neet", label: "UPSC · State PSC · NEET · JEE", shortLabel: "UPSC / NEET" },
  { id: "pan-passport-dl", label: "PAN · Passport · DL · DigiLocker", shortLabel: "PAN / Passport" },
  { id: "aadhaar-pvc", label: "Aadhaar · Ayushman · e-Shram · Voter", shortLabel: "Aadhaar / Voter" },
];

export const GOVT_FORM_PRESETS: GovtFormPreset[] = [
  // 1. SSC / Railway / Police
  {
    id: "ssc-cgl-chsl",
    category: "ssc-police",
    name: "SSC CGL / CHSL / GD (Photo + DOP)",
    subtitle: "35×45mm · 350×450 px · 20–50 KB",
    widthPx: 350,
    heightPx: 450,
    minKb: 20,
    maxKb: 50,
    format: "image/jpeg",
    requiresDopStrip: true,
    signatureSpec: { widthPx: 400, heightPx: 200, minKb: 10, maxKb: 20, label: "SSC Sign (4×2 cm · 10–20 KB)" },
  },
  {
    id: "rrb-railway",
    category: "ssc-police",
    name: "Railway RRB / NTPC / Group D",
    subtitle: "35×45mm · 320×400 px · 30–70 KB",
    widthPx: 320,
    heightPx: 400,
    minKb: 30,
    maxKb: 70,
    format: "image/jpeg",
    requiresDopStrip: false,
    signatureSpec: { widthPx: 400, heightPx: 160, minKb: 15, maxKb: 40, label: "RRB Sign (50×20mm · 15–40 KB)" },
  },
  {
    id: "police-army-agniveer",
    category: "ssc-police",
    name: "State Police / Army / Agniveer",
    subtitle: "35×45mm · 350×450 px · ≤ 50 KB",
    widthPx: 350,
    heightPx: 450,
    minKb: 15,
    maxKb: 50,
    format: "image/jpeg",
    requiresDopStrip: true,
    signatureSpec: { widthPx: 300, heightPx: 120, minKb: 10, maxKb: 20, label: "Police Sign (10–20 KB)" },
  },
  // 2. UPSC / State PSC / NEET / JEE
  {
    id: "upsc-cse",
    category: "upsc-neet",
    name: "UPSC / IAS / NDA / CDS (Name + Date)",
    subtitle: "550×550 px · 20–300 KB",
    widthPx: 550,
    heightPx: 550,
    minKb: 20,
    maxKb: 300,
    format: "image/jpeg",
    requiresDopStrip: true,
    signatureSpec: { widthPx: 450, heightPx: 180, minKb: 20, maxKb: 100, label: "UPSC Sign (20–100 KB)" },
  },
  {
    id: "neet-jee-nta",
    category: "upsc-neet",
    name: "NEET / JEE / CUET (NTA Portal)",
    subtitle: "413×531 px · 10–200 KB",
    widthPx: 413,
    heightPx: 531,
    minKb: 10,
    maxKb: 200,
    format: "image/jpeg",
    requiresDopStrip: true,
    signatureSpec: { widthPx: 400, heightPx: 150, minKb: 4, maxKb: 30, label: "NTA Sign (4–30 KB)" },
  },
  {
    id: "state-psc-ibps",
    category: "upsc-neet",
    name: "State PSC / IBPS / SBI Banking",
    subtitle: "200×230 px · 20–50 KB",
    widthPx: 200,
    heightPx: 230,
    minKb: 20,
    maxKb: 50,
    format: "image/jpeg",
    requiresDopStrip: false,
    signatureSpec: { widthPx: 140, heightPx: 60, minKb: 10, maxKb: 20, label: "IBPS Sign (140×60 px · 10–20 KB)" },
  },
  // 3. PAN / Passport / Driving License / DigiLocker
  {
    id: "pan-nsdl-uti",
    category: "pan-passport-dl",
    name: "PAN Card (NSDL / UTIITSL)",
    subtitle: "213×213 px · 300 DPI · ≤ 30 KB",
    widthPx: 213,
    heightPx: 213,
    maxKb: 30,
    format: "image/jpeg",
    signatureSpec: { widthPx: 400, heightPx: 200, maxKb: 60, label: "PAN Sign (600 DPI · ≤ 60 KB)" },
  },
  {
    id: "passport-seva",
    category: "pan-passport-dl",
    name: "Passport Seva / Visa / OCI",
    subtitle: "600×600 px · ≤ 200 KB",
    widthPx: 600,
    heightPx: 600,
    maxKb: 200,
    format: "image/jpeg",
    signatureSpec: { widthPx: 300, heightPx: 120, maxKb: 50, label: "Passport Sign (≤ 50 KB)" },
  },
  {
    id: "sarathi-dl-digilocker",
    category: "pan-passport-dl",
    name: "Driving License (Parivahan / Sarathi)",
    subtitle: "200×250 px · ≤ 20 KB",
    widthPx: 200,
    heightPx: 250,
    maxKb: 20,
    format: "image/jpeg",
    signatureSpec: { widthPx: 256, heightPx: 64, maxKb: 20, label: "Sarathi Sign (256×64 px · ≤ 20 KB)" },
  },
  // 4. Aadhaar / Ayushman / e-Shram / Voter
  {
    id: "voter-nvsp",
    category: "aadhaar-pvc",
    name: "Voter ID (NVSP / ECI Portal)",
    subtitle: "350×450 px · ≤ 50 KB",
    widthPx: 350,
    heightPx: 450,
    maxKb: 50,
    format: "image/jpeg",
    signatureSpec: { widthPx: 300, heightPx: 120, maxKb: 30, label: "Voter Sign (≤ 30 KB)" },
  },
  {
    id: "ayushman-eshram-csc",
    category: "aadhaar-pvc",
    name: "Ayushman / e-Shram / Aadhaar Update",
    subtitle: "240×320 px · ≤ 30 KB",
    widthPx: 240,
    heightPx: 320,
    maxKb: 30,
    format: "image/jpeg",
    signatureSpec: { widthPx: 280, heightPx: 100, maxKb: 20, label: "CSC Portal Sign (≤ 20 KB)" },
  },
];

export interface AppState {
  originalImage: string | null;
  processedImage: string | null;
  selectedSize: PassportSize;
  customSize: { widthMm: number; heightMm: number };
  cropScale: number;
  cropRotate: number;
  cropX: number;
  cropY: number;
  backgroundColor: string;
  isBgRemoved: boolean;
  bgRemovalMethod: "canvas" | "ai" | "none";
  tolerance: number;
  filters: PhotoFilters;
  sheetSize: SheetSize;
  customSheetSize: { widthMm: number; heightMm: number };
  borderWidthPx: number;
  borderColor: string;
  gapMm: number;
  showCuttingLines: boolean;
}

export const PASSPORT_SIZES: PassportSize[] = [
  {
    id: "india-passport",
    name: "India Passport",
    country: "India",
    widthMm: 35,
    heightMm: 45,
    description: "35×45 mm (Standard Indian passport / Govt forms)",
  },
  {
    id: "india-visa",
    name: "India OCI / Visa (2×2 in)",
    country: "India",
    widthMm: 51,
    heightMm: 51,
    description: "2×2 inches (51×51 mm) — Square format",
  },
  {
    id: "us-passport",
    name: "US Passport / Visa",
    country: "United States",
    widthMm: 51,
    heightMm: 51,
    description: "2×2 inches (51×51 mm) with centered face",
  },
  {
    id: "uk-passport",
    name: "UK Passport / License",
    country: "United Kingdom",
    widthMm: 35,
    heightMm: 45,
    description: "35×45 mm (White / light grey background)",
  },
  {
    id: "schengen-visa",
    name: "Schengen Visa",
    country: "Europe (Schengen)",
    widthMm: 35,
    heightMm: 45,
    description: "35×45 mm (Close-up, light grey background)",
  },
  {
    id: "australia-passport",
    name: "Australia Passport",
    country: "Australia",
    widthMm: 35,
    heightMm: 45,
    description: "35×45 mm (Neutral background)",
  },
  {
    id: "canada-passport",
    name: "Canada Passport",
    country: "Canada",
    widthMm: 50,
    heightMm: 70,
    description: "50×70 mm (Larger format)",
  },
  {
    id: "custom",
    name: "Custom Size / कस्टम साइज़",
    country: "Generic",
    widthMm: 35,
    heightMm: 45,
    description: "Manually define width & height in mm",
  },
];

export const SHEET_SIZES: SheetSize[] = [
  {
    id: "a4",
    name: "A4 Paper (A4 शीट)",
    widthMm: 210,
    heightMm: 297,
    maxRecommendedPhotos: 36,
    description: "210×297 mm — Ideal for high-volume printing (up to 36–40 photos)",
  },
  {
    id: "a6",
    name: "A6 Paper (Standard 8 Photos)",
    widthMm: 148,
    heightMm: 105,
    maxRecommendedPhotos: 8,
    description: "148×105 mm (Landscape) — Fits 8 Indian passport photos cleanly",
  },
  {
    id: "4x6",
    name: "4×6 Inch Photo Paper",
    widthMm: 152.4,
    heightMm: 101.6,
    maxRecommendedPhotos: 8,
    description: "152.4×101.6 mm (Landscape) — Standard glossy photo card",
  },
  {
    id: "custom",
    name: "Custom Sheet / कस्टम शीट",
    widthMm: 210,
    heightMm: 297,
    maxRecommendedPhotos: 20,
    description: "Custom width and height in millimeters",
  },
];

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  buildPrintMediaCssFilter,
  getShopPrinterProfile,
  type PrintMediaPresetId,
  type ShopPrinterProfileId,
} from "./printMediaProfiles";

export const PRINT_BRIDGE_TOKEN_STORAGE_KEY = "sunil_xerox_print_bridge_token_v1";
export const PRINT_BRIDGE_TOKEN_HEADER = "X-Print-Bridge-Token";
export const PRINT_BRIDGE_CLIENT_HEADER = "X-Print-Bridge-Client";
export const PRINT_BRIDGE_CLIENT_ID = "sunil-xerox-studio";

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis) {
      return (globalThis as unknown as { localStorage?: Storage }).localStorage ?? null;
    }
  } catch {
    // Restricted storage environment
  }
  return null;
}

function generateBridgePairingToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error("Secure cryptographic RNG is unavailable for Print Bridge pairing token.");
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Per-browser pairing token shared with the downloaded Windows Print Bridge .bat.
 * The bridge rejects requests that do not present this token, preventing other
 * sites or scripts from driving the local print spooler.
 */
export function getOrCreatePrintBridgeToken(): string {
  const storage = safeLocalStorage();
  if (storage) {
    try {
      const existing = storage.getItem(PRINT_BRIDGE_TOKEN_STORAGE_KEY);
      if (existing && /^[a-f0-9]{32,128}$/i.test(existing)) return existing;
      const token = generateBridgePairingToken();
      storage.setItem(PRINT_BRIDGE_TOKEN_STORAGE_KEY, token);
      return token;
    } catch {
      // Fall through to an ephemeral token when storage is unavailable.
    }
  }
  return generateBridgePairingToken();
}

function getPrintBridgeClientHeaders(): Record<string, string> {
  return {
    [PRINT_BRIDGE_TOKEN_HEADER]: getOrCreatePrintBridgeToken(),
    [PRINT_BRIDGE_CLIENT_HEADER]: PRINT_BRIDGE_CLIENT_ID,
  };
}

export interface WindowsPrinterCapabilityOption {
  name: string;
  displayName: string;
}

export interface WindowsPaperSizeOption extends WindowsPrinterCapabilityOption {
  widthMm?: number | null;
  heightMm?: number | null;
}

export interface WindowsPrinterPaperSourceOption extends WindowsPrinterCapabilityOption {
  featureName?: string;
}

export interface WindowsPrinterInfo {
  name: string;
  isDefault: boolean;
  driverName: string;
  portName: string;
  status: string;
  isOffline: boolean;
  isPaperOut: boolean;
  hasError: boolean;
  isVirtual: boolean;
  mediaTypes: WindowsPrinterCapabilityOption[];
  paperSources?: WindowsPrinterPaperSourceOption[];
  paperSizes: WindowsPaperSizeOption[];
  qualities: WindowsPrinterCapabilityOption[];
  colorModes: WindowsPrinterCapabilityOption[];
}

export interface WindowsPrintersApiResponse {
  supported: boolean;
  platform: string;
  reason?: string;
  defaultPrinter: string | null;
  printers: WindowsPrinterInfo[];
}

export interface LocalPrintBridgeDiscovery {
  available: boolean;
  baseUrl: string;
  defaultPrinter: string | null;
  printers: WindowsPrinterInfo[];
  reason?: string;
}

export type PaperTypePresetKey = "glossy" | "matte" | "plain" | "pvc" | "custom";
export type PrintQualityPresetKey = "best" | "normal" | "draft";
export type PrintColorMode = "color" | "grayscale";
export type PrintDuplexMode = "simplex" | "duplex";
export type PrintScaleMode = "exact100" | "fit" | "shrink";
export type PrintPaperSizeId = "a6" | "4x6" | "a4" | "custom";

export interface ShopPrintPreset {
  printerName: string;
  printerProfileId?: ShopPrinterProfileId;
  paperTypePreset: PaperTypePresetKey;
  driverMediaType: string;
  paperSource?: string;
  printQuality: PrintQualityPresetKey;
  colorMode: PrintColorMode;
  paperSizeId?: PrintPaperSizeId;
  orientation?: "portrait" | "landscape";
  borderless?: boolean;
  cutMarks?: boolean;
  mirrorHorizontal?: boolean;
  scaleMode?: PrintScaleMode;
  savedAt: number;
}

export interface ExecuteNativePrintPayload {
  printerName: string;
  paperSize: string;
  widthMm: number;
  heightMm: number;
  orientation: "portrait" | "landscape";
  paperType: string;
  paperSource?: string;
  printQuality: PrintQualityPresetKey;
  colorMode: PrintColorMode;
  duplex?: PrintDuplexMode;
  borderless?: boolean;
  collate?: boolean;
  scaleMode?: PrintScaleMode;
  mirrorHorizontal?: boolean;
  copies: number;
  scale: number;
  pages: Array<{ dataUrl: string; widthMm: number; heightMm: number }>;
  pdfBase64?: string;
}

export interface ExecuteNativePrintResult {
  ok: true;
  printerName: string;
  pageCount: number;
  copies: number;
  scale: number;
  applied: {
    mediaType: string | null;
    paperSource?: string | null;
    quality: string | null;
    colorMode: string | null;
    paperSize: string | null;
    orientation: "portrait" | "landscape";
    duplex?: PrintDuplexMode;
    borderless?: boolean;
    collate?: boolean;
    scaleMode?: PrintScaleMode;
    mirrorHorizontal?: boolean;
  };
}

export const SHOP_PRINT_PRESET_KEY = "sunil_xerox_shop_print_preset_v1";

export const PAPER_TYPE_QUICK_PILLS: Array<{
  id: Exclude<PaperTypePresetKey, "custom">;
  label: string;
  shortLabel: string;
  keyword: string;
}> = [
  { id: "glossy", label: "Glossy Photo", shortLabel: "Glossy", keyword: "Glossy" },
  { id: "matte", label: "Matte", shortLabel: "Matte", keyword: "Matte" },
  { id: "plain", label: "Plain", shortLabel: "Plain", keyword: "Plain" },
  { id: "pvc", label: "PVC / Dragon", shortLabel: "PVC", keyword: "PVC" },
];

export const STANDARD_PRINT_PAPERS: Record<
  Exclude<PrintPaperSizeId, "custom">,
  { shortLabel: string; shortMm: number; longMm: number; defaultOrient: "landscape" | "portrait" }
> = {
  a6: { shortLabel: "A6", shortMm: 105, longMm: 148, defaultOrient: "landscape" },
  "4x6": { shortLabel: "4×6", shortMm: 102, longMm: 152, defaultOrient: "landscape" },
  a4: { shortLabel: "A4", shortMm: 210, longMm: 297, defaultOrient: "portrait" },
};

export function normalizePrintPaperSizeId(raw: string | undefined): PrintPaperSizeId {
  const s = (raw || "").trim().toLowerCase();
  if (s === "a6" || /\ba6\b/.test(s)) return "a6";
  if (s === "4x6" || s === "4×6" || /4\s*[x×]\s*6/.test(s)) return "4x6";
  if (s === "a4" || /\ba4\b/.test(s)) return "a4";
  return "custom";
}

export function resolvePrintDimensionsMm(
  paperId: PrintPaperSizeId,
  orientation: "portrait" | "landscape",
  fallbackW = 148,
  fallbackH = 105
): { shortName: string; widthMm: number; heightMm: number } {
  const base =
    paperId !== "custom"
      ? STANDARD_PRINT_PAPERS[paperId]
      : {
          shortLabel: "Custom",
          shortMm: Math.max(50, Math.min(fallbackW, fallbackH)),
          longMm: Math.max(50, Math.max(fallbackW, fallbackH)),
        };
  return {
    shortName: base.shortLabel,
    widthMm: orientation === "landscape" ? base.longMm : base.shortMm,
    heightMm: orientation === "landscape" ? base.shortMm : base.longMm,
  };
}

/**
 * Parses a human page range like "1", "1-3", or "1, 3-4" into sorted unique
 * 0-based page indices bounded by [0, totalPages - 1]. Falls back to [0] if invalid.
 */
export function parsePageRangeIndices(spec: string, totalPages: number): number[] {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  const picked = new Set<number>();
  const parts = String(spec || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const a = Math.max(1, Math.min(safeTotal, parseInt(rangeMatch[1], 10)));
      const b = Math.max(1, Math.min(safeTotal, parseInt(rangeMatch[2], 10)));
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let n = lo; n <= hi; n++) picked.add(n - 1);
      continue;
    }
    const singleMatch = part.match(/^\d+$/);
    if (singleMatch) {
      const n = Math.max(1, Math.min(safeTotal, parseInt(part, 10)));
      picked.add(n - 1);
    }
  }

  if (picked.size === 0) return [0];
  return Array.from(picked).sort((x, y) => x - y);
}

export const PRINT_QUALITY_PILLS: Array<{
  id: PrintQualityPresetKey;
  label: string;
  shortLabel: string;
}> = [
  { id: "best", label: "Best (Photo)", shortLabel: "Best" },
  { id: "normal", label: "Normal", shortLabel: "Normal" },
  { id: "draft", label: "Draft", shortLabel: "Draft" },
];

/**
 * Universal fallback paper types covering HP Smart Tank, Canon PIXMA, Epson EcoTank,
 * and office printers when the local Windows Print Bridge is offline or virtual.
 */
export const UNIVERSAL_FALLBACK_MEDIA_TYPES: WindowsPrinterCapabilityOption[] = [
  { name: "Glossy", displayName: "Glossy Photo Paper (Auto-Match HP / Canon / Epson)" },
  { name: "HP Glossy Brochure", displayName: "HP Glossy Brochure or Professional Paper" },
  { name: "HP Photo Papers", displayName: "HP Photo Papers" },
  { name: "Other Glossy Inkjet", displayName: "Other Glossy Inkjet Papers" },
  { name: "Canon Glossy", displayName: "Canon Photo Paper Plus Glossy II" },
  { name: "Epson Glossy", displayName: "Epson Premium Glossy Photo Paper" },
  { name: "Matte", displayName: "Matte Photo Paper (Auto-Match)" },
  { name: "HP Matte Brochure", displayName: "HP Matte Brochure or Professional Paper" },
  { name: "HP Matte Presentation", displayName: "HP Matte Presentation Paper" },
  { name: "Other Matte Inkjet", displayName: "Other Matte Inkjet Papers" },
  { name: "Plain", displayName: "Plain Paper" },
  { name: "Recycled", displayName: "Plain Paper, Light/Recycled" },
  { name: "Heavy", displayName: "Heavy / Cardstock (111–175g)" },
];

export const UNIVERSAL_FALLBACK_PAPER_SOURCES: WindowsPrinterPaperSourceOption[] = [
  { name: "AutoSelect", displayName: "Auto Select (Printer Default)" },
  { name: "MainTray", displayName: "Main Tray" },
  { name: "PhotoTray", displayName: "Photo Tray" },
  { name: "RearFeed", displayName: "Rear / Manual Feed" },
];

let cachedDiscovery: { timestamp: number; data: LocalPrintBridgeDiscovery } | null = null;
let inFlightDiscovery: Promise<LocalPrintBridgeDiscovery> | null = null;
const DISCOVERY_TTL_MS = 20_000;

export function loadShopPrintPreset(): ShopPrintPreset | null {
  try {
    const raw = window.localStorage.getItem(SHOP_PRINT_PRESET_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ShopPrintPreset>;
    if (!parsed || typeof parsed.printerName !== "string" || !parsed.printerName.trim()) {
      return null;
    }
    const paperTypePreset: PaperTypePresetKey =
      parsed.paperTypePreset === "glossy" ||
      parsed.paperTypePreset === "matte" ||
      parsed.paperTypePreset === "plain" ||
      parsed.paperTypePreset === "pvc" ||
      parsed.paperTypePreset === "custom"
        ? parsed.paperTypePreset
        : "glossy";
    const printQuality: PrintQualityPresetKey =
      parsed.printQuality === "best" ||
      parsed.printQuality === "normal" ||
      parsed.printQuality === "draft"
        ? parsed.printQuality
        : "best";
    const colorMode: PrintColorMode =
      parsed.colorMode === "grayscale" ? "grayscale" : "color";
    const printerProfileId =
      parsed.printerProfileId === "epson-ecotank" ||
      parsed.printerProfileId === "canon-pixma" ||
      parsed.printerProfileId === "hp-smarttank" ||
      parsed.printerProfileId === "laser-xerox" ||
      parsed.printerProfileId === "pvc-dragon"
        ? parsed.printerProfileId
        : undefined;
    const scaleMode: PrintScaleMode | undefined =
      parsed.scaleMode === "exact100" ||
      parsed.scaleMode === "fit" ||
      parsed.scaleMode === "shrink"
        ? parsed.scaleMode
        : undefined;
    const paperSizeId: PrintPaperSizeId | undefined =
      parsed.paperSizeId === "a6" ||
      parsed.paperSizeId === "4x6" ||
      parsed.paperSizeId === "a4" ||
      parsed.paperSizeId === "custom"
        ? parsed.paperSizeId
        : undefined;
    const orientation: "portrait" | "landscape" | undefined =
      parsed.orientation === "portrait" || parsed.orientation === "landscape"
        ? parsed.orientation
        : undefined;
    return {
      printerName: parsed.printerName.trim(),
      printerProfileId,
      paperTypePreset,
      driverMediaType:
        typeof parsed.driverMediaType === "string" && parsed.driverMediaType.trim()
          ? parsed.driverMediaType.trim()
          : "Glossy",
      paperSource:
        typeof parsed.paperSource === "string" && parsed.paperSource.trim()
          ? parsed.paperSource.trim()
          : undefined,
      printQuality,
      colorMode,
      paperSizeId,
      orientation,
      borderless: typeof parsed.borderless === "boolean" ? parsed.borderless : undefined,
      cutMarks: typeof parsed.cutMarks === "boolean" ? parsed.cutMarks : undefined,
      mirrorHorizontal:
        typeof parsed.mirrorHorizontal === "boolean" ? parsed.mirrorHorizontal : undefined,
      scaleMode,
      savedAt: Number(parsed.savedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveShopPrintPreset(preset: Omit<ShopPrintPreset, "savedAt">): ShopPrintPreset {
  const next: ShopPrintPreset = {
    ...preset,
    savedAt: Date.now(),
  };
  try {
    window.localStorage.setItem(SHOP_PRINT_PRESET_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function inferPaperPresetFromMedia(mediaLabel: string): PaperTypePresetKey {
  const low = (mediaLabel || "").toLowerCase();
  if (/pvc|dragon|cr80/i.test(low)) {
    return "pvc";
  }
  if (
    /glossy|luster|lustre|semi-?gloss|platinum|brochure|photo\s*paper|inkjet\s*papers/i.test(low) &&
    !/matte/i.test(low)
  ) {
    return "glossy";
  }
  if (/matte|heavy|card|presentation/i.test(low)) {
    return "matte";
  }
  if (/plain|unspecified|normal|standard|recycled/i.test(low)) {
    return "plain";
  }
  return "custom";
}

export function hasDriverMediaSupport(
  preset: Exclude<PaperTypePresetKey, "custom">,
  mediaTypes: WindowsPrinterCapabilityOption[]
): boolean {
  if (!mediaTypes || mediaTypes.length === 0) return true;
  if (preset === "pvc") {
    return true; // Inkjet/photo printers support PVC Dragon Sheet via Photo/Inkjet media
  }
  if (preset === "glossy") {
    return mediaTypes.some(
      (m) =>
        (/glossy|luster|lustre|semi-?gloss|platinum|photo|brochure/i.test(m.displayName) ||
          /glossy|photographic|photo/i.test(m.name)) &&
        !/matte/i.test(m.displayName)
    );
  }
  if (preset === "matte") {
    return mediaTypes.some(
      (m) =>
        /matte|heavy|card|thick|presentation/i.test(m.displayName) || /matte/i.test(m.name)
    );
  }
  return mediaTypes.some(
    (m) => /plain|standard|normal|recycled/i.test(m.displayName) || /:plain$/i.test(m.name)
  );
}

/**
 * Resolves the best matching driver media option for a given quick preset or saved media name.
 */
export function matchDriverMediaType(
  preset: PaperTypePresetKey,
  mediaTypes: WindowsPrinterCapabilityOption[],
  preferredDriverValue?: string
): string {
  if (preferredDriverValue) {
    const exact = mediaTypes.find(
      (m) =>
        m.name.toLowerCase() === preferredDriverValue.toLowerCase() ||
        m.displayName.toLowerCase() === preferredDriverValue.toLowerCase()
    );
    if (exact) return exact.name;
  }

  if (mediaTypes.length === 0) {
    return preset === "matte"
      ? "Matte"
      : preset === "plain"
      ? "Plain"
      : preset === "pvc"
      ? "Photo Paper Glossy"
      : "Glossy";
  }

  if (preset === "pvc") {
    const pvc =
      mediaTypes.find((m) => /pvc|card|dragon/i.test(m.displayName)) ||
      mediaTypes.find(
        (m) =>
          /photo\s*quality|glossy|ink\s*jet/i.test(m.displayName) &&
          !/plain/i.test(m.displayName)
      );
    if (pvc) return pvc.name;
  } else if (preset === "glossy") {
    const glossy =
      mediaTypes.find(
        (m) =>
          (/glossy|luster|lustre|semi-?gloss|platinum/i.test(m.displayName) ||
            /glossy|photographic/i.test(m.name)) &&
          !/matte/i.test(m.displayName)
      ) ||
      mediaTypes.find(
        (m) => /photo|brochure/i.test(m.displayName) && !/matte/i.test(m.displayName)
      );
    if (glossy) return glossy.name;
  } else if (preset === "matte") {
    const matte =
      mediaTypes.find((m) => /matte/i.test(m.displayName) || /matte/i.test(m.name)) ||
      mediaTypes.find((m) => /heavy|card|thick|presentation/i.test(m.displayName));
    if (matte) return matte.name;
  } else if (preset === "plain") {
    const plain =
      mediaTypes.find((m) => /^plain paper$/i.test(m.displayName) || /:plain$/i.test(m.name)) ||
      mediaTypes.find((m) => /^plain/i.test(m.displayName)) ||
      mediaTypes.find((m) => /plain|standard|normal|recycled/i.test(m.displayName));
    if (plain) return plain.name;
  }

  // Fallback to non-unspecified or first driver option
  const firstUseful = mediaTypes.find((m) => !/unspecified/i.test(m.name));
  return (firstUseful || mediaTypes[0]).name;
}

export function matchDriverPaperSource(
  paperSources: WindowsPrinterPaperSourceOption[] | undefined,
  preferredSource?: string
): string {
  const list = paperSources && paperSources.length > 0 ? paperSources : UNIVERSAL_FALLBACK_PAPER_SOURCES;
  if (preferredSource) {
    const exact = list.find(
      (s) =>
        s.name.toLowerCase() === preferredSource.toLowerCase() ||
        s.displayName.toLowerCase() === preferredSource.toLowerCase()
    );
    if (exact) return exact.name;
  }
  const preferredDefault =
    list.find((s) => /main\s*tray|tray\s*1/i.test(s.displayName)) ||
    list.find((s) => /auto/i.test(s.displayName) || /autoselect/i.test(s.name)) ||
    list[0];
  return preferredDefault.name;
}

export function matchDriverPaperSizeLabel(
  paperSizeId: string,
  widthMm: number,
  heightMm: number,
  paperSizes: WindowsPaperSizeOption[] | undefined
): string | null {
  if (!paperSizes || paperSizes.length === 0) return null;
  const key = paperSizeId.toLowerCase();
  const nonRotated = paperSizes.filter(
    (s) => !/rotated/i.test(s.name) && !/rotated/i.test(s.displayName)
  );
  const pool = nonRotated.length > 0 ? nonRotated : paperSizes;
  if (key === "a6") {
    const m = pool.find((s) => /isoa6$/i.test(s.name) || /^a6$/i.test(s.displayName));
    if (m) return m.displayName;
  } else if (key === "a4") {
    const m = pool.find((s) => /isoa4$/i.test(s.name) || /^a4$/i.test(s.displayName));
    if (m) return m.displayName;
  } else if (key === "4x6" || key === "4×6") {
    const m = pool.find(
      (s) => /4x\s*6/i.test(s.name) || /4\s*[x×]\s*6/i.test(s.displayName)
    );
    if (m) return m.displayName;
  }
  const shortMm = Math.min(widthMm, heightMm);
  const longMm = Math.max(widthMm, heightMm);
  const dim = pool.find((s) => {
    if (!s.widthMm || !s.heightMm) return false;
    return (
      Math.abs(Math.min(s.widthMm, s.heightMm) - shortMm) <= 2 &&
      Math.abs(Math.max(s.widthMm, s.heightMm) - longMm) <= 2
    );
  });
  if (dim) return dim.displayName;
  const custom = paperSizes.find((s) => /custommediasize/i.test(s.name));
  return custom ? `Custom (${Math.round(shortMm)}×${Math.round(longMm)} mm)` : null;
}

export function matchDriverQualityLabel(
  quality: PrintQualityPresetKey,
  qualities: WindowsPrinterCapabilityOption[] | undefined
): string | null {
  if (!qualities || qualities.length === 0) return null;
  if (quality === "best") {
    return (
      qualities.find((q) => /:high$/i.test(q.name) || /best|high|photo|fine/i.test(q.displayName))
        ?.displayName || qualities[qualities.length - 1].displayName
    );
  }
  if (quality === "draft") {
    return (
      qualities.find((q) => /:draft$/i.test(q.name) || /draft|fast|eco/i.test(q.displayName))
        ?.displayName || qualities[0].displayName
    );
  }
  return (
    qualities.find((q) => /:normal$/i.test(q.name) || /normal|standard/i.test(q.displayName))
      ?.displayName || qualities[0].displayName
  );
}

export function pickInitialPrinter(
  printers: WindowsPrinterInfo[],
  defaultPrinter: string | null,
  savedPreset: ShopPrintPreset | null
): WindowsPrinterInfo | null {
  if (printers.length === 0) return null;
  if (savedPreset?.printerName) {
    const saved = printers.find((p) => p.name === savedPreset.printerName);
    if (saved) return saved;
  }
  if (defaultPrinter) {
    const def = printers.find((p) => p.name === defaultPrinter);
    if (def) return def;
  }
  return printers.find((p) => p.isDefault) || printers.find((p) => !p.isVirtual) || printers[0];
}

async function fetchPrintersFromBase(
  baseUrl: string,
  timeoutMs: number
): Promise<WindowsPrintersApiResponse | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const prefix = baseUrl ? baseUrl.replace(/\/+$/, "") : "";
    const res = await fetch(`${prefix}/api/print/printers`, {
      method: "GET",
      headers: getPrintBridgeClientHeaders(),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as WindowsPrintersApiResponse;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export function isMobileBrowserDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
}

function isWindowsDesktopBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return !isMobileBrowserDevice() && /Windows/i.test(ua);
}

export async function detectLocalPrintBridge(
  forceRefresh = false
): Promise<LocalPrintBridgeDiscovery> {
  if (
    !forceRefresh &&
    cachedDiscovery &&
    Date.now() - cachedDiscovery.timestamp < DISCOVERY_TTL_MS
  ) {
    return cachedDiscovery.data;
  }

  if (!forceRefresh && inFlightDiscovery) {
    return inFlightDiscovery;
  }

  const run = (async (): Promise<LocalPrintBridgeDiscovery> => {
    // 1. Check same-origin backend first (works on localhost:3000, localhost:3100, etc.)
    const sameOrigin = await fetchPrintersFromBase("", 7500);
    if (
      sameOrigin?.supported &&
      Array.isArray(sameOrigin.printers) &&
      sameOrigin.printers.length > 0
    ) {
      const data: LocalPrintBridgeDiscovery = {
        available: true,
        baseUrl: "",
        defaultPrinter: sameOrigin.defaultPrinter,
        printers: sameOrigin.printers,
      };
      cachedDiscovery = { timestamp: Date.now(), data };
      return data;
    }

    // 2. On Windows desktop (remote Render site or another local port), probe the .bat Print Bridge on port 3100
    const currentPort = typeof window !== "undefined" ? window.location.port : "";
    if (isWindowsDesktopBrowser() && currentPort !== "3100") {
      const candidate = "http://127.0.0.1:3100";
      const probe = await fetchPrintersFromBase(candidate, 1200);
      if (probe?.supported && Array.isArray(probe.printers) && probe.printers.length > 0) {
        const data: LocalPrintBridgeDiscovery = {
          available: true,
          baseUrl: candidate,
          defaultPrinter: probe.defaultPrinter,
          printers: probe.printers,
        };
        cachedDiscovery = { timestamp: Date.now(), data };
        return data;
      }
    }

    const unavailable: LocalPrintBridgeDiscovery = {
      available: false,
      baseUrl: "",
      defaultPrinter: null,
      printers: [],
      reason: sameOrigin?.reason || "Local Windows Print Bridge not available.",
    };
    cachedDiscovery = { timestamp: Date.now(), data: unavailable };
    return unavailable;
  })();

  inFlightDiscovery = run;
  try {
    return await run;
  } finally {
    if (inFlightDiscovery === run) {
      inFlightDiscovery = null;
    }
  }
}

export async function openPrinterDriverProperties(
  baseUrl: string,
  printerName: string
): Promise<void> {
  const prefix = baseUrl ? baseUrl.replace(/\/+$/, "") : "";
  const res = await fetch(`${prefix}/api/print/open-driver-properties`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getPrintBridgeClientHeaders() },
    body: JSON.stringify({ printerName }),
  });
  if (!res.ok) {
    let msg = `Failed to open driver properties (HTTP ${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody?.error) msg = errBody.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
}

export async function executeNativePrintJob(
  baseUrl: string,
  payload: ExecuteNativePrintPayload
): Promise<ExecuteNativePrintResult> {
  const prefix = baseUrl ? baseUrl.replace(/\/+$/, "") : "";
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 65_000);
  try {
    const res = await fetch(`${prefix}/api/print/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getPrintBridgeClientHeaders() },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as Partial<ExecuteNativePrintResult> & {
      error?: string;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Windows print failed (HTTP ${res.status}).`);
    }
    return data as ExecuteNativePrintResult;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("Print request timed out waiting for the Windows print spooler.");
    }
    throw err instanceof Error ? err : new Error("Failed to send job to printer.");
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Expands a page list according to requested copies & collate mode so
 * browser print fallback genuinely prints N copies in the exact requested order.
 */
export function expandPrintPagesForCopies<T>(
  pages: T[],
  copies = 1,
  collate = true
): T[] {
  if (pages.length === 0) return [];
  const safeCopies = Math.max(1, Math.min(99, Math.round(copies || 1)));
  if (safeCopies === 1) return [...pages];

  const expanded: T[] = [];
  if (collate) {
    for (let c = 0; c < safeCopies; c++) {
      for (const pg of pages) expanded.push(pg);
    }
  } else {
    for (const pg of pages) {
      for (let c = 0; c < safeCopies; c++) expanded.push(pg);
    }
  }
  return expanded;
}

/**
 * Exact physical-mm browser print fallback via hidden iframe + dynamic @page CSS.
 * Genuinely applies:
 *  - copies & collate (repeating sheets accurately)
 *  - paperTypePreset + printerProfileId ink/tone compensation filter + grayscale
 *  - mirrorHorizontal (for PVC Dragon Sheet heat-fusion)
 *  - borderless vs printer safe margin padding
 *  - printer calibration (offsetXmm, offsetYmm, scalePct)
 *  - optional >= 2px exterior corner alignment marks
 */
export async function printSheetsViaBrowserFallback(options: {
  pages: Array<{ dataUrl: string; widthMm: number; heightMm: number }>;
  title?: string;
  colorMode?: PrintColorMode;
  scaleMode?: PrintScaleMode;
  copies?: number;
  collate?: boolean;
  paperTypePreset?: PaperTypePresetKey;
  printerProfileId?: ShopPrinterProfileId;
  borderless?: boolean;
  safeMarginMm?: number;
  mirrorHorizontal?: boolean;
  offsetXmm?: number;
  offsetYmm?: number;
  scalePct?: number;
  showCutMarksOverlay?: boolean;
  onError?: (message: string) => void;
}): Promise<boolean> {
  const {
    pages,
    title = "Print Passport Photos",
    colorMode = "color",
    scaleMode = "exact100",
    copies = 1,
    collate = true,
    paperTypePreset = "glossy",
    printerProfileId,
    borderless = true,
    safeMarginMm,
    mirrorHorizontal = false,
    offsetXmm = 0,
    offsetYmm = 0,
    scalePct = 100,
    showCutMarksOverlay = false,
    onError,
  } = options;
  if (pages.length === 0) return false;

  const expandedPages = expandPrintPagesForCopies(pages, copies, collate);
  const safeW = Number(pages[0]?.widthMm) || 148;
  const safeH = Number(pages[0]?.heightMm) || 105;

  const profile = printerProfileId ? getShopPrinterProfile(printerProfileId) : null;
  const resolvedMarginMm =
    typeof safeMarginMm === "number"
      ? Math.max(0, Math.min(12, safeMarginMm))
      : profile
      ? profile.safeMarginMm
      : 3;

  const effectivePadMm =
    scaleMode === "shrink"
      ? Math.max(3, resolvedMarginMm)
      : borderless && (profile ? profile.supportsBorderless : true)
      ? 0
      : resolvedMarginMm;

  const pagePadMm = `${effectivePadMm}mm`;
  const imgFit = scaleMode === "exact100" && effectivePadMm === 0 ? "fill" : "contain";

  const mediaPreset: PrintMediaPresetId =
    paperTypePreset === "matte" ||
    paperTypePreset === "plain" ||
    paperTypePreset === "pvc"
      ? paperTypePreset
      : "glossy";
  const imgFilter = buildPrintMediaCssFilter({
    paperTypePreset: mediaPreset,
    colorMode,
    printerProfileId,
  });

  const safeOffsetX = Math.max(-15, Math.min(15, Number(offsetXmm) || 0));
  const safeOffsetY = Math.max(-15, Math.min(15, Number(offsetYmm) || 0));
  const safeScale = Math.max(0.92, Math.min(1.08, (Number(scalePct) || 100) / 100));
  const transforms: string[] = [];
  if (Math.abs(safeOffsetX) > 0.01 || Math.abs(safeOffsetY) > 0.01) {
    transforms.push(`translate(${safeOffsetX}mm, ${safeOffsetY}mm)`);
  }
  if (Math.abs(safeScale - 1) > 0.001) {
    transforms.push(`scale(${safeScale})`);
  }
  if (mirrorHorizontal) {
    transforms.push("scaleX(-1)");
  }
  const imgTransform = transforms.length > 0 ? transforms.join(" ") : "none";

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.left = "-9999px";
  iframe.style.top = "-9999px";
  iframe.style.width = `${safeW}mm`;
  iframe.style.height = `${safeH}mm`;
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    onError?.(
      "Direct print is restricted by your browser. Download the Print-Ready PDF to print at 100% scale."
    );
    return false;
  }

  doc.head.replaceChildren();
  doc.body.replaceChildren();

  const titleEl = doc.createElement("title");
  titleEl.textContent = title;
  doc.head.appendChild(titleEl);

  const styleEl = doc.createElement("style");
  styleEl.textContent = `
    @page { size: ${safeW}mm ${safeH}mm; margin: 0mm !important; }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      width: ${safeW}mm;
      height: ${safeH}mm;
      margin: 0mm !important;
      padding: 0mm !important;
      background: #ffffff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .sheet-page {
      position: relative;
      width: ${safeW}mm;
      height: ${safeH}mm;
      margin: 0mm;
      padding: ${pagePadMm};
      page-break-after: always;
      break-after: page;
      page-break-inside: avoid;
      break-inside: avoid;
      overflow: hidden;
      background: #ffffff;
    }
    .sheet-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .sheet-page img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: ${imgFit};
      filter: ${imgFilter};
      transform: ${imgTransform};
      transform-origin: center center;
    }
    .cut-corner {
      position: absolute;
      width: 4.5mm;
      height: 4.5mm;
      border-color: #0f172a;
      border-style: solid;
      border-width: 0;
      pointer-events: none;
    }
    .cut-tl { top: 1.5mm; left: 1.5mm; border-top-width: 2px; border-left-width: 2px; }
    .cut-tr { top: 1.5mm; right: 1.5mm; border-top-width: 2px; border-right-width: 2px; }
    .cut-bl { bottom: 1.5mm; left: 1.5mm; border-bottom-width: 2px; border-left-width: 2px; }
    .cut-br { bottom: 1.5mm; right: 1.5mm; border-bottom-width: 2px; border-right-width: 2px; }
  `;
  doc.head.appendChild(styleEl);

  const imgElements: HTMLImageElement[] = [];
  expandedPages.forEach((pg, idx) => {
    const wrapper = doc.createElement("div");
    wrapper.className = "sheet-page";
    wrapper.style.width = `${Number(pg.widthMm) || safeW}mm`;
    wrapper.style.height = `${Number(pg.heightMm) || safeH}mm`;
    const imgEl = doc.createElement("img");
    imgEl.alt = `Print sheet ${idx + 1}`;
    imgEl.src = pg.dataUrl;
    wrapper.appendChild(imgEl);
    if (showCutMarksOverlay) {
      for (const cls of ["cut-tl", "cut-tr", "cut-bl", "cut-br"]) {
        const mark = doc.createElement("span");
        mark.className = `cut-corner ${cls}`;
        wrapper.appendChild(mark);
      }
    }
    doc.body.appendChild(wrapper);
    imgElements.push(imgEl);
  });

  await Promise.all(
    imgElements.map((imgEl) =>
      imgEl.complete
        ? Promise.resolve()
        : new Promise<void>((res) => {
            imgEl.onload = () => res();
            imgEl.onerror = () => res();
          })
    )
  );

  let cleaned = false;
  let fallbackTimer = 0;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.clearTimeout(fallbackTimer);
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 500);
  };

  window.setTimeout(() => {
    try {
      iframe.contentWindow?.addEventListener("afterprint", cleanup, { once: true });
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      fallbackTimer = window.setTimeout(cleanup, 60_000);
    } catch {
      onError?.("Could not launch print dialog. Use Download PDF instead.");
      cleanup();
    }
  }, 120);

  return true;
}

/**
 * Generates a self-contained Windows .bat launcher (zero Node.js required) that
 * starts the Local Windows Print Bridge on http://127.0.0.1:3100 using PowerShell -Sta
 * + .NET System.Printing / WPF FixedDocument for exact 100%-scale Glossy/Photo/Matte printing.
 */
export function generateWindowsPrintBridgeBat(pairingToken?: string): string {
  const bridgeToken =
    pairingToken && /^[a-zA-Z0-9_-]{16,128}$/.test(pairingToken)
      ? pairingToken
      : getOrCreatePrintBridgeToken();
  const lines = [
    "@echo off",
    "title Sunil Xerox Studio - Windows Print Bridge (Port 3100)",
    "echo =====================================================================",
    "echo  Sunil Xerox Studio - Local Windows Print Bridge (Port 3100)",
    "echo  Exposes PC printers, Paper Types (Glossy/Photo/Matte) ^& 100%% scale",
    "echo  Keep this window open while printing from Chrome / Edge / PWA.",
    "echo =====================================================================",
    "more +10 \"%~f0\" > \"%TEMP%\\sunil_print_bridge.ps1\"",
    "powershell -NoProfile -Sta -ExecutionPolicy Bypass -File \"%TEMP%\\sunil_print_bridge.ps1\"",
    "exit /b",
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    "Add-Type -AssemblyName System.Drawing",
    "Add-Type -AssemblyName System.Printing",
    "Add-Type -AssemblyName ReachFramework",
    "Add-Type -AssemblyName PresentationCore",
    "Add-Type -AssemblyName PresentationFramework",
    "Add-Type -AssemblyName WindowsBase",
    "",
    "$port = 3100",
    "$bridgeToken = '" + bridgeToken + "'",
    "$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)",
    "$listener.Start()",
    "Write-Host \"[READY] Windows Print Bridge active at http://127.0.0.1:$port\" -ForegroundColor Green",
    "Write-Host \"[SECURE] Pairing token enabled for https://sunilxerox.onrender.com and local Studio tabs.\" -ForegroundColor DarkGreen",
    "Write-Host \"Now click 'Retry Connection' or 'Print Now' in the browser.\" -ForegroundColor Cyan",
    "",
    "function Get-PrintersPayload {",
    "  $defName = ''",
    "  try { $defName = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName } catch {}",
    "  $cimMap = @{}",
    "  try { foreach ($cp in (Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue)) { $cimMap[[string]$cp.Name] = $cp } } catch {}",
    "  $ls = New-Object System.Printing.LocalPrintServer",
    "  $printers = @()",
    "  foreach ($pq in $ls.GetPrintQueues()) {",
    "    $name = [string]$pq.Name",
    "    $cim = $cimMap[$name]",
    "    $qStatus = [string]$pq.QueueStatus",
    "    $workOffline = if ($cim) { [bool]$cim.WorkOffline } else { $false }",
    "    $errState = if ($cim) { [int]$cim.DetectedErrorState } else { 0 }",
    "    $isOffline = $workOffline -or ($qStatus -match 'Offline') -or ($pq.IsOffline)",
    "    $isPaperOut = ($qStatus -match 'PaperOut') -or ($errState -eq 4)",
    "    $hasError = ($qStatus -match 'Error|PaperJam|DoorOpen|NoToner|UserIntervention') -or ($errState -in @(3,4,6,7,8,9,10,11))",
    "    $mediaTypes = @(); $paperSources = @(); $paperSizes = @(); $qualities = @(); $colorModes = @()",
    "    try {",
    "      $ms = $pq.GetPrintCapabilitiesAsXml()",
    "      $sr = New-Object System.IO.StreamReader($ms)",
    "      $xml = [xml]$sr.ReadToEnd()",
    "      $ns = New-Object System.Xml.XmlNamespaceManager($xml.NameTable)",
    "      $ns.AddNamespace('psf', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework')",
    "      $ns.AddNamespace('psk', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords')",
    "      foreach ($m in $xml.SelectNodes(\"//psf:Feature[@name='psk:PageMediaType']/psf:Option\", $ns)) {",
    "        $optName = [string]$m.GetAttribute('name')",
    "        $dispNode = $m.SelectSingleNode(\"psf:Property[@name='psk:DisplayName']/psf:Value\", $ns)",
    "        $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }",
    "        if ($optName) { $mediaTypes += [PSCustomObject]@{ name = $optName; displayName = $disp } }",
    "      }",
    "      foreach ($binFeat in @('psk:JobInputBin', 'psk:DocumentInputBin', 'psk:PageInputBin')) {",
    "        $binNodes = $xml.SelectNodes(\"//psf:Feature[@name='$binFeat']/psf:Option\", $ns)",
    "        if ($binNodes -and $binNodes.Count -gt 0) {",
    "          foreach ($b in $binNodes) {",
    "            $optName = [string]$b.GetAttribute('name')",
    "            $dispNode = $b.SelectSingleNode(\"psf:Property[@name='psk:DisplayName']/psf:Value\", $ns)",
    "            $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }",
    "            if ($optName) { $paperSources += [PSCustomObject]@{ name = $optName; displayName = $disp; featureName = $binFeat } }",
    "          }",
    "          break",
    "        }",
    "      }",
    "      foreach ($s in $xml.SelectNodes(\"//psf:Feature[@name='psk:PageMediaSize']/psf:Option\", $ns)) {",
    "        $optName = [string]$s.GetAttribute('name')",
    "        $dispNode = $s.SelectSingleNode(\"psf:Property[@name='psk:DisplayName']/psf:Value\", $ns)",
    "        $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }",
    "        $wNode = $s.SelectSingleNode(\"psf:ScoredProperty[@name='psk:MediaSizeWidth']/psf:Value\", $ns)",
    "        $hNode = $s.SelectSingleNode(\"psf:ScoredProperty[@name='psk:MediaSizeHeight']/psf:Value\", $ns)",
    "        $wMm = if ($wNode -and $wNode.InnerText) { [Math]::Round(([double]$wNode.InnerText) / 1000.0, 1) } else { $null }",
    "        $hMm = if ($hNode -and $hNode.InnerText) { [Math]::Round(([double]$hNode.InnerText) / 1000.0, 1) } else { $null }",
    "        if ($optName) { $paperSizes += [PSCustomObject]@{ name = $optName; displayName = $disp; widthMm = $wMm; heightMm = $hMm } }",
    "      }",
    "      foreach ($q in $xml.SelectNodes(\"//psf:Feature[@name='psk:PageOutputQuality']/psf:Option\", $ns)) {",
    "        $optName = [string]$q.GetAttribute('name')",
    "        $dispNode = $q.SelectSingleNode(\"psf:Property[@name='psk:DisplayName']/psf:Value\", $ns)",
    "        $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }",
    "        if ($optName) { $qualities += [PSCustomObject]@{ name = $optName; displayName = $disp } }",
    "      }",
    "      foreach ($c in $xml.SelectNodes(\"//psf:Feature[@name='psk:PageOutputColor']/psf:Option\", $ns)) {",
    "        $optName = [string]$c.GetAttribute('name')",
    "        $dispNode = $c.SelectSingleNode(\"psf:Property[@name='psk:DisplayName']/psf:Value\", $ns)",
    "        $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }",
    "        if ($optName) { $colorModes += [PSCustomObject]@{ name = $optName; displayName = $disp } }",
    "      }",
    "    } catch {}",
    "    $driverName = if ($pq.QueueDriver) { [string]$pq.QueueDriver.Name } else { '' }",
    "    $portName = if ($pq.QueuePort) { [string]$pq.QueuePort.Name } else { '' }",
    "    $isVirtual = ($name -match 'Microsoft Print to PDF|Microsoft XPS|Fax|OneNote|Send To') -or ($portName -match 'PORTPROMPT:|SHRFAX:|FILE:')",
    "    $statusText = if ($isPaperOut) { 'Out of Paper' } elseif ($isOffline) { 'Offline' } elseif ($qStatus -match 'Paused') { 'Paused' } elseif ($hasError) { $qStatus } else { 'Ready' }",
    "    $printers += [PSCustomObject]@{ name = $name; isDefault = ($name -eq $defName); driverName = $driverName; portName = $portName; status = $statusText; isOffline = $isOffline; isPaperOut = $isPaperOut; hasError = $hasError; isVirtual = $isVirtual; mediaTypes = @($mediaTypes); paperSources = @($paperSources); paperSizes = @($paperSizes); qualities = @($qualities); colorModes = @($colorModes) }",
    "  }",
    "  return @{ supported = $true; platform = 'win32'; defaultPrinter = $defName; printers = @($printers) }",
    "}",
    "",
    "function Apply-TicketDelta([System.Printing.PrintQueue]$queue, [System.Printing.PrintTicket]$ticket, [string]$innerXml, [string]$extraNs) {",
    "  if ([string]::IsNullOrWhiteSpace($innerXml)) { return $ticket }",
    "  $xmlStr = \"<?xml version=`\"1.0`\" encoding=`\"UTF-8`\"?><psf:PrintTicket xmlns:psf=`\"http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework`\" xmlns:xsi=`\"http://www.w3.org/2001/XMLSchema-instance`\" xmlns:xsd=`\"http://www.w3.org/2001/XMLSchema`\" xmlns:psk=`\"http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords`\"$extraNs version=`\"1`\">$innerXml</psf:PrintTicket>\"",
    "  $ms = New-Object System.IO.MemoryStream",
    "  $bytes = [System.Text.Encoding]::UTF8.GetBytes($xmlStr)",
    "  $ms.Write($bytes, 0, $bytes.Length)",
    "  $ms.Position = 0",
    "  $delta = New-Object System.Printing.PrintTicket($ms)",
    "  return ($queue.MergeAndValidatePrintTicket($ticket, $delta)).ValidatedPrintTicket",
    "}",
    "",
    "function Resolve-MediaOpt([string]$req, $avail) {",
    "  if (-not $avail -or $avail.Count -eq 0) { return $null }",
    "  $q = ([string]$req).Trim().ToLower()",
    "  foreach ($o in $avail) { if ($o.name.ToLower() -eq $q -or $o.displayName.ToLower() -eq $q) { return $o } }",
    "  if ($q -match 'glossy') { foreach ($o in $avail) { if (($o.displayName -match 'glossy|luster|lustre|photo|brochure') -and ($o.displayName -notmatch 'matte')) { return $o } } }",
    "  if ($q -match 'matte') { foreach ($o in $avail) { if ($o.displayName -match 'matte|heavy|card') { return $o } } }",
    "  if ($q -match 'plain') { foreach ($o in $avail) { if ($o.displayName -match '^plain|standard|normal') { return $o } } }",
    "  return $avail[0]",
    "}",
    "",
    "function Resolve-SourceOpt([string]$req, $avail) {",
    "  if (-not $avail -or $avail.Count -eq 0) { return $null }",
    "  $q = ([string]$req).Trim().ToLower()",
    "  if (-not $q -or $q -eq 'auto' -or $q -eq 'autoselect') { foreach ($o in $avail) { if ($o.name -match 'AutoSelect' -or $o.displayName -match 'Auto|Main') { return $o } }; return $avail[0] }",
    "  foreach ($o in $avail) { if ($o.name.ToLower() -eq $q -or $o.displayName.ToLower() -eq $q) { return $o } }",
    "  if ($q -match 'main') { foreach ($o in $avail) { if ($o.displayName -match 'Main|Tray\\s*1') { return $o } } }",
    "  if ($q -match 'photo') { foreach ($o in $avail) { if ($o.displayName -match 'Photo') { return $o } } }",
    "  if ($q -match 'rear|manual') { foreach ($o in $avail) { if ($o.displayName -match 'Rear|Manual|Bypass') { return $o } } }",
    "  return $avail[0]",
    "}",
    "",
    "function Invoke-DirectPrint($job, $inv) {",
    "  $pInfo = $inv.printers | Where-Object { $_.name -eq [string]$job.printerName } | Select-Object -First 1",
    "  if (-not $pInfo) { $pInfo = $inv.printers | Where-Object { $_.isDefault } | Select-Object -First 1 }",
    "  if (-not $pInfo) { throw 'No matching Windows printer found.' }",
    "  if ($pInfo.isOffline) { throw \"Printer '$($pInfo.name)' is offline.\" }",
    "  if ($pInfo.isPaperOut) { throw \"Printer '$($pInfo.name)' is out of paper.\" }",
    "  $ls = New-Object System.Printing.LocalPrintServer",
    "  $pq = $ls.GetPrintQueue($pInfo.name)",
    "  $pq.Refresh()",
    "  $baseTicket = $pq.DefaultPrintTicket",
    "  $baseXml = New-Object System.Xml.XmlDocument",
    "  $baseXml.Load($baseTicket.GetXmlStream())",
    "  $extraNs = ''",
    "  foreach ($attr in $baseXml.DocumentElement.Attributes) { if ($attr.Name -like 'xmlns:*' -and $attr.Name -notin @('xmlns:psf','xmlns:psk','xmlns:xsi','xmlns:xsd')) { $extraNs += \" $($attr.Name)=`\"$([System.Security.SecurityElement]::Escape($attr.Value))`\"\" } }",
    "  $t = $baseTicket",
    "  $copiesVal = [Math]::Max(1, [Math]::Min(99, [int]($job.copies)))",
    "  try { $t = Apply-TicketDelta $pq $t \"<psf:ParameterInit name=`\"psk:JobCopiesAllDocuments`\"><psf:Value xsi:type=`\"xsd:integer`\">$copiesVal</psf:Value></psf:ParameterInit>\" $extraNs } catch {}",
    "  $orientOpt = if ($job.orientation -eq 'landscape') { 'psk:Landscape' } else { 'psk:Portrait' }",
    "  try { $t = Apply-TicketDelta $pq $t \"<psf:Feature name=`\"psk:PageOrientation`\"><psf:Option name=`\"$orientOpt`\" /></psf:Feature>\" $extraNs } catch {}",
    "  $mediaOpt = Resolve-MediaOpt ([string]$job.paperType) $pInfo.mediaTypes",
    "  if ($mediaOpt) { try { $t = Apply-TicketDelta $pq $t \"<psf:Feature name=`\"psk:PageMediaType`\"><psf:Option name=`\"$([System.Security.SecurityElement]::Escape($mediaOpt.name))`\" /></psf:Feature>\" $extraNs } catch {} }",
    "  $sourceOpt = Resolve-SourceOpt ([string]$job.paperSource) $pInfo.paperSources",
    "  if ($sourceOpt) { try { $binFeat = if ($sourceOpt.featureName) { [string]$sourceOpt.featureName } else { 'psk:JobInputBin' }; $t = Apply-TicketDelta $pq $t \"<psf:Feature name=`\"$([System.Security.SecurityElement]::Escape($binFeat))`\"><psf:Option name=`\"$([System.Security.SecurityElement]::Escape($sourceOpt.name))`\" /></psf:Feature>\" $extraNs } catch {} }",
    "  $qualStr = ([string]$job.printQuality).ToLower()",
    "  $qualName = if ($qualStr -match 'draft') { 'psk:Draft' } elseif ($qualStr -match 'normal') { 'psk:Normal' } else { 'psk:High' }",
    "  try { $t = Apply-TicketDelta $pq $t \"<psf:Feature name=`\"psk:PageOutputQuality`\"><psf:Option name=`\"$qualName`\" /></psf:Feature>\" $extraNs } catch {}",
    "  $colStr = ([string]$job.colorMode).ToLower()",
    "  $colName = if ($colStr -match 'gray|bw|mono') { 'psk:Grayscale' } else { 'psk:Color' }",
    "  try { $t = Apply-TicketDelta $pq $t \"<psf:Feature name=`\"psk:PageOutputColor`\"><psf:Option name=`\"$colName`\" /></psf:Feature>\" $extraNs } catch {}",
    "  $duplexName = if ($job.duplex -eq 'duplex') { 'psk:TwoSidedLongEdge' } else { 'psk:OneSided' }",
    "  try { $t = Apply-TicketDelta $pq $t \"<psf:Feature name=`\"psk:JobDuplexAllDocumentsContiguously`\"><psf:Option name=`\"$duplexName`\" /></psf:Feature>\" $extraNs } catch {}",
    "  if ($null -ne $job.borderless) { $bName = if ($job.borderless) { 'psk:Borderless' } else { 'psk:None' }; try { $t = Apply-TicketDelta $pq $t \"<psf:Feature name=`\"psk:PageBorderless`\"><psf:Option name=`\"$bName`\" /></psf:Feature>\" $extraNs } catch {} }",
    "  if ($null -ne $job.collate) { $clName = if ($job.collate) { 'psk:Collated' } else { 'psk:Uncollated' }; try { $t = Apply-TicketDelta $pq $t \"<psf:Feature name=`\"psk:DocumentCollate`\"><psf:Option name=`\"$clName`\" /></psf:Feature>\" $extraNs } catch {} }",
    "  $szKey = ([string]$job.paperSize).ToLower()",
    "  $szOpt = $null",
    "  if ($szKey -eq 'a6') { $szOpt = ($pInfo.paperSizes | Where-Object { $_.name -match 'ISOA6$' -or $_.displayName -eq 'A6' } | Select-Object -First 1) }",
    "  elseif ($szKey -eq 'a4') { $szOpt = ($pInfo.paperSizes | Where-Object { $_.name -match 'ISOA4$' -or $_.displayName -eq 'A4' } | Select-Object -First 1) }",
    "  elseif ($szKey -match '4x6') { $szOpt = ($pInfo.paperSizes | Where-Object { $_.name -match '4x6' -or $_.displayName -match '4\\s*[x\\u00d7]\\s*6' } | Select-Object -First 1) }",
    "  if ($szOpt) { try { $t = Apply-TicketDelta $pq $t \"<psf:Feature name=`\"psk:PageMediaSize`\"><psf:Option name=`\"$([System.Security.SecurityElement]::Escape($szOpt.name))`\" /></psf:Feature>\" $extraNs } catch {} }",
    "  $fixedDoc = New-Object System.Windows.Documents.FixedDocument",
    "  $dipPerMm = 96.0 / 25.4",
    "  foreach ($pg in @($job.pages)) {",
    "    $b64 = ([string]$pg.dataUrl) -replace '^data:image/[^;]+;base64,', ''",
    "    $imgBytes = [Convert]::FromBase64String($b64)",
    "    $wDip = [Math]::Max(10.0, [double]$pg.widthMm * $dipPerMm)",
    "    $hDip = [Math]::Max(10.0, [double]$pg.heightMm * $dipPerMm)",
    "    $fixedPage = New-Object System.Windows.Documents.FixedPage",
    "    $fixedPage.Width = $wDip; $fixedPage.Height = $hDip",
    "    $fixedPage.Background = [System.Windows.Media.Brushes]::White",
    "    $bmpStream = New-Object System.IO.MemoryStream($imgBytes, $false)",
    "    $bmp = New-Object System.Windows.Media.Imaging.BitmapImage",
    "    $bmp.BeginInit(); $bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad; $bmp.StreamSource = $bmpStream; $bmp.EndInit(); $bmp.Freeze()",
    "    $img = New-Object System.Windows.Controls.Image",
    "    $img.Source = $bmp",
    "    $scaleModeVal = [string]$job.scaleMode",
    "    if ($scaleModeVal -eq 'shrink') {",
    "      $inset = [Math]::Max(8.0, [Math]::Min($wDip, $hDip) * 0.025)",
    "      $img.Width = [Math]::Max(10.0, $wDip - ($inset * 2.0)); $img.Height = [Math]::Max(10.0, $hDip - ($inset * 2.0))",
    "      $img.Stretch = [System.Windows.Media.Stretch]::Uniform",
    "      [System.Windows.Controls.Canvas]::SetLeft($img, $inset); [System.Windows.Controls.Canvas]::SetTop($img, $inset)",
    "      $canvasHost = New-Object System.Windows.Controls.Canvas",
    "      $canvasHost.Width = $wDip; $canvasHost.Height = $hDip",
    "      [void]$canvasHost.Children.Add($img)",
    "      [void]$fixedPage.Children.Add($canvasHost)",
    "    } elseif ($scaleModeVal -eq 'fit') {",
    "      $img.Width = $wDip; $img.Height = $hDip; $img.Stretch = [System.Windows.Media.Stretch]::Uniform",
    "      [void]$fixedPage.Children.Add($img)",
    "    } else {",
    "      $img.Width = $wDip; $img.Height = $hDip; $img.Stretch = [System.Windows.Media.Stretch]::Fill",
    "      [void]$fixedPage.Children.Add($img)",
    "    }",
    "    if ($job.mirrorHorizontal -eq $true) { $img.RenderTransformOrigin = New-Object System.Windows.Point(0.5, 0.5); $img.RenderTransform = New-Object System.Windows.Media.ScaleTransform(-1.0, 1.0) }",
    "    [System.Windows.Media.RenderOptions]::SetBitmapScalingMode($img, [System.Windows.Media.BitmapScalingMode]::HighQuality)",
    "    $sz = New-Object System.Windows.Size($wDip, $hDip)",
    "    $fixedPage.Measure($sz); $fixedPage.Arrange((New-Object System.Windows.Rect(0,0,$wDip,$hDip))); $fixedPage.UpdateLayout()",
    "    $pc = New-Object System.Windows.Documents.PageContent",
    "    ([System.Windows.Markup.IAddChild]$pc).AddChild($fixedPage)",
    "    [void]$fixedDoc.Pages.Add($pc)",
    "  }",
    "  $writer = [System.Printing.PrintQueue]::CreateXpsDocumentWriter($pq)",
    "  $writer.Write($fixedDoc, $t)",
    "  return @{ ok = $true; printerName = $pInfo.name; pageCount = @($job.pages).Count; copies = $copiesVal; scale = 100; applied = @{ mediaType = if ($mediaOpt) { $mediaOpt.displayName } else { $job.paperType }; paperSource = if ($sourceOpt) { $sourceOpt.displayName } else { $job.paperSource }; quality = $job.printQuality; colorMode = $job.colorMode; paperSize = $job.paperSize; orientation = $job.orientation; mirrorHorizontal = ($job.mirrorHorizontal -eq $true) } }",
    "}",
    "",
    "function Test-AllowedOrigin([string]$orig) {",
    "  if ([string]::IsNullOrEmpty($orig)) { return $true }",
    "  if ($orig -match '^https?://(localhost|127\\.0\\.0\\.1)(:\\d+)?$') { return $true }",
    "  if ($orig -eq 'https://sunilxerox.onrender.com') { return $true }",
    "  return $false",
    "}",
    "",
    "function Send-Resp($stream, [int]$code, [string]$reason, [string]$ct, [byte[]]$body, [string]$origin) {",
    "  $hdr = \"HTTP/1.1 $code $reason`r`nAccess-Control-Allow-Origin: $origin`r`nVary: Origin`r`nAccess-Control-Allow-Methods: GET, POST, OPTIONS`r`nAccess-Control-Allow-Headers: Content-Type, X-Print-Bridge-Token, X-Print-Bridge-Client`r`nAccess-Control-Allow-Private-Network: true`r`nCache-Control: no-store`r`nContent-Type: $ct`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n\"",
    "  $hb = [System.Text.Encoding]::ASCII.GetBytes($hdr)",
    "  $stream.Write($hb, 0, $hb.Length)",
    "  if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }",
    "  $stream.Flush()",
    "}",
    "",
    "while ($true) {",
    "  $client = $listener.AcceptTcpClient()",
    "  try {",
    "    $stream = $client.GetStream(); $stream.ReadTimeout = 10000",
    "    $ms = [System.IO.MemoryStream]::new(); $buf = New-Object byte[] 8192; $headerEnd = -1",
    "    while ($headerEnd -lt 0) {",
    "      $r = $stream.Read($buf, 0, $buf.Length); if ($r -le 0) { break }",
    "      $ms.Write($buf, 0, $r)",
    "      $txt = [System.Text.Encoding]::ASCII.GetString($ms.ToArray())",
    "      $headerEnd = $txt.IndexOf(\"`r`n`r`n\")",
    "      if ($ms.Length -gt 65536) { break }",
    "    }",
    "    $all = $ms.ToArray(); if ($all.Length -eq 0 -or $headerEnd -lt 0) { $client.Close(); continue }",
    "    $hText = [System.Text.Encoding]::ASCII.GetString($all, 0, $headerEnd)",
    "    $hLines = $hText -split \"`r`n\"",
    "    $req = $hLines[0] -split ' '; $method = $req[0].ToUpper(); $path = ($req[1] -split '\\?')[0].ToLower()",
    "    $cLen = 0; $orig = ''; $reqToken = ''; $cors = 'https://sunilxerox.onrender.com'",
    "    foreach ($hl in $hLines) { if ($hl -match '^Content-Length:\\s*(\\d+)') { $cLen = [int]$matches[1] }; if ($hl -match '^Origin:\\s*(.+)$') { $orig = $matches[1].Trim() }; if ($hl -match '^X-Print-Bridge-Token:\\s*(.+)$') { $reqToken = $matches[1].Trim() } }",
    "    if (-not (Test-AllowedOrigin $orig)) { Send-Resp $stream 403 'Forbidden' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes('{\"error\":\"Origin denied\"}')) 'null'; $client.Close(); continue }",
    "    if ($method -ne 'OPTIONS' -and $reqToken -ne $bridgeToken) { Send-Resp $stream 403 'Forbidden' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes('{\"error\":\"Print bridge pairing token missing or invalid. Download the Setup .bat again from the app.\"}')) 'null'; $client.Close(); continue }",
    "    $cors = if ($orig) { $orig } else { 'https://sunilxerox.onrender.com' }",
    "    $bStart = $headerEnd + 4; $bodyText = ''",
    "    if ($cLen -gt 0) {",
    "      while (($ms.Length - $bStart) -lt $cLen) { $r = $stream.Read($buf, 0, $buf.Length); if ($r -le 0) { break }; $ms.Write($buf, 0, $r) }",
    "      $fin = $ms.ToArray(); $act = [Math]::Min($cLen, $fin.Length - $bStart)",
    "      if ($act -gt 0) { $bodyText = [System.Text.Encoding]::UTF8.GetString($fin, $bStart, $act) }",
    "    }",
    "    if ($method -eq 'OPTIONS') { Send-Resp $stream 204 'No Content' 'text/plain' ([byte[]]@()) $cors }",
    "    elseif ($method -eq 'GET' -and $path -eq '/api/print/printers') {",
    "      $json = (Get-PrintersPayload) | ConvertTo-Json -Depth 6 -Compress",
    "      Send-Resp $stream 200 'OK' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($json)) $cors",
    "    } elseif ($method -eq 'POST' -and $path -eq '/api/print/open-driver-properties') {",
    "      $cfg = $bodyText | ConvertFrom-Json",
    "      $inv = Get-PrintersPayload",
    "      $p = $inv.printers | Where-Object { $_.name -eq [string]$cfg.printerName } | Select-Object -First 1",
    "      if (-not $p) { throw 'Printer not found.' }",
    "      Start-Process -FilePath 'rundll32.exe' -ArgumentList @('printui.dll,PrintUIEntry', '/e', '/n', $p.name)",
    "      $json = (@{ ok = $true; printerName = $p.name } | ConvertTo-Json -Compress)",
    "      Send-Resp $stream 200 'OK' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($json)) $cors",
    "    } elseif ($method -eq 'POST' -and $path -eq '/api/print/execute') {",
    "      $job = $bodyText | ConvertFrom-Json",
    "      $inv = Get-PrintersPayload",
    "      $res = Invoke-DirectPrint $job $inv",
    "      $json = ($res | ConvertTo-Json -Depth 4 -Compress)",
    "      Write-Host \"[PRINTED] $($res.printerName) ($($res.applied.mediaType) / $($res.applied.quality))\" -ForegroundColor Green",
    "      Send-Resp $stream 200 'OK' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($json)) $cors",
    "    } else { Send-Resp $stream 404 'Not Found' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes('{\"error\":\"Not found\"}')) $cors }",
    "  } catch {",
    "    $err = (@{ error = $_.Exception.Message } | ConvertTo-Json -Compress)",
    "    try { Send-Resp $client.GetStream() 500 'Error' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($err)) $cors } catch {}",
    "  } finally { $client.Close() }",
    "}",
  ];
  return lines.join("\r\n") + "\r\n";
}

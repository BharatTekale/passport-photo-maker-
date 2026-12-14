/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface WindowsPrinterCapabilityOption {
  name: string;
  displayName: string;
}

export interface WindowsPaperSizeOption extends WindowsPrinterCapabilityOption {
  widthMm?: number | null;
  heightMm?: number | null;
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

export type PaperTypePresetKey = "glossy" | "matte" | "plain" | "custom";
export type PrintQualityPresetKey = "best" | "normal" | "draft";
export type PrintColorMode = "color" | "grayscale";

export interface ShopPrintPreset {
  printerName: string;
  paperTypePreset: PaperTypePresetKey;
  driverMediaType: string;
  printQuality: PrintQualityPresetKey;
  colorMode: PrintColorMode;
  savedAt: number;
}

export interface ExecuteNativePrintPayload {
  printerName: string;
  paperSize: string;
  widthMm: number;
  heightMm: number;
  orientation: "portrait" | "landscape";
  paperType: string;
  printQuality: PrintQualityPresetKey;
  colorMode: PrintColorMode;
  copies: number;
  scale: 100;
  pages: Array<{ dataUrl: string; widthMm: number; heightMm: number }>;
  pdfBase64?: string;
}

export interface ExecuteNativePrintResult {
  ok: true;
  printerName: string;
  pageCount: number;
  copies: number;
  scale: 100;
  applied: {
    mediaType: string | null;
    quality: string | null;
    colorMode: string | null;
    paperSize: string | null;
    orientation: "portrait" | "landscape";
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
  { id: "matte", label: "Matte Photo", shortLabel: "Matte", keyword: "Matte" },
  { id: "plain", label: "Plain Paper", shortLabel: "Plain", keyword: "Plain" },
];

export const PRINT_QUALITY_PILLS: Array<{
  id: PrintQualityPresetKey;
  label: string;
  shortLabel: string;
}> = [
  { id: "best", label: "Best (Photo)", shortLabel: "Best" },
  { id: "normal", label: "Normal", shortLabel: "Normal" },
  { id: "draft", label: "Draft", shortLabel: "Draft" },
];

let cachedDiscovery: { timestamp: number; data: LocalPrintBridgeDiscovery } | null = null;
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
    return {
      printerName: parsed.printerName.trim(),
      paperTypePreset,
      driverMediaType:
        typeof parsed.driverMediaType === "string" && parsed.driverMediaType.trim()
          ? parsed.driverMediaType.trim()
          : "Glossy",
      printQuality,
      colorMode,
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
  if (/glossy|luster|lustre|brochure|photo\s*paper/i.test(low) && !/matte/i.test(low)) {
    return "glossy";
  }
  if (/matte|heavy|card/i.test(low)) {
    return "matte";
  }
  if (/plain|unspecified|normal|standard/i.test(low)) {
    return "plain";
  }
  return "custom";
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
    return preset === "matte" ? "Matte" : preset === "plain" ? "Plain" : "Glossy";
  }

  if (preset === "glossy") {
    const glossy =
      mediaTypes.find(
        (m) =>
          (/glossy|luster|lustre/i.test(m.displayName) || /glossy|photographic/i.test(m.name)) &&
          !/matte/i.test(m.displayName)
      ) ||
      mediaTypes.find(
        (m) => /photo|brochure/i.test(m.displayName) && !/matte/i.test(m.displayName)
      );
    if (glossy) return glossy.name;
  } else if (preset === "matte") {
    const matte =
      mediaTypes.find((m) => /matte/i.test(m.displayName) || /matte/i.test(m.name)) ||
      mediaTypes.find((m) => /heavy|card|thick/i.test(m.displayName));
    if (matte) return matte.name;
  } else if (preset === "plain") {
    const plain =
      mediaTypes.find((m) => /^plain/i.test(m.displayName) || /:plain$/i.test(m.name)) ||
      mediaTypes.find((m) => /plain|standard|normal/i.test(m.displayName));
    if (plain) return plain.name;
  }

  // Fallback to non-unspecified or first driver option
  const firstUseful = mediaTypes.find((m) => !/unspecified/i.test(m.name));
  return (firstUseful || mediaTypes[0]).name;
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

function isWindowsDesktopBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  return !isMobile && /Windows/i.test(ua);
}

function isLoopbackHost(): boolean {
  if (typeof window === "undefined") return false;
  const h = window.location.hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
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

  // 1. Check same-origin backend first (works on localhost:3000, localhost:3100, etc.)
  const sameOrigin = await fetchPrintersFromBase("", 4500);
  if (sameOrigin?.supported && Array.isArray(sameOrigin.printers) && sameOrigin.printers.length > 0) {
    const data: LocalPrintBridgeDiscovery = {
      available: true,
      baseUrl: "",
      defaultPrinter: sameOrigin.defaultPrinter,
      printers: sameOrigin.printers,
    };
    cachedDiscovery = { timestamp: Date.now(), data };
    return data;
  }

  // 2. If hosted remotely (e.g. Render Linux) on a Windows shop PC, probe local bridge ports 3100 / 3000
  if (!isLoopbackHost() && isWindowsDesktopBrowser()) {
    const candidates = ["http://127.0.0.1:3100", "http://127.0.0.1:3000"];
    for (const candidate of candidates) {
      const probe = await fetchPrintersFromBase(candidate, 950);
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
}

export async function openPrinterDriverProperties(
  baseUrl: string,
  printerName: string
): Promise<void> {
  const prefix = baseUrl ? baseUrl.replace(/\/+$/, "") : "";
  const res = await fetch(`${prefix}/api/print/open-driver-properties`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
      headers: { "Content-Type": "application/json" },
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
 * Exact physical-mm browser print fallback via hidden iframe + dynamic @page CSS.
 * Enforces margin: 0mm and print-color-adjust: exact so borders and studio backdrops
 * print accurately when the local Windows Print Bridge is unavailable.
 */
export async function printSheetsViaBrowserFallback(options: {
  pages: Array<{ dataUrl: string; widthMm: number; heightMm: number }>;
  title?: string;
  onError?: (message: string) => void;
}): Promise<boolean> {
  const { pages, title = "Print Passport Photos", onError } = options;
  if (pages.length === 0) return false;

  const safeW = Number(pages[0]?.widthMm) || 148;
  const safeH = Number(pages[0]?.heightMm) || 105;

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
      width: ${safeW}mm;
      height: ${safeH}mm;
      margin: 0mm;
      padding: 0mm;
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
      object-fit: fill;
    }
  `;
  doc.head.appendChild(styleEl);

  const imgElements: HTMLImageElement[] = [];
  pages.forEach((pg, idx) => {
    const wrapper = doc.createElement("div");
    wrapper.className = "sheet-page";
    wrapper.style.width = `${Number(pg.widthMm) || safeW}mm`;
    wrapper.style.height = `${Number(pg.heightMm) || safeH}mm`;
    const imgEl = doc.createElement("img");
    imgEl.alt = `Passport photo print sheet ${idx + 1}`;
    imgEl.src = pg.dataUrl;
    wrapper.appendChild(imgEl);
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

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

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

export interface WindowsPrintersResponse {
  supported: boolean;
  platform: string;
  reason?: string;
  defaultPrinter: string | null;
  printers: WindowsPrinterInfo[];
}

export interface PrintablePagePayload {
  dataUrl: string;
  widthMm: number;
  heightMm: number;
}

export type PrintDuplexMode = "simplex" | "duplex";
export type PrintScaleMode = "exact100" | "fit" | "shrink";

export interface WindowsPrintJobRequest {
  printerName: string;
  paperSize?: string;
  widthMm?: number;
  heightMm?: number;
  orientation?: "portrait" | "landscape";
  paperType?: string;
  paperSource?: string;
  printQuality?: string;
  colorMode?: string;
  duplex?: PrintDuplexMode;
  borderless?: boolean;
  collate?: boolean;
  scaleMode?: PrintScaleMode;
  mirrorHorizontal?: boolean;
  copies?: number;
  scale?: number;
  pages?: PrintablePagePayload[];
  pdfBase64?: string;
}

export interface WindowsPrintJobResult {
  ok: true;
  printerName: string;
  pageCount: number;
  copies: number;
  scale: number;
  applied: {
    mediaType: string | null;
    paperSource: string | null;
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

export class PrintBridgeError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 500, code = "PRINT_ERROR") {
    super(message);
    this.name = "PrintBridgeError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function isWindowsPlatform(): boolean {
  return process.platform === "win32";
}

export function sanitizeCopies(copies: unknown): number {
  const n = Number(copies);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(99, Math.round(n)));
}

export function resolveDriverMediaType(
  requested: string | undefined,
  available: WindowsPrinterCapabilityOption[]
): WindowsPrinterCapabilityOption | null {
  if (!available || available.length === 0) return null;
  const query = (requested || "").trim().toLowerCase();
  if (!query) {
    // Default preference: Glossy / Photo if available, else first non-unspecified
    return (
      available.find((o) => /glossy/i.test(o.displayName) || /glossy/i.test(o.name)) ||
      available.find((o) => /photo/i.test(o.displayName) || /photo/i.test(o.name)) ||
      available.find((o) => !/unspecified/i.test(o.name)) ||
      available[0]
    );
  }

  // 1. Exact PrintSchema option name or exact displayName match
  const exact = available.find(
    (o) => o.name.toLowerCase() === query || o.displayName.toLowerCase() === query
  );
  if (exact) return exact;

  // 2. Semantic preset matching (Glossy / Photo / Matte / Plain across HP, Canon, Epson, Laser)
  if (query.includes("glossy")) {
    return (
      available.find(
        (o) =>
          (/glossy|luster|lustre|semi-?gloss|platinum/i.test(o.displayName) ||
            /glossy|photographic/i.test(o.name)) &&
          !/matte/i.test(o.displayName)
      ) ||
      available.find((o) => /photo|brochure/i.test(o.displayName) && !/matte/i.test(o.displayName)) ||
      null
    );
  }
  if (query.includes("matte")) {
    return (
      available.find((o) => /matte/i.test(o.displayName) || /matte/i.test(o.name)) ||
      available.find((o) => /heavy|card|thick|presentation/i.test(o.displayName)) ||
      null
    );
  }
  if (query.includes("photo")) {
    return (
      available.find(
        (o) => /photo|glossy|inkjet|luster|lustre/i.test(o.displayName) || /photo/i.test(o.name)
      ) || null
    );
  }
  if (query.includes("pvc") || query.includes("dragon") || query.includes("card")) {
    return (
      available.find((o) => /pvc|card|thick|heavy|film|plastic/i.test(o.displayName)) ||
      available.find((o) => /glossy|photo|inkjet/i.test(o.displayName) || /photographic/i.test(o.name)) ||
      available.find((o) => /matte/i.test(o.displayName)) ||
      null
    );
  }
  if (query.includes("plain") || query.includes("recycled")) {
    return (
      available.find((o) => /^plain paper$/i.test(o.displayName) || /:plain$/i.test(o.name)) ||
      available.find((o) => /^plain/i.test(o.displayName)) ||
      available.find((o) => /plain|standard|normal|recycled/i.test(o.displayName)) ||
      null
    );
  }

  // 3. Partial substring fallback
  return (
    available.find(
      (o) => o.displayName.toLowerCase().includes(query) || o.name.toLowerCase().includes(query)
    ) || null
  );
}

export function resolveDriverPaperSource(
  requested: string | undefined,
  available: WindowsPrinterPaperSourceOption[] | undefined
): WindowsPrinterPaperSourceOption | null {
  if (!available || available.length === 0) return null;
  const query = (requested || "").trim().toLowerCase();
  if (!query || query === "auto" || query === "autoselect") {
    return (
      available.find((o) => /autoselect|auto\s*select/i.test(o.name) || /auto/i.test(o.displayName)) ||
      available.find((o) => /main\s*tray|tray\s*1/i.test(o.displayName)) ||
      available[0]
    );
  }

  const exact = available.find(
    (o) => o.name.toLowerCase() === query || o.displayName.toLowerCase() === query
  );
  if (exact) return exact;

  if (query.includes("main")) {
    return (
      available.find((o) => /main/i.test(o.displayName) || /tray\s*1/i.test(o.displayName)) ||
      available.find((o) => /auto/i.test(o.displayName)) ||
      available[0]
    );
  }
  if (query.includes("photo")) {
    return available.find((o) => /photo/i.test(o.displayName) || /photo/i.test(o.name)) || null;
  }
  if (query.includes("rear") || query.includes("manual")) {
    return (
      available.find((o) => /rear|manual|bypass/i.test(o.displayName) || /manual/i.test(o.name)) ||
      null
    );
  }

  return (
    available.find(
      (o) => o.displayName.toLowerCase().includes(query) || o.name.toLowerCase().includes(query)
    ) || null
  );
}

export function resolveDriverQuality(
  requested: string | undefined,
  available: WindowsPrinterCapabilityOption[]
): WindowsPrinterCapabilityOption | null {
  if (!available || available.length === 0) return null;
  const q = (requested || "high").trim().toLowerCase();

  if (q.includes("best") || q.includes("high") || q.includes("photo") || q.includes("fine")) {
    return (
      available.find((o) => /:high$/i.test(o.name) || /best|high|photo|fine/i.test(o.displayName)) ||
      available[available.length - 1]
    );
  }
  if (q.includes("draft") || q.includes("fast")) {
    return (
      available.find((o) => /:draft$/i.test(o.name) || /draft|fast|eco/i.test(o.displayName)) ||
      available[0]
    );
  }
  return (
    available.find((o) => /:normal$/i.test(o.name) || /normal|standard/i.test(o.displayName)) ||
    available[0]
  );
}

export function resolveDriverColorMode(
  requested: string | undefined,
  available: WindowsPrinterCapabilityOption[]
): WindowsPrinterCapabilityOption | null {
  if (!available || available.length === 0) return null;
  const c = (requested || "color").trim().toLowerCase();

  if (c === "bw" || c === "bw-sharp" || c.includes("gray") || c.includes("mono")) {
    return (
      available.find((o) => /grayscale|greyscale/i.test(o.name) || /gray/i.test(o.displayName)) ||
      available.find((o) => /monochrome/i.test(o.name) || /black|mono/i.test(o.displayName)) ||
      available[0]
    );
  }
  return (
    available.find((o) => /:color$/i.test(o.name) || /^color$/i.test(o.displayName)) ||
    available[0]
  );
}

export function resolveDriverPaperSize(
  paperSize: string | undefined,
  widthMm: number,
  heightMm: number,
  available: WindowsPaperSizeOption[]
): {
  optionName: string | null;
  displayName: string | null;
  isCustom: boolean;
  shortMicrons: number;
  longMicrons: number;
} {
  const shortMm = Math.max(10, Math.min(widthMm, heightMm));
  const longMm = Math.max(10, Math.max(widthMm, heightMm));
  const shortMicrons = Math.round(shortMm * 1000);
  const longMicrons = Math.round(longMm * 1000);

  if (!available || available.length === 0) {
    return { optionName: null, displayName: null, isCustom: false, shortMicrons, longMicrons };
  }

  const sizeKey = (paperSize || "").trim().toLowerCase();
  const nonRotated = available.filter((o) => !/rotated/i.test(o.name) && !/rotated/i.test(o.displayName));
  const searchPool = nonRotated.length > 0 ? nonRotated : available;

  if (sizeKey === "a6") {
    const a6 =
      searchPool.find((o) => /isoa6$/i.test(o.name) || /^a6$/i.test(o.displayName)) ||
      searchPool.find((o) => /\ba6\b/i.test(o.displayName));
    if (a6) {
      return {
        optionName: a6.name,
        displayName: a6.displayName,
        isCustom: false,
        shortMicrons,
        longMicrons,
      };
    }
  } else if (sizeKey === "a4") {
    const a4 =
      searchPool.find((o) => /isoa4$/i.test(o.name) || /^a4$/i.test(o.displayName)) ||
      searchPool.find((o) => /\ba4\b/i.test(o.displayName) && !/extra|small/i.test(o.displayName));
    if (a4) {
      return {
        optionName: a4.name,
        displayName: a4.displayName,
        isCustom: false,
        shortMicrons,
        longMicrons,
      };
    }
  } else if (sizeKey === "4x6" || sizeKey === "4×6") {
    const p4x6 = searchPool.find(
      (o) =>
        /4x\s*6/i.test(o.name) ||
        /4\s*[x×]\s*6/i.test(o.displayName) ||
        /10x15|100x150|hagaki/i.test(o.displayName)
    );
    if (p4x6) {
      return {
        optionName: p4x6.name,
        displayName: p4x6.displayName,
        isCustom: false,
        shortMicrons,
        longMicrons,
      };
    }
  }

  // Exact physical dimension match within +/- 2.0 mm (ignoring orientation)
  const dimMatch = searchPool.find((o) => {
    if (!o.widthMm || !o.heightMm) return false;
    const oShort = Math.min(o.widthMm, o.heightMm);
    const oLong = Math.max(o.widthMm, o.heightMm);
    return Math.abs(oShort - shortMm) <= 2.0 && Math.abs(oLong - longMm) <= 2.0;
  });
  if (dimMatch) {
    return {
      optionName: dimMatch.name,
      displayName: dimMatch.displayName,
      isCustom: false,
      shortMicrons,
      longMicrons,
    };
  }

  // Custom media size if printer driver exposes psk:CustomMediaSize
  const customOpt = available.find((o) => /custommediasize/i.test(o.name));
  if (customOpt) {
    return {
      optionName: customOpt.name,
      displayName: `Custom (${Math.round(shortMm)}×${Math.round(longMm)} mm)`,
      isCustom: true,
      shortMicrons,
      longMicrons,
    };
  }

  return { optionName: null, displayName: null, isCustom: false, shortMicrons, longMicrons };
}

function encodePowerShellUtf16(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

async function runPowerShellJson<T>(script: string, sta = false, timeoutMs = 20_000): Promise<T> {
  const args = ["-NoProfile", "-NonInteractive"];
  if (sta) args.push("-Sta");
  args.push("-EncodedCommand", encodePowerShellUtf16(script));

  const { stdout, stderr } = await execFileAsync("powershell.exe", args, {
    timeout: timeoutMs,
    maxBuffer: 12 * 1024 * 1024,
    windowsHide: true,
    encoding: "utf8",
  });

  const cleanOut = (stdout || "").trim();
  if (!cleanOut) {
    throw new PrintBridgeError(
      stderr?.trim() || "PowerShell print service returned an empty response.",
      500,
      "POWERSHELL_EMPTY"
    );
  }
  return JSON.parse(cleanOut) as T;
}

const ENUMERATE_PRINTERS_PS = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Printing
Add-Type -AssemblyName ReachFramework

$defName = ''
try { $defName = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName } catch {}

$cimMap = @{}
try {
  foreach ($cp in (Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue)) {
    $cimMap[[string]$cp.Name] = $cp
  }
} catch {}

$ls = New-Object System.Printing.LocalPrintServer
$printers = @()
foreach ($pq in $ls.GetPrintQueues()) {
  $name = [string]$pq.Name
  $cim = $cimMap[$name]
  $qStatus = [string]$pq.QueueStatus
  $workOffline = if ($cim) { [bool]$cim.WorkOffline } else { $false }
  $errState = if ($cim) { [int]$cim.DetectedErrorState } else { 0 }
  $isOffline = $workOffline -or ($qStatus -match 'Offline') -or ($pq.IsOffline) -or ($errState -eq 9)
  $isPaperOut = ($qStatus -match 'PaperOut') -or ($errState -eq 4)
  $hasError = ($qStatus -match 'Error|PaperJam|DoorOpen|NoToner|UserIntervention') -or ($errState -in @(4,6,7,8,10,11))

  $mediaTypes = @()
  $paperSources = @()
  $paperSizes = @()
  $qualities = @()
  $colorModes = @()

  try {
    $ms = $pq.GetPrintCapabilitiesAsXml()
    $sr = New-Object System.IO.StreamReader($ms)
    $xml = [xml]$sr.ReadToEnd()
    $ns = New-Object System.Xml.XmlNamespaceManager($xml.NameTable)
    $ns.AddNamespace('psf', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework')
    $ns.AddNamespace('psk', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords')

    foreach ($m in $xml.SelectNodes("//psf:Feature[@name='psk:PageMediaType']/psf:Option", $ns)) {
      $optName = [string]$m.GetAttribute('name')
      $dispNode = $m.SelectSingleNode("psf:Property[@name='psk:DisplayName']/psf:Value", $ns)
      $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }
      if ($optName) { $mediaTypes += [PSCustomObject]@{ name = $optName; displayName = $disp } }
    }
    foreach ($binFeat in @('psk:JobInputBin', 'psk:DocumentInputBin', 'psk:PageInputBin')) {
      $binNodes = $xml.SelectNodes("//psf:Feature[@name='$binFeat']/psf:Option", $ns)
      if ($binNodes -and $binNodes.Count -gt 0) {
        foreach ($b in $binNodes) {
          $optName = [string]$b.GetAttribute('name')
          $dispNode = $b.SelectSingleNode("psf:Property[@name='psk:DisplayName']/psf:Value", $ns)
          $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }
          if ($optName) { $paperSources += [PSCustomObject]@{ name = $optName; displayName = $disp; featureName = $binFeat } }
        }
        break
      }
    }
    foreach ($s in $xml.SelectNodes("//psf:Feature[@name='psk:PageMediaSize']/psf:Option", $ns)) {
      $optName = [string]$s.GetAttribute('name')
      $dispNode = $s.SelectSingleNode("psf:Property[@name='psk:DisplayName']/psf:Value", $ns)
      $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }
      $wNode = $s.SelectSingleNode("psf:ScoredProperty[@name='psk:MediaSizeWidth']/psf:Value", $ns)
      $hNode = $s.SelectSingleNode("psf:ScoredProperty[@name='psk:MediaSizeHeight']/psf:Value", $ns)
      $wMm = if ($wNode -and $wNode.InnerText) { [Math]::Round(([double]$wNode.InnerText) / 1000.0, 1) } else { $null }
      $hMm = if ($hNode -and $hNode.InnerText) { [Math]::Round(([double]$hNode.InnerText) / 1000.0, 1) } else { $null }
      if ($optName) { $paperSizes += [PSCustomObject]@{ name = $optName; displayName = $disp; widthMm = $wMm; heightMm = $hMm } }
    }
    foreach ($q in $xml.SelectNodes("//psf:Feature[@name='psk:PageOutputQuality']/psf:Option", $ns)) {
      $optName = [string]$q.GetAttribute('name')
      $dispNode = $q.SelectSingleNode("psf:Property[@name='psk:DisplayName']/psf:Value", $ns)
      $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }
      if ($optName) { $qualities += [PSCustomObject]@{ name = $optName; displayName = $disp } }
    }
    foreach ($c in $xml.SelectNodes("//psf:Feature[@name='psk:PageOutputColor']/psf:Option", $ns)) {
      $optName = [string]$c.GetAttribute('name')
      $dispNode = $c.SelectSingleNode("psf:Property[@name='psk:DisplayName']/psf:Value", $ns)
      $disp = if ($dispNode -and $dispNode.InnerText) { $dispNode.InnerText.Trim() } else { ($optName -replace '^[^:]+:', '') }
      if ($optName) { $colorModes += [PSCustomObject]@{ name = $optName; displayName = $disp } }
    }
  } catch {}

  $driverName = if ($pq.QueueDriver) { [string]$pq.QueueDriver.Name } else { '' }
  $portName = if ($pq.QueuePort) { [string]$pq.QueuePort.Name } else { '' }
  $isVirtual = ($name -match 'Microsoft Print to PDF|Microsoft XPS|Fax|OneNote|Send To') -or ($portName -match 'PORTPROMPT:|SHRFAX:|FILE:')

  $statusText = if ($isPaperOut) { 'Out of Paper' }
    elseif ($isOffline) { 'Offline' }
    elseif ($qStatus -match 'Paused') { 'Paused' }
    elseif ($hasError) { $qStatus }
    else { 'Ready' }

  $printers += [PSCustomObject]@{
    name = $name
    isDefault = ($name -eq $defName)
    driverName = $driverName
    portName = $portName
    status = $statusText
    isOffline = $isOffline
    isPaperOut = $isPaperOut
    hasError = $hasError
    isVirtual = $isVirtual
    mediaTypes = @($mediaTypes)
    paperSources = @($paperSources)
    paperSizes = @($paperSizes)
    qualities = @($qualities)
    colorModes = @($colorModes)
  }
}

$out = [PSCustomObject]@{
  supported = $true
  platform = 'win32'
  defaultPrinter = if ($defName) { $defName } else { $null }
  printers = @($printers)
}
$json = $out | ConvertTo-Json -Depth 6 -Compress
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::Out.Write($json)
`;

export async function getWindowsPrinters(): Promise<WindowsPrintersResponse> {
  if (!isWindowsPlatform()) {
    return {
      supported: false,
      platform: process.platform,
      reason: "Windows native printer bridge is only available when running locally on Windows.",
      defaultPrinter: null,
      printers: [],
    };
  }
  return await runPowerShellJson<WindowsPrintersResponse>(ENUMERATE_PRINTERS_PS, false, 15_000);
}

export async function openWindowsPrinterProperties(
  requestedPrinterName: string
): Promise<{ ok: true; printerName: string }> {
  if (!isWindowsPlatform()) {
    throw new PrintBridgeError(
      "Native Windows printer driver properties are only supported on a local Windows PC.",
      501,
      "UNSUPPORTED_PLATFORM"
    );
  }
  const cleanName = typeof requestedPrinterName === "string" ? requestedPrinterName.trim() : "";
  const inventory = await getWindowsPrinters();
  const matched = cleanName
    ? inventory.printers.find((p) => p.name === cleanName) || null
    : inventory.printers.find((p) => p.isDefault) || inventory.printers[0] || null;

  if (!matched) {
    throw new PrintBridgeError(
      cleanName ? `Printer "${cleanName}" was not found on this PC.` : "No installed printers found.",
      404,
      "PRINTER_NOT_FOUND"
    );
  }

  // Safe argument-array launch without shell interpolation
  const child = spawn("rundll32.exe", ["printui.dll,PrintUIEntry", "/e", "/n", matched.name], {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  child.unref();

  return { ok: true, printerName: matched.name };
}

const MAX_PRINT_PAGE_BYTES = 25 * 1024 * 1024; // 25 MB ceiling per rendered page

function detectPrintImageExt(buf: Buffer): "png" | "jpg" | "webp" | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "webp";
  }
  return null;
}

function decodeDataUrlToBuffer(dataUrl: string): { buffer: Buffer; ext: string } | null {
  const match = dataUrl.trim().match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const cleanB64 = match[2].replace(/\s+/g, "");
  if (cleanB64.length > Math.ceil((MAX_PRINT_PAGE_BYTES * 4) / 3) + 16) return null;
  const buf = Buffer.from(cleanB64, "base64");
  if (buf.length < 64 || buf.length > MAX_PRINT_PAGE_BYTES) return null;
  const ext = detectPrintImageExt(buf);
  if (!ext) return null;
  return { buffer: buf, ext };
}

function decodePdfBase64ToBuffer(rawPdf: string): Buffer | null {
  const trimmed = rawPdf.trim();
  const cleaned = trimmed.replace(/^data:application\/pdf;base64,/i, "").replace(/\s+/g, "");
  if (!cleaned) return null;
  const buf = Buffer.from(cleaned, "base64");
  if (buf.length < 100 || buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
    return null;
  }
  return buf;
}

function buildPrintExecutePs(jobJsonPath: string): string {
  const escapedPath = jobJsonPath.replace(/'/g, "''");
  return `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Printing
Add-Type -AssemblyName ReachFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName WindowsBase

$job = Get-Content -LiteralPath '${escapedPath}' -Raw -Encoding UTF8 | ConvertFrom-Json
$ls = New-Object System.Printing.LocalPrintServer
$pq = $ls.GetPrintQueue([string]$job.printerName)
$pq.Refresh()

$qStatus = [string]$pq.QueueStatus
if ($pq.IsOffline -or $qStatus -match 'Offline') {
  throw "Printer '$($job.printerName)' is offline. Check power and USB/Wi-Fi connection."
}
if ($qStatus -match 'PaperOut') {
  throw "Printer '$($job.printerName)' is out of paper. Please load paper and retry."
}
if ($qStatus -match 'PaperJam') {
  throw "Printer '$($job.printerName)' has a paper jam."
}
if ($qStatus -match 'DoorOpen') {
  throw "Printer '$($job.printerName)' cover/door is open."
}

$baseTicket = $pq.DefaultPrintTicket
$baseXml = New-Object System.Xml.XmlDocument
$baseXml.Load($baseTicket.GetXmlStream())
$ns = New-Object System.Xml.XmlNamespaceManager($baseXml.NameTable)
$ns.AddNamespace('psf', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework')
$ns.AddNamespace('psk', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords')

# Collect extra namespaces (like ns0000) declared on the driver's root PrintTicket so custom media option names validate cleanly
$extraNsAttrs = ''
foreach ($attr in $baseXml.DocumentElement.Attributes) {
  if ($attr.Name -like 'xmlns:*' -and $attr.Name -notin @('xmlns:psf','xmlns:psk','xmlns:xsi','xmlns:xsd')) {
    $extraNsAttrs += " $($attr.Name)=""$([System.Security.SecurityElement]::Escape($attr.Value))"""
  }
}

function Apply-TicketDelta([System.Printing.PrintQueue]$queue, [System.Printing.PrintTicket]$ticket, [string]$innerXml, [string]$extraNs) {
  if ([string]::IsNullOrWhiteSpace($innerXml)) { return $ticket }
  $xmlStr = "<?xml version=""1.0"" encoding=""UTF-8""?><psf:PrintTicket xmlns:psf=""http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework"" xmlns:xsi=""http://www.w3.org/2001/XMLSchema-instance"" xmlns:xsd=""http://www.w3.org/2001/XMLSchema"" xmlns:psk=""http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords""$extraNs version=""1"">$innerXml</psf:PrintTicket>"
  $ms = New-Object System.IO.MemoryStream
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($xmlStr)
  $ms.Write($bytes, 0, $bytes.Length)
  $ms.Position = 0
  $delta = New-Object System.Printing.PrintTicket($ms)
  $res = $queue.MergeAndValidatePrintTicket($ticket, $delta)
  return $res.ValidatedPrintTicket
}

$activeTicket = $baseTicket

# Apply each feature safely so one unsupported vendor keyword never discards the rest
$copiesVal = [Math]::Max(1, [Math]::Min(99, [int]$job.copies))
try {
  $activeTicket = Apply-TicketDelta $pq $activeTicket "<psf:ParameterInit name=""psk:JobCopiesAllDocuments""><psf:Value xsi:type=""xsd:integer"">$copiesVal</psf:Value></psf:ParameterInit>" $extraNsAttrs
} catch {}

if ($job.paperSizeOption) {
  try {
    if ($job.isCustomPaperSize -eq $true) {
      $wMic = [int]$job.shortMicrons
      $hMic = [int]$job.longMicrons
      $sizeXml = "<psf:Feature name=""psk:PageMediaSize""><psf:Option name=""$([System.Security.SecurityElement]::Escape([string]$job.paperSizeOption))""><psf:ScoredProperty name=""psk:MediaSizeWidth""><psf:Value xsi:type=""xsd:integer"">$wMic</psf:Value></psf:ScoredProperty><psf:ScoredProperty name=""psk:MediaSizeHeight""><psf:Value xsi:type=""xsd:integer"">$hMic</psf:Value></psf:ScoredProperty></psf:Option></psf:Feature>"
    } else {
      $sizeXml = "<psf:Feature name=""psk:PageMediaSize""><psf:Option name=""$([System.Security.SecurityElement]::Escape([string]$job.paperSizeOption))"" /></psf:Feature>"
    }
    $activeTicket = Apply-TicketDelta $pq $activeTicket $sizeXml $extraNsAttrs
  } catch {}
}

$orientOpt = if ($job.orientation -eq 'landscape') { 'psk:Landscape' } else { 'psk:Portrait' }
try {
  $activeTicket = Apply-TicketDelta $pq $activeTicket "<psf:Feature name=""psk:PageOrientation""><psf:Option name=""$orientOpt"" /></psf:Feature>" $extraNsAttrs
} catch {}

if ($job.mediaTypeOption) {
  try {
    $activeTicket = Apply-TicketDelta $pq $activeTicket "<psf:Feature name=""psk:PageMediaType""><psf:Option name=""$([System.Security.SecurityElement]::Escape([string]$job.mediaTypeOption))"" /></psf:Feature>" $extraNsAttrs
  } catch {}
}

if ($job.paperSourceOption) {
  try {
    $binFeatName = if ($job.paperSourceFeature) { [string]$job.paperSourceFeature } else { 'psk:JobInputBin' }
    $activeTicket = Apply-TicketDelta $pq $activeTicket "<psf:Feature name=""$([System.Security.SecurityElement]::Escape($binFeatName))""><psf:Option name=""$([System.Security.SecurityElement]::Escape([string]$job.paperSourceOption))"" /></psf:Feature>" $extraNsAttrs
  } catch {}
}

if ($job.qualityOption) {
  try {
    $activeTicket = Apply-TicketDelta $pq $activeTicket "<psf:Feature name=""psk:PageOutputQuality""><psf:Option name=""$([System.Security.SecurityElement]::Escape([string]$job.qualityOption))"" /></psf:Feature>" $extraNsAttrs
  } catch {}
}

if ($job.colorOption) {
  try {
    $activeTicket = Apply-TicketDelta $pq $activeTicket "<psf:Feature name=""psk:PageOutputColor""><psf:Option name=""$([System.Security.SecurityElement]::Escape([string]$job.colorOption))"" /></psf:Feature>" $extraNsAttrs
  } catch {}
}

if ($job.duplexOption) {
  try {
    $activeTicket = Apply-TicketDelta $pq $activeTicket "<psf:Feature name=""psk:JobDuplexAllDocumentsContiguously""><psf:Option name=""$([System.Security.SecurityElement]::Escape([string]$job.duplexOption))"" /></psf:Feature>" $extraNsAttrs
  } catch {}
}

if ($job.borderlessOption) {
  try {
    $activeTicket = Apply-TicketDelta $pq $activeTicket "<psf:Feature name=""psk:PageBorderless""><psf:Option name=""$([System.Security.SecurityElement]::Escape([string]$job.borderlessOption))"" /></psf:Feature>" $extraNsAttrs
  } catch {}
}

if ($job.collateOption) {
  try {
    $activeTicket = Apply-TicketDelta $pq $activeTicket "<psf:Feature name=""psk:DocumentCollate""><psf:Option name=""$([System.Security.SecurityElement]::Escape([string]$job.collateOption))"" /></psf:Feature>" $extraNsAttrs
  } catch {}
}

# Build page images list (either pre-rendered 300+ DPI PNGs or WinRT PDF rasterization)
$pageSpecs = @()
if ($job.pages -and $job.pages.Count -gt 0) {
  $pageSpecs = @($job.pages)
} elseif ($job.pdfFile) {
  [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime] | Out-Null
  [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  function Await-WinRt($op, $resultType) {
    $t = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
    $t.Wait()
    return $t.Result
  }
  $asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
  function Await-WinRtAction($act) {
    $t = $asTaskAction.Invoke($null, @($act))
    $t.Wait()
  }
  $sFile = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync([string]$job.pdfFile)) ([Windows.Storage.StorageFile])
  $pdfDoc = Await-WinRt ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($sFile)) ([Windows.Data.Pdf.PdfDocument])
  $pdfDir = [System.IO.Path]::GetDirectoryName([string]$job.pdfFile)
  for ($i = 0; $i -lt $pdfDoc.PageCount; $i++) {
    $pdfPage = $pdfDoc.GetPage([uint32]$i)
    $wDip = [double]$pdfPage.Size.Width
    $hDip = [double]$pdfPage.Size.Height
    $wMm = [Math]::Round($wDip * 25.4 / 96.0, 2)
    $hMm = [Math]::Round($hDip * 25.4 / 96.0, 2)
    $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
    $opts.DestinationWidth = [uint32][Math]::Max(1, [Math]::Round($wDip * 300.0 / 96.0))
    $opts.DestinationHeight = [uint32][Math]::Max(1, [Math]::Round($hDip * 300.0 / 96.0))
    $outPng = Join-Path $pdfDir "pdf_page_$i.png"
    $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    Await-WinRtAction ($pdfPage.RenderToStreamAsync($stream, $opts))
    $stream.Seek(0)
    $netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
    $fsOut = [System.IO.File]::OpenWrite($outPng)
    $netStream.CopyTo($fsOut)
    $fsOut.Dispose()
    $netStream.Dispose()
    $stream.Dispose()
    $pdfPage.Dispose()
    $pageSpecs += [PSCustomObject]@{ file = $outPng; widthMm = $wMm; heightMm = $hMm }
  }
}

if ($pageSpecs.Count -eq 0) {
  throw "No printable pages were provided."
}

$fixedDoc = New-Object System.Windows.Documents.FixedDocument
$dipPerMm = 96.0 / 25.4

foreach ($pg in $pageSpecs) {
  $wDip = [Math]::Max(10.0, [double]$pg.widthMm * $dipPerMm)
  $hDip = [Math]::Max(10.0, [double]$pg.heightMm * $dipPerMm)

  $fixedPage = New-Object System.Windows.Documents.FixedPage
  $fixedPage.Width = $wDip
  $fixedPage.Height = $hDip
  $fixedPage.Background = [System.Windows.Media.Brushes]::White

  $bmp = New-Object System.Windows.Media.Imaging.BitmapImage
  $bmp.BeginInit()
  $bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
  $bmp.UriSource = New-Object System.Uri([string]$pg.file)
  $bmp.EndInit()
  $bmp.Freeze()

  $scaleMode = if ($job.scaleMode) { [string]$job.scaleMode } else { 'exact100' }
  $imgW = $wDip
  $imgH = $hDip
  $imgX = 0.0
  $imgY = 0.0
  if ($scaleMode -eq 'shrink') {
    $padDip = 3.0 * $dipPerMm
    $imgW = [Math]::Max(10.0, $wDip - ($padDip * 2.0))
    $imgH = [Math]::Max(10.0, $hDip - ($padDip * 2.0))
    $imgX = $padDip
    $imgY = $padDip
  }

  $img = New-Object System.Windows.Controls.Image
  $img.Source = $bmp
  $img.Width = $imgW
  $img.Height = $imgH
  $img.Stretch = if ($scaleMode -eq 'exact100') { [System.Windows.Media.Stretch]::Fill } else { [System.Windows.Media.Stretch]::Uniform }
  if ($job.mirrorHorizontal -eq $true) {
    $img.RenderTransformOrigin = New-Object System.Windows.Point(0.5, 0.5)
    $img.RenderTransform = New-Object System.Windows.Media.ScaleTransform(-1.0, 1.0)
  }
  [System.Windows.Media.RenderOptions]::SetBitmapScalingMode($img, [System.Windows.Media.BitmapScalingMode]::HighQuality)
  [System.Windows.Controls.Canvas]::SetLeft($img, $imgX)
  [System.Windows.Controls.Canvas]::SetTop($img, $imgY)
  [void]$fixedPage.Children.Add($img)

  $sz = New-Object System.Windows.Size($wDip, $hDip)
  $fixedPage.Measure($sz)
  $fixedPage.Arrange((New-Object System.Windows.Rect(0, 0, $wDip, $hDip)))
  $fixedPage.UpdateLayout()

  $pageContent = New-Object System.Windows.Documents.PageContent
  ([System.Windows.Markup.IAddChild]$pageContent).AddChild($fixedPage)
  [void]$fixedDoc.Pages.Add($pageContent)
}

$writer = [System.Printing.PrintQueue]::CreateXpsDocumentWriter($pq)
$writer.Write($fixedDoc, $activeTicket)

$resObj = [PSCustomObject]@{
  ok = $true
  pageCount = $pageSpecs.Count
  copies = $copiesVal
}
$json = $resObj | ConvertTo-Json -Compress
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::Out.Write($json)
`;
}

export async function executeWindowsPrintJob(
  req: WindowsPrintJobRequest
): Promise<WindowsPrintJobResult> {
  const pagesInput = Array.isArray(req.pages) ? req.pages : [];
  if (pagesInput.length > 60) {
    throw new PrintBridgeError(
      "Print job exceeds the 60-page limit per batch. Split into smaller page ranges.",
      400,
      "TOO_MANY_PAGES"
    );
  }

  if (!isWindowsPlatform()) {
    throw new PrintBridgeError(
      "Direct Windows spooler printing is only supported on a local Windows PC.",
      501,
      "UNSUPPORTED_PLATFORM"
    );
  }

  const cleanPrinterName = typeof req.printerName === "string" ? req.printerName.trim() : "";
  const inventory = await getWindowsPrinters();
  const printer = cleanPrinterName
    ? inventory.printers.find((p) => p.name === cleanPrinterName) || null
    : inventory.printers.find((p) => p.isDefault) || inventory.printers[0] || null;

  if (!printer) {
    throw new PrintBridgeError(
      cleanPrinterName
        ? `Printer "${cleanPrinterName}" was not found on this Windows PC.`
        : "No printers are installed on this Windows PC.",
      404,
      "PRINTER_NOT_FOUND"
    );
  }

  if (printer.isOffline) {
    throw new PrintBridgeError(
      `Printer "${printer.name}" is offline. Turn on the printer and check USB or Wi-Fi connection.`,
      409,
      "PRINTER_OFFLINE"
    );
  }
  if (printer.isPaperOut) {
    throw new PrintBridgeError(
      `Printer "${printer.name}" is out of paper. Load paper into the tray and try again.`,
      409,
      "PRINTER_OUT_OF_PAPER"
    );
  }
  if (printer.hasError) {
    throw new PrintBridgeError(
      `Printer "${printer.name}" reported an error (${printer.status}). Check the printer before printing.`,
      409,
      "PRINTER_ERROR"
    );
  }

  const pdfBuffer = req.pdfBase64 ? decodePdfBase64ToBuffer(req.pdfBase64) : null;

  if (pagesInput.length === 0 && !pdfBuffer) {
    throw new PrintBridgeError(
      "Print request requires either rendered page images or a Print-Ready PDF.",
      400,
      "INVALID_PAYLOAD"
    );
  }

  const clampMm = (raw: unknown, fallback: number): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.min(1000, Math.max(10, n));
  };
  const firstWidthMm = clampMm(pagesInput[0]?.widthMm || req.widthMm, 148);
  const firstHeightMm = clampMm(pagesInput[0]?.heightMm || req.heightMm, 105);
  const resolvedOrientation: "portrait" | "landscape" =
    req.orientation === "landscape" || req.orientation === "portrait"
      ? req.orientation
      : firstWidthMm > firstHeightMm
      ? "landscape"
      : "portrait";

  const mediaMatch = resolveDriverMediaType(req.paperType, printer.mediaTypes);
  const paperSourceMatch = resolveDriverPaperSource(req.paperSource, printer.paperSources);
  const qualityMatch = resolveDriverQuality(req.printQuality, printer.qualities);
  const colorMatch = resolveDriverColorMode(req.colorMode, printer.colorModes);
  const paperMatch = resolveDriverPaperSize(
    req.paperSize,
    firstWidthMm,
    firstHeightMm,
    printer.paperSizes
  );
  const copies = sanitizeCopies(req.copies);
  const resolvedDuplex: PrintDuplexMode = req.duplex === "duplex" ? "duplex" : "simplex";
  const resolvedBorderless = req.borderless !== false;
  const resolvedCollate = req.collate !== false;
  const resolvedScaleMode: PrintScaleMode =
    req.scaleMode === "fit" || req.scaleMode === "shrink" ? req.scaleMode : "exact100";
  const resolvedMirrorHorizontal = req.mirrorHorizontal === true;
  const numericScale = resolvedScaleMode === "shrink" ? 96 : 100;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sunil-print-"));
  try {
    const writtenPages: Array<{ file: string; widthMm: number; heightMm: number }> = [];
    for (let i = 0; i < pagesInput.length; i++) {
      const p = pagesInput[i];
      const decoded = decodeDataUrlToBuffer(String(p?.dataUrl || ""));
      if (!decoded) {
        throw new PrintBridgeError(`Page ${i + 1} image data is invalid or corrupted.`, 400, "INVALID_PAGE_IMAGE");
      }
      const filePath = path.join(tmpDir, `page_${i}.${decoded.ext}`);
      fs.writeFileSync(filePath, decoded.buffer);
      writtenPages.push({
        file: filePath,
        widthMm: clampMm(p.widthMm, firstWidthMm),
        heightMm: clampMm(p.heightMm, firstHeightMm),
      });
    }

    let pdfFilePath: string | null = null;
    if (writtenPages.length === 0 && pdfBuffer) {
      pdfFilePath = path.join(tmpDir, "input.pdf");
      fs.writeFileSync(pdfFilePath, pdfBuffer);
    }

    const jobConfigPath = path.join(tmpDir, "job.json");
    fs.writeFileSync(
      jobConfigPath,
      JSON.stringify({
        printerName: printer.name,
        copies,
        orientation: resolvedOrientation,
        mediaTypeOption: mediaMatch?.name ?? null,
        paperSourceOption: paperSourceMatch?.name ?? null,
        paperSourceFeature: paperSourceMatch?.featureName ?? "psk:JobInputBin",
        qualityOption: qualityMatch?.name ?? null,
        colorOption: colorMatch?.name ?? null,
        duplexOption: resolvedDuplex === "duplex" ? "psk:TwoSidedLongEdge" : "psk:OneSided",
        borderlessOption: resolvedBorderless ? "psk:Borderless" : "psk:None",
        collateOption: resolvedCollate ? "psk:Collated" : "psk:Uncollated",
        scaleMode: resolvedScaleMode,
        mirrorHorizontal: resolvedMirrorHorizontal,
        paperSizeOption: paperMatch.optionName,
        isCustomPaperSize: paperMatch.isCustom,
        shortMicrons: paperMatch.shortMicrons,
        longMicrons: paperMatch.longMicrons,
        pages: writtenPages,
        pdfFile: pdfFilePath,
      }),
      "utf8"
    );

    const psRes = await runPowerShellJson<{ ok: boolean; pageCount: number; copies: number }>(
      buildPrintExecutePs(jobConfigPath),
      true,
      60_000
    );

    return {
      ok: true,
      printerName: printer.name,
      pageCount: psRes.pageCount || writtenPages.length || 1,
      copies: psRes.copies || copies,
      scale: numericScale,
      applied: {
        mediaType: mediaMatch?.displayName ?? req.paperType ?? null,
        paperSource: paperSourceMatch?.displayName ?? req.paperSource ?? null,
        quality: qualityMatch?.displayName ?? req.printQuality ?? null,
        colorMode: colorMatch?.displayName ?? req.colorMode ?? null,
        paperSize: paperMatch.displayName ?? req.paperSize ?? null,
        orientation: resolvedOrientation,
        duplex: resolvedDuplex,
        borderless: resolvedBorderless,
        collate: resolvedCollate,
        scaleMode: resolvedScaleMode,
        mirrorHorizontal: resolvedMirrorHorizontal,
      },
    };
  } catch (err) {
    if (err instanceof PrintBridgeError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (/offline/i.test(msg)) {
      throw new PrintBridgeError(msg, 409, "PRINTER_OFFLINE");
    }
    if (/out of paper|paperout/i.test(msg)) {
      throw new PrintBridgeError(msg, 409, "PRINTER_OUT_OF_PAPER");
    }
    throw new PrintBridgeError(
      `Failed to send job to "${printer.name}": ${msg.slice(0, 260)}`,
      500,
      "SPOOLER_ERROR"
    );
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup failures
    }
  }
}

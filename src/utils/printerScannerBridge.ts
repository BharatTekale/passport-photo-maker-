/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface HardwareScannerDevice {
  id: string;
  name: string;
  manufacturer: string;
  description?: string;
}

export interface BridgeStatusResult {
  connected: boolean;
  engine?: string;
  version?: string;
  scanners: HardwareScannerDevice[];
  error?: string;
}

export interface HardwareScanOptions {
  deviceId?: string;
  dpi: 150 | 200 | 300 | 600;
  colorMode: "color" | "grayscale" | "bw";
  source: "flatbed" | "adf";
  showDialog?: boolean;
}

export interface WifiEsclScanOptions {
  printerIp: string;
  dpi: 150 | 200 | 300;
  colorMode: "color" | "grayscale" | "bw";
  source: "flatbed" | "adf";
}

export const DEFAULT_BRIDGE_URL = "http://127.0.0.1:18622";

export function normalizeBridgeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_BRIDGE_URL;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
    if (!isLoopback || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
      throw new Error("Scanner Bridge URL must stay on local loopback (127.0.0.1 or localhost).");
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch (err) {
    if (err instanceof Error && err.message.includes("loopback")) {
      throw err;
    }
    throw new Error("Invalid local Scanner Bridge URL. Use http://127.0.0.1:18622.");
  }
}

export function isValidPrivateLanPrinterHost(rawHost: string): boolean {
  const clean = rawHost.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (!clean) return false;
  // Allow mDNS .local hostnames with optional port
  if (/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9-]+)*\.local(?::(\d{1,5}))?$/.test(clean)) {
    const portMatch = clean.match(/:(\d{1,5})$/);
    if (portMatch) {
      const port = Number(portMatch[1]);
      if (port < 1 || port > 65535) return false;
    }
    return true;
  }
  // Strictly allow RFC1918 private LAN IPv4 addresses only (10.x, 172.16-31.x, 192.168.x)
  const ipMatch = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?$/);
  if (!ipMatch) return false;
  const [a, b, c, d] = [Number(ipMatch[1]), Number(ipMatch[2]), Number(ipMatch[3]), Number(ipMatch[4])];
  if ([a, b, c, d].some((oct) => oct < 0 || oct > 255)) return false;
  if (ipMatch[5]) {
    const port = Number(ipMatch[5]);
    if (port < 1 || port > 65535) return false;
  }
  const isPrivateLan =
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31);
  return isPrivateLan;
}

export async function checkScannerBridgeStatus(
  bridgeUrl: string = DEFAULT_BRIDGE_URL
): Promise<BridgeStatusResult> {
  let base: string;
  try {
    base = normalizeBridgeUrl(bridgeUrl);
  } catch (err) {
    return {
      connected: false,
      scanners: [],
      error: err instanceof Error ? err.message : "Invalid local Scanner Bridge URL.",
    };
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 3200);

  try {
    const res = await fetch(`${base}/status`, {
      method: "GET",
      mode: "cors",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        connected: false,
        scanners: [],
        error: `Scanner bridge responded with HTTP ${res.status}.`,
      };
    }
    const data = await res.json();
    const rawList = Array.isArray(data?.scanners) ? data.scanners : [];
    const scanners: HardwareScannerDevice[] = rawList.map((s: Record<string, unknown>, i: number) => ({
      id: String(s.id ?? s.DeviceID ?? `scanner-${i}`),
      name: String(s.name ?? s.Name ?? `Scanner ${i + 1}`),
      manufacturer: String(s.manufacturer ?? s.Manufacturer ?? "Printer Scanner"),
      description: s.description ? String(s.description) : undefined,
    }));

    return {
      connected: true,
      engine: typeof data?.engine === "string" ? data.engine : "Windows WIA",
      version: typeof data?.version === "string" ? data.version : "1.0",
      scanners,
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    return {
      connected: false,
      scanners: [],
      error: isAbort
        ? "Timed out connecting to local Scanner Bridge on port 18622."
        : "Local Scanner Bridge is not running yet. Download & double-click the Windows Scanner Bridge below.",
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read scanned image data."));
    reader.readAsDataURL(blob);
  });
}

export async function scanFromHardwareBridge(
  bridgeUrl: string,
  options: HardwareScanOptions
): Promise<{ dataUrl: string; filename: string; byteLength: number }> {
  const base = normalizeBridgeUrl(bridgeUrl);
  const controller = new AbortController();
  // Physical flatbed / ADF scan can take up to 90s at high DPI
  const timeout = window.setTimeout(() => controller.abort(), 95000);

  try {
    const res = await fetch(`${base}/scan`, {
      method: "POST",
      mode: "cors",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: options.deviceId || "",
        dpi: options.dpi,
        colorMode: options.colorMode,
        source: options.source,
        showDialog: Boolean(options.showDialog),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      let errMsg = `Scanner returned HTTP ${res.status}`;
      try {
        const text = await res.text();
        if (text) {
          try {
            const parsed = JSON.parse(text);
            errMsg = parsed.error || errMsg;
          } catch {
            errMsg = text.slice(0, 220);
          }
        }
      } catch {
        // ignore parse errors
      }
      throw new Error(errMsg);
    }

    const blob = await res.blob();
    if (!blob || blob.size < 256) {
      throw new Error("Scanner returned an empty image. Check paper placement and scanner connection.");
    }

    const dataUrl = await blobToDataUrl(blob);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(11, 19);
    return {
      dataUrl,
      filename: `Printer_Scan_${options.dpi}DPI_${stamp}.jpg`,
      byteLength: blob.size,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("Scan timed out. Check if the printer scanner is awake and ready.");
    }
    throw err instanceof Error ? err : new Error("Hardware scan failed.");
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface AdfBatchScanResult {
  pages: Array<{ dataUrl: string; filename: string; byteLength: number }>;
  stoppedReason: string;
}

/**
 * Triggers continuous ADF multi-page scanning via the local Windows WIA Bridge.
 * Automatically feeds up to `maxPages` (default 20) pages until the feeder reports empty.
 */
export async function scanAdfBatchFromBridge(
  bridgeUrl: string,
  options: Omit<HardwareScanOptions, "source" | "showDialog"> & { maxPages?: number },
  onPageProgress?: (pageNum: number) => void
): Promise<AdfBatchScanResult> {
  const base = normalizeBridgeUrl(bridgeUrl);
  const maxPages = Math.max(1, Math.min(30, options.maxPages ?? 20));
  const pages: Array<{ dataUrl: string; filename: string; byteLength: number }> = [];
  let stoppedReason = "ADF feeder empty — all pages scanned.";

  // First try native single-call /scan-adf-batch endpoint (v1.1+ bridge)
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 180000);
    try {
      const res = await fetch(`${base}/scan-adf-batch`, {
        method: "POST",
        mode: "cors",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: options.deviceId || "",
          dpi: options.dpi,
          colorMode: options.colorMode,
          maxPages,
        }),
        signal: controller.signal,
      });
      if (res.ok) {
        const data = await res.json();
        const rawPages: string[] = Array.isArray(data?.pages) ? data.pages : [];
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(11, 19);
        rawPages.forEach((b64, idx) => {
          onPageProgress?.(idx + 1);
          const dataUrl = b64.startsWith("data:") ? b64 : `data:image/jpeg;base64,${b64}`;
          pages.push({
            dataUrl,
            filename: `ADF_Batch_${idx + 1}_${options.dpi}DPI_${stamp}.jpg`,
            byteLength: Math.round((b64.length * 3) / 4),
          });
        });
        if (pages.length > 0) {
          return {
            pages,
            stoppedReason: data?.stoppedReason || `Scanned ${pages.length} page(s) from ADF feeder.`,
          };
        }
      }
    } finally {
      window.clearTimeout(timeout);
    }
  } catch {
    // Fallback to sequential ADF pulls on older bridge instances
  }

  for (let i = 1; i <= maxPages; i++) {
    onPageProgress?.(i);
    try {
      const scanned = await scanFromHardwareBridge(base, {
        deviceId: options.deviceId,
        dpi: options.dpi,
        colorMode: options.colorMode,
        source: "adf",
        showDialog: false,
      });
      pages.push({
        ...scanned,
        filename: `ADF_Page_${i}_${options.dpi}DPI.jpg`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (pages.length > 0) {
        stoppedReason = `Completed ${pages.length} page(s) (${msg || "Feeder empty"}).`;
        break;
      }
      throw err;
    }
  }

  return { pages, stoppedReason };
}

export async function scanFromWifiEsclBridge(
  bridgeUrl: string,
  options: WifiEsclScanOptions
): Promise<{ dataUrl: string; filename: string; byteLength: number }> {
  const cleanIp = options.printerIp.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (!isValidPrivateLanPrinterHost(cleanIp)) {
    throw new Error(
      "Please enter a valid private LAN Wi-Fi printer IP (192.168.x.x, 10.x.x.x, 172.16–31.x.x) or .local hostname."
    );
  }

  const base = normalizeBridgeUrl(bridgeUrl);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 95000);

  try {
    const res = await fetch(`${base}/escl-scan`, {
      method: "POST",
      mode: "cors",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        printerIp: cleanIp,
        dpi: options.dpi,
        colorMode: options.colorMode,
        source: options.source,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      let errMsg = `Wi-Fi eSCL scanner error (HTTP ${res.status})`;
      try {
        const text = await res.text();
        const parsed = JSON.parse(text);
        if (parsed?.error) errMsg = parsed.error;
      } catch {
        // ignore
      }
      throw new Error(errMsg);
    }

    const blob = await res.blob();
    if (!blob || blob.size < 256) {
      throw new Error("Wi-Fi scanner returned an empty scan.");
    }

    const dataUrl = await blobToDataUrl(blob);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(11, 19);
    return {
      dataUrl,
      filename: `WiFi_Scan_${options.dpi}DPI_${stamp}.jpg`,
      byteLength: blob.size,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("Wi-Fi scanner timed out. Ensure printer is awake and on the same Wi-Fi network.");
    }
    throw err instanceof Error ? err : new Error("Wi-Fi eSCL scan failed.");
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Generates a self-contained, zero-dependency Windows .bat helper that runs a local
 * TcpListener HTTP bridge on http://127.0.0.1:18622 using native Windows WIA (COM)
 * + Wi-Fi eSCL AirScan forwarding. Works on Windows 10/11 without Administrator rights.
 */
export function generateWindowsScannerBridgeBat(): string {
  // Lines 1..8 are the .bat launcher; line 9 onwards is extracted to %TEMP%\photopdf_scanner_bridge.ps1
  const lines = [
    "@echo off",
    "title Photo & PDF Studio - Printer Scanner Bridge (Port 18622)",
    "echo ==============================================================",
    "echo  Photo ^& PDF Studio - Local Printer Scanner Bridge (WIA/eSCL)",
    "echo  Listening on http://127.0.0.1:18622  (Keep this window open)",
    "echo ==============================================================",
    "more +9 \"%~f0\" > \"%TEMP%\\photopdf_scanner_bridge.ps1\"",
    "powershell -NoProfile -ExecutionPolicy Bypass -File \"%TEMP%\\photopdf_scanner_bridge.ps1\"",
    "exit /b",
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Drawing",
    "",
    "$port = 18622",
    "$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)",
    "$listener.Start()",
    "Write-Host \"[READY] Scanner Bridge active at http://127.0.0.1:$port\" -ForegroundColor Green",
    "Write-Host \"Supports USB & Wi-Fi Scanners (HP, Epson, Canon, Brother, Kyocera) via Windows WIA + eSCL.\" -ForegroundColor Cyan",
    "Write-Host \"Press Ctrl+C or close this window when finished scanning.\" -ForegroundColor DarkGray",
    "",
    "function Get-WiaScanners {",
    "  $list = @()",
    "  try {",
    "    $dm = New-Object -ComObject WIA.DeviceManager",
    "    foreach ($d in $dm.DeviceInfos) {",
    "      if ($d.Type -eq 1) {",
    "        $name = 'Unknown Scanner'",
    "        $mfg = 'Printer Scanner'",
    "        $desc = ''",
    "        try { $name = [string]$d.Properties.Item('Name').Value } catch {}",
    "        try { $mfg = [string]$d.Properties.Item('Manufacturer').Value } catch {}",
    "        try { $desc = [string]$d.Properties.Item('Description').Value } catch {}",
    "        $list += [PSCustomObject]@{ id = [string]$d.DeviceID; name = $name; manufacturer = $mfg; description = $desc }",
    "      }",
    "    }",
    "  } catch {",
    "    Write-Host \"[WARN] WIA enumeration note: $($_.Exception.Message)\" -ForegroundColor Yellow",
    "  }",
    "  return $list",
    "}",
    "",
    "function Convert-ToJpegBytes([byte[]]$rawBytes) {",
    "  $msIn = [System.IO.MemoryStream]::new($rawBytes)",
    "  $img = [System.Drawing.Image]::FromStream($msIn)",
    "  $msOut = [System.IO.MemoryStream]::new()",
    "  try {",
    "    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1",
    "    $encParams = [System.Drawing.Imaging.EncoderParameters]::new(1)",
    "    $encParams.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality, [long]93)",
    "    $img.Save($msOut, $codec, $encParams)",
    "    return $msOut.ToArray()",
    "  } finally {",
    "    $img.Dispose()",
    "    $msIn.Dispose()",
    "    $msOut.Dispose()",
    "  }",
    "}",
    "",
    "function Invoke-WiaScan($cfg) {",
    "  $dpi = if ($cfg.dpi) { [int]$cfg.dpi } else { 200 }",
    "  $intent = 1",
    "  if ($cfg.colorMode -eq 'grayscale') { $intent = 2 }",
    "  elseif ($cfg.colorMode -eq 'bw') { $intent = 4 }",
    "  $jpegGuid = '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}'",
    "  $pngGuid  = '{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}'",
    "",
    "  if ($cfg.showDialog -eq $true) {",
    "    $dlg = New-Object -ComObject WIA.CommonDialog",
    "    $wiaImg = $dlg.ShowAcquireImage(1, $intent, 65536, $jpegGuid, $false, $true, $false)",
    "    if ($null -eq $wiaImg) { throw 'Scan cancelled by user.' }",
    "    return Convert-ToJpegBytes ([byte[]]$wiaImg.FileData.BinaryData)",
    "  }",
    "",
    "  $dm = New-Object -ComObject WIA.DeviceManager",
    "  $targetInfo = $null",
    "  foreach ($d in $dm.DeviceInfos) {",
    "    if ($d.Type -eq 1) {",
    "      if ([string]::IsNullOrEmpty($cfg.deviceId) -or $d.DeviceID -eq $cfg.deviceId) {",
    "        $targetInfo = $d",
    "        break",
    "      }",
    "    }",
    "  }",
    "  if ($null -eq $targetInfo) { throw 'No WIA scanner detected. Check USB/Wi-Fi cable and scanner power.' }",
    "",
    "  $device = $targetInfo.Connect()",
    "  try {",
    "    $docHandling = if ($cfg.source -eq 'adf') { 1 } else { 2 }",
    "    $device.Properties.Item('3088').Value = $docHandling",
    "  } catch {}",
    "",
    "  $item = $device.Items.Item(1)",
    "  try { $item.Properties.Item('6146').Value = $intent } catch {}",
    "  try { $item.Properties.Item('6147').Value = $dpi } catch {}",
    "  try { $item.Properties.Item('6148').Value = $dpi } catch {}",
    "",
    "  $wiaImg = $null",
    "  try { $wiaImg = $item.Transfer($jpegGuid) }",
    "  catch {",
    "    try { $wiaImg = $item.Transfer($pngGuid) }",
    "    catch { $wiaImg = $item.Transfer() }",
    "  }",
    "  if ($null -eq $wiaImg) { throw 'Scanner did not return image data.' }",
    "  return Convert-ToJpegBytes ([byte[]]$wiaImg.FileData.BinaryData)",
    "}",
    "",
    "function Invoke-EsclScan($cfg) {",
    "  $ip = ([string]$cfg.printerIp).Trim()",
    "  $isLanIp = $ip -match '^(10\\.(\\d{1,3}\\.){2}\\d{1,3}|192\\.168\\.\\d{1,3}\\.\\d{1,3}|172\\.(1[6-9]|2\\d|3[0-1])\\.\\d{1,3}\\.\\d{1,3})(:\\d{1,5})?$'",
    "  $isLocalHost = $ip -match '^[a-zA-Z0-9-]+(\\.[a-zA-Z0-9-]+)*\\.local(:\\d{1,5})?$'",
    "  if (-not $ip -or (-not $isLanIp -and -not $isLocalHost)) { throw 'Valid private LAN Printer IP (192.168.x.x / 10.x.x.x / 172.16-31.x.x) or .local hostname is required.' }",
    "  $dpi = if ($cfg.dpi) { [int]$cfg.dpi } else { 200 }",
    "  $mode = 'RGB24'",
    "  if ($cfg.colorMode -eq 'grayscale') { $mode = 'Grayscale8' }",
    "  elseif ($cfg.colorMode -eq 'bw') { $mode = 'BlackAndWhite1' }",
    "  $src = if ($cfg.source -eq 'adf') { 'Feeder' } else { 'Platen' }",
    "",
    "  $xml = \"<?xml version='1.0' encoding='UTF-8'?>\" +",
    "    \"<scan:ScanSettings xmlns:scan='http://schemas.hp.com/imaging/escl/2011/05/03' xmlns:pwg='http://www.pwg.org/schemas/2010/12/sm'>\" +",
    "    \"<pwg:Version>2.0</pwg:Version><pwg:ScanRegions><pwg:ScanRegion>\" +",
    "    \"<pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>\" +",
    "    \"<pwg:XOffset>0</pwg:XOffset><pwg:YOffset>0</pwg:YOffset><pwg:Width>2480</pwg:Width><pwg:Height>3508</pwg:Height>\" +",
    "    \"</pwg:ScanRegion></pwg:ScanRegions><pwg:InputSource>$src</pwg:InputSource>\" +",
    "    \"<scan:ColorMode>$mode</scan:ColorMode><scan:XResolution>$dpi</scan:XResolution><scan:YResolution>$dpi</scan:YResolution>\" +",
    "    \"<pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat></scan:ScanSettings>\"",
    "",
    "  $baseUrls = if ($ip -match ':\\d+$') { @(\"http://$ip/eSCL/ScanJobs\") } else { @(\"http://$ip/eSCL/ScanJobs\", \"http://${ip}:8080/eSCL/ScanJobs\") }",
    "  $jobLoc = $null",
    "  $targetUri = $null",
    "  foreach ($url in $baseUrls) {",
    "    try {",
    "      $req = [System.Net.HttpWebRequest]::Create($url)",
    "      $req.Method = 'POST'",
    "      $req.ContentType = 'text/xml'",
    "      $req.Timeout = 15000",
    "      $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($xml)",
    "      $req.ContentLength = $bodyBytes.Length",
    "      $rs = $req.GetRequestStream(); $rs.Write($bodyBytes, 0, $bodyBytes.Length); $rs.Close()",
    "      $resp = $req.GetResponse()",
    "      $loc = $resp.Headers['Location']",
    "      $resp.Close()",
    "      if ($loc) {",
    "        $baseUri = [System.Uri]$url",
    "        if ($loc.StartsWith('/')) {",
    "          $jobLoc = \"$($baseUri.Scheme)://$($baseUri.Authority)$loc\"",
    "          $targetUri = $baseUri",
    "          break",
    "        }",
    "        $locUri = $null",
    "        if ([System.Uri]::TryCreate($loc, [System.UriKind]::Absolute, [ref]$locUri) -and $locUri.Scheme -eq 'http' -and $locUri.Authority -eq $baseUri.Authority -and [string]::IsNullOrEmpty($locUri.UserInfo)) {",
    "          $jobLoc = $locUri.GetLeftPart([System.UriPartial]::Path)",
    "          $targetUri = $baseUri",
    "          break",
    "        }",
    "      }",
    "    } catch {}",
    "  }",
    "  if (-not $jobLoc -or -not $targetUri) { throw \"Could not start eSCL scan on $ip. Verify printer IP and AirScan/eSCL support.\" }",
    "",
    "  $docUrl = $jobLoc.TrimEnd('/') + '/NextDocument'",
    "  $docReq = [System.Net.HttpWebRequest]::Create($docUrl)",
    "  $docReq.Method = 'GET'",
    "  $docReq.AllowAutoRedirect = $false",
    "  $docReq.Timeout = 30000",
    "  $docReq.ReadWriteTimeout = 30000",
    "  $docResp = $docReq.GetResponse()",
    "  try {",
    "    $ds = $docResp.GetResponseStream()",
    "    $dms = [System.IO.MemoryStream]::new()",
    "    $dbuf = New-Object byte[] 16384",
    "    while (($dread = $ds.Read($dbuf, 0, $dbuf.Length)) -gt 0) {",
    "      $dms.Write($dbuf, 0, $dread)",
    "      if ($dms.Length -gt 31457280) { throw 'Scanned image exceeded 30 MB limit.' }",
    "    }",
    "    $imgBytes = $dms.ToArray()",
    "  } finally { $docResp.Close() }",
    "  return Convert-ToJpegBytes $imgBytes",
    "}",
    "",
    "function Test-AllowedOrigin([string]$orig) {",
    "  if ([string]::IsNullOrEmpty($orig)) { return $true }",
    "  if ($orig -match '^https?://(localhost|127\\.0\\.0\\.1)(:\\d+)?$') { return $true }",
    "  if ($orig -eq 'https://sunilxerox.onrender.com') { return $true }",
    "  return $false",
    "}",
    "",
    "function Send-HttpResponse($stream, [int]$code, [string]$reason, [string]$contentType, [byte[]]$body, [string]$allowOrigin = 'http://localhost:3000') {",
    "  $hdr = \"HTTP/1.1 $code $reason`r`n\" +",
    "    \"Access-Control-Allow-Origin: $allowOrigin`r`n\" +",
    "    \"Vary: Origin`r`n\" +",
    "    \"Access-Control-Allow-Methods: GET, POST, OPTIONS`r`n\" +",
    "    \"Access-Control-Allow-Headers: Content-Type`r`n\" +",
    "    \"Access-Control-Allow-Private-Network: true`r`n\" +",
    "    \"Cache-Control: no-store`r`n\" +",
    "    \"Content-Type: $contentType`r`n\" +",
    "    \"Content-Length: $($body.Length)`r`n\" +",
    "    \"Connection: close`r`n`r`n\"",
    "  $hdrBytes = [System.Text.Encoding]::ASCII.GetBytes($hdr)",
    "  $stream.Write($hdrBytes, 0, $hdrBytes.Length)",
    "  if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }",
    "  $stream.Flush()",
    "}",
    "",
    "while ($true) {",
    "  $client = $listener.AcceptTcpClient()",
    "  try {",
    "    $stream = $client.GetStream()",
    "    $stream.ReadTimeout = 5000",
    "    $ms = [System.IO.MemoryStream]::new()",
    "    $buf = New-Object byte[] 4096",
    "    $headerEnd = -1",
    "    while ($headerEnd -lt 0) {",
    "      $read = $stream.Read($buf, 0, $buf.Length)",
    "      if ($read -le 0) { break }",
    "      $ms.Write($buf, 0, $read)",
    "      $txt = [System.Text.Encoding]::ASCII.GetString($ms.ToArray())",
    "      $headerEnd = $txt.IndexOf(\"`r`n`r`n\")",
    "      if ($ms.Length -gt 65536) { break }",
    "    }",
    "    $allBytes = $ms.ToArray()",
    "    if ($allBytes.Length -eq 0 -or $headerEnd -lt 0) { $client.Close(); continue }",
    "    $headerText = [System.Text.Encoding]::ASCII.GetString($allBytes, 0, $headerEnd)",
    "    $headerLines = $headerText -split \"`r`n\"",
    "    $reqParts = $headerLines[0] -split ' '",
    "    $method = $reqParts[0].ToUpper()",
    "    $path = ($reqParts[1] -split '\\?')[0].ToLower()",
    "    $contentLen = 0",
    "    $reqOrigin = ''",
    "    $corsOrigin = 'http://localhost:3000'",
    "    foreach ($hl in $headerLines) {",
    "      if ($hl -match '^Content-Length:\\s*(\\d+)') {",
    "        $parsedLen = 0L",
    "        if (-not [long]::TryParse($matches[1], [ref]$parsedLen) -or $parsedLen -lt 0 -or $parsedLen -gt 65536) {",
    "          $denyLen = '{\"error\":\"Request body too large\"}'",
    "          Send-HttpResponse $stream 413 'Payload Too Large' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($denyLen)) 'null'",
    "          $client.Close(); $contentLen = -1; break",
    "        }",
    "        $contentLen = [int]$parsedLen",
    "      }",
    "      if ($hl -match '^Origin:\\s*(.+)$') { $reqOrigin = $matches[1].Trim() }",
    "    }",
    "    if ($contentLen -lt 0) { continue }",
    "    if (-not (Test-AllowedOrigin $reqOrigin)) {",
    "      $deny = '{\"error\":\"Origin not allowed by local Scanner Bridge\"}'",
    "      Send-HttpResponse $stream 403 'Forbidden' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($deny)) 'null'",
    "      $client.Close(); continue",
    "    }",
    "    $corsOrigin = if ($reqOrigin) { $reqOrigin } else { 'http://localhost:3000' }",
    "    $bodyStart = $headerEnd + 4",
    "    $bodyText = ''",
    "    if ($contentLen -gt 0) {",
    "      while (($ms.Length - $bodyStart) -lt $contentLen) {",
    "        $read = $stream.Read($buf, 0, $buf.Length)",
    "        if ($read -le 0) { break }",
    "        $ms.Write($buf, 0, $read)",
    "      }",
    "      $finalBytes = $ms.ToArray()",
    "      $actualLen = [Math]::Min($contentLen, $finalBytes.Length - $bodyStart)",
    "      if ($actualLen -gt 0) { $bodyText = [System.Text.Encoding]::UTF8.GetString($finalBytes, $bodyStart, $actualLen) }",
    "    }",
    "",
    "    if ($method -eq 'OPTIONS') {",
    "      Send-HttpResponse $stream 204 'No Content' 'text/plain' ([byte[]]@()) $corsOrigin",
    "    } elseif ($method -eq 'GET' -and ($path -eq '/status' -or $path -eq '/scanners')) {",
    "      $scanners = @(Get-WiaScanners)",
    "      $payload = @{ ok = $true; engine = 'Windows WIA + eSCL + ADF Batch'; version = '1.2'; scanners = $scanners } | ConvertTo-Json -Depth 4 -Compress",
    "      Send-HttpResponse $stream 200 'OK' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($payload)) $corsOrigin",
    "    } elseif ($method -eq 'POST' -and $path -eq '/scan') {",
    "      $cfg = if ($bodyText) { $bodyText | ConvertFrom-Json } else { @{} }",
    "      Write-Host \"[SCAN] Starting WIA scan ($($cfg.dpi) DPI, $($cfg.colorMode))...\" -ForegroundColor Yellow",
    "      $jpg = Invoke-WiaScan $cfg",
    "      Write-Host \"[DONE] Scanned $([Math]::Round($jpg.Length / 1024)) KB\" -ForegroundColor Green",
    "      Send-HttpResponse $stream 200 'OK' 'image/jpeg' $jpg $corsOrigin",
    "    } elseif ($method -eq 'POST' -and $path -eq '/scan-adf-batch') {",
    "      $cfg = if ($bodyText) { $bodyText | ConvertFrom-Json } else { @{} }",
    "      $maxPages = if ($cfg.maxPages) { [Math]::Min(30, [Math]::Max(1, [int]$cfg.maxPages)) } else { 20 }",
    "      Write-Host \"[ADF BATCH] Scanning up to $maxPages pages from ADF feeder...\" -ForegroundColor Yellow",
    "      $batchPages = @()",
    "      $stopMsg = 'ADF feeder empty'",
    "      for ($p = 1; $p -le $maxPages; $p++) {",
    "        try {",
    "          $pageCfg = [PSCustomObject]@{ deviceId = $cfg.deviceId; dpi = $cfg.dpi; colorMode = $cfg.colorMode; source = 'adf'; showDialog = $false }",
    "          $jpg = Invoke-WiaScan $pageCfg",
    "          $batchPages += [Convert]::ToBase64String($jpg)",
    "          Write-Host \"[ADF BATCH] Page $p captured ($([Math]::Round($jpg.Length / 1024)) KB)\" -ForegroundColor Green",
    "        } catch {",
    "          $stopMsg = $_.Exception.Message",
    "          if ($batchPages.Count -eq 0) { throw }",
    "          break",
    "        }",
    "      }",
    "      $respObj = @{ ok = $true; count = $batchPages.Count; stoppedReason = $stopMsg; pages = $batchPages } | ConvertTo-Json -Depth 4 -Compress",
    "      Send-HttpResponse $stream 200 'OK' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($respObj)) $corsOrigin",
    "    } elseif ($method -eq 'POST' -and $path -eq '/escl-scan') {",
    "      $cfg = if ($bodyText) { $bodyText | ConvertFrom-Json } else { @{} }",
    "      Write-Host \"[Wi-Fi SCAN] Starting eSCL scan from $($cfg.printerIp)...\" -ForegroundColor Yellow",
    "      $jpg = Invoke-EsclScan $cfg",
    "      Write-Host \"[DONE] Wi-Fi scan $([Math]::Round($jpg.Length / 1024)) KB\" -ForegroundColor Green",
    "      Send-HttpResponse $stream 200 'OK' 'image/jpeg' $jpg $corsOrigin",
    "    } else {",
    "      $errJson = '{\"error\":\"Unknown endpoint\"}'",
    "      Send-HttpResponse $stream 404 'Not Found' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($errJson)) $corsOrigin",
    "    }",
    "  } catch {",
    "    $msg = $_.Exception.Message",
    "    Write-Host \"[ERROR] $msg\" -ForegroundColor Red",
    "    try {",
    "      $errJson = (@{ error = $msg } | ConvertTo-Json -Compress)",
    "      Send-HttpResponse $client.GetStream() 500 'Internal Server Error' 'application/json' ([System.Text.Encoding]::UTF8.GetBytes($errJson)) $corsOrigin",
    "    } catch {}",
    "  } finally {",
    "    $client.Close()",
    "  }",
    "}",
  ];
  return lines.join("\r\n") + "\r\n";
}

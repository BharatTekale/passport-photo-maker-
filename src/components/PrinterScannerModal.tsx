/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef } from "react";
import { Modal } from "./ui/Modal";
import {
  X,
  Printer,
  ScanLine,
  RefreshCw,
  Download,
  Wifi,
  FolderSync,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Usb,
  Upload,
  StopCircle,
} from "lucide-react";
import {
  DEFAULT_BRIDGE_URL,
  HardwareScannerDevice,
  checkScannerBridgeStatus,
  scanFromHardwareBridge,
  scanAdfBatchFromBridge,
  scanFromWifiEsclBridge,
  generateWindowsScannerBridgeBat,
} from "../utils/printerScannerBridge";
import { downloadBlob, formatBytes } from "../utils/pdfToolkitEngine";

export interface PrinterScanResult {
  dataUrl: string;
  filename: string;
  isFlatbedDirect: boolean;
}

interface PrinterScannerModalProps {
  targetLabel: string;
  allowMultiPage?: boolean;
  isWatchingFolder?: boolean;
  watchedFolderName?: string | null;
  onStartWatchFolder?: () => Promise<{ ok: boolean; message: string }>;
  onStopWatchFolder?: () => void;
  onUploadFallbackFiles?: (files: FileList | null) => void;
  onScanComplete: (result: PrinterScanResult) => Promise<void> | void;
  onClose: () => void;
}

export const PrinterScannerModal: React.FC<PrinterScannerModalProps> = ({
  targetLabel,
  allowMultiPage = true,
  isWatchingFolder = false,
  watchedFolderName = null,
  onStartWatchFolder,
  onStopWatchFolder,
  onUploadFallbackFiles,
  onScanComplete,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<"wia" | "watch" | "wifi">("wia");
  const [bridgeUrl, setBridgeUrl] = useState<string>(DEFAULT_BRIDGE_URL);
  const [isChecking, setIsChecking] = useState<boolean>(true);
  const [bridgeConnected, setBridgeConnected] = useState<boolean>(false);
  const [bridgeEngine, setBridgeEngine] = useState<string>("Windows WIA + eSCL");
  const [scanners, setScanners] = useState<HardwareScannerDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");

  // Hardware scan controls
  const [dpi, setDpi] = useState<150 | 200 | 300 | 600>(200);
  const [colorMode, setColorMode] = useState<"color" | "grayscale" | "bw">("color");
  const [source, setSource] = useState<"flatbed" | "adf">("flatbed");
  const [showNativeDialog, setShowNativeDialog] = useState<boolean>(false);
  const [keepOpenAfterScan, setKeepOpenAfterScan] = useState<boolean>(allowMultiPage);

  // Wi-Fi eSCL controls
  const [wifiPrinterIp, setWifiPrinterIp] = useState<string>(() => {
    try {
      return window.localStorage.getItem("photopdf_wifi_scanner_ip") || "";
    } catch {
      return "";
    }
  });

  // Runtime state
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scannedCount, setScannedCount] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const probeBridge = useCallback(
    async (urlToCheck?: string) => {
      setIsChecking(true);
      setErrorMsg(null);
      const status = await checkScannerBridgeStatus(urlToCheck ?? bridgeUrl);
      setBridgeConnected(status.connected);
      if (status.engine) setBridgeEngine(status.engine);
      setScanners(status.scanners);
      if (status.scanners.length > 0) {
        setSelectedDeviceId((prev) =>
          status.scanners.some((s) => s.id === prev) ? prev : status.scanners[0].id
        );
      }
      if (!status.connected && status.error) {
        setInfoMsg(null);
      }
      setIsChecking(false);
    },
    [bridgeUrl]
  );

  const didInitialProbeRef = useRef(false);
  useEffect(() => {
    if (didInitialProbeRef.current) return;
    didInitialProbeRef.current = true;
    void probeBridge(DEFAULT_BRIDGE_URL);
  }, [probeBridge]);

  const handleDownloadBridgeScript = () => {
    const batContent = generateWindowsScannerBridgeBat();
    const blob = new Blob([batContent], { type: "application/bat;charset=utf-8" });
    downloadBlob(blob, "PhotoPDF-Scanner-Bridge.bat");
    setInfoMsg(
      "Downloaded PhotoPDF-Scanner-Bridge.bat — double-click it to start local USB/Wi-Fi scanner support, then click Detect Scanners."
    );
  };

  const handleRunWiaScan = async () => {
    setIsScanning(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const result = await scanFromHardwareBridge(bridgeUrl, {
        deviceId: selectedDeviceId || undefined,
        dpi,
        colorMode,
        source,
        showDialog: showNativeDialog,
      });
      await onScanComplete({
        dataUrl: result.dataUrl,
        filename: result.filename,
        isFlatbedDirect: true,
      });
      const nextCount = scannedCount + 1;
      setScannedCount(nextCount);
      setInfoMsg(
        `Scanned page #${nextCount} (${formatBytes(result.byteLength)} · ${dpi} DPI) added to ${targetLabel}.`
      );
      if (!keepOpenAfterScan) {
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not complete scan from printer.");
    } finally {
      setIsScanning(false);
    }
  };

  const handleRunAdfBatchScan = async () => {
    setIsScanning(true);
    setErrorMsg(null);
    setInfoMsg("Starting continuous ADF multi-page scan — keep pages loaded in feeder...");
    try {
      const batch = await scanAdfBatchFromBridge(
        bridgeUrl,
        {
          deviceId: selectedDeviceId || undefined,
          dpi,
          colorMode,
          maxPages: 20,
        },
        (pageNum) => {
          setInfoMsg(`Scanning ADF page #${pageNum} (${dpi} DPI)...`);
        }
      );
      for (const pg of batch.pages) {
        await onScanComplete({
          dataUrl: pg.dataUrl,
          filename: pg.filename,
          isFlatbedDirect: true,
        });
      }
      const nextCount = scannedCount + batch.pages.length;
      setScannedCount(nextCount);
      setInfoMsg(
        `ADF Batch complete: added ${batch.pages.length} page(s) to ${targetLabel}. (${batch.stoppedReason})`
      );
      if (!keepOpenAfterScan && batch.pages.length > 0) {
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "ADF batch scan failed.");
    } finally {
      setIsScanning(false);
    }
  };

  const handleRunWifiEsclScan = async () => {
    const cleanIp = wifiPrinterIp.trim();
    if (!cleanIp) {
      setErrorMsg("Enter your Wi-Fi printer IP address first (e.g., 192.168.1.45).");
      return;
    }
    try {
      window.localStorage.setItem("photopdf_wifi_scanner_ip", cleanIp);
    } catch {
      // ignore storage errors
    }

    setIsScanning(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const safeDpi: 150 | 200 | 300 = dpi === 600 ? 300 : dpi;
      const result = await scanFromWifiEsclBridge(bridgeUrl, {
        printerIp: cleanIp,
        dpi: safeDpi,
        colorMode,
        source,
      });
      await onScanComplete({
        dataUrl: result.dataUrl,
        filename: result.filename,
        isFlatbedDirect: true,
      });
      const nextCount = scannedCount + 1;
      setScannedCount(nextCount);
      setInfoMsg(`Wi-Fi scanned page #${nextCount} (${formatBytes(result.byteLength)}) added to ${targetLabel}.`);
      if (!keepOpenAfterScan) {
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Wi-Fi AirScan failed.");
    } finally {
      setIsScanning(false);
    }
  };

  const handleToggleWatchFolder = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (isWatchingFolder) {
      onStopWatchFolder?.();
      setInfoMsg("Stopped watching printer scan folder.");
      return;
    }
    if (!onStartWatchFolder) return;
    const res = await onStartWatchFolder();
    if (res.ok) {
      setInfoMsg(res.message);
    } else {
      setErrorMsg(res.message);
    }
  };

  const scannerTabs = ["wia", "watch", "wifi"] as const;
  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const currentIndex = scannerTabs.indexOf(activeTab);
    let nextIndex = currentIndex;
    if (e.key === "ArrowRight") nextIndex = (currentIndex + 1) % scannerTabs.length;
    if (e.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + scannerTabs.length) % scannerTabs.length;
    }
    if (e.key === "Home") nextIndex = 0;
    if (e.key === "End") nextIndex = scannerTabs.length - 1;
    const next = scannerTabs[nextIndex];
    setActiveTab(next);
    setErrorMsg(null);
    document.getElementById(`scanner-tab-${next}`)?.focus();
  };

  return (
    <Modal
      open
      onClose={onClose}
      labelledBy="printer-scanner-modal-title"
      initialFocus="panel"
      overlayClassName="items-center justify-center bg-slate-950/75 p-3 backdrop-blur-xs sm:p-4"
      panelClassName="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
    >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-amber-700 text-white shrink-0" aria-hidden="true">
              <Printer className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="printer-scanner-modal-title" className="text-sm font-bold text-slate-900 dark:text-zinc-100 truncate">
                Scan from Physical Printer / Scanner
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                Target: <strong className="text-slate-700 dark:text-zinc-200">{targetLabel}</strong> · HP · Epson · Canon · Brother · Kyocera
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close printer scanner modal"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div
          role="tablist"
          aria-label="Scanner connection mode"
          className="px-4 pt-3 pb-2 border-b border-slate-100 dark:border-zinc-800 flex items-center gap-1.5 bg-slate-50/70 dark:bg-zinc-950/50"
        >
          <button
            type="button"
            role="tab"
            id="scanner-tab-wia"
            aria-selected={activeTab === "wia"}
            aria-controls="scanner-tabpanel-wia"
            tabIndex={activeTab === "wia" ? 0 : -1}
            onClick={() => {
              setActiveTab("wia");
              setErrorMsg(null);
            }}
            onKeyDown={handleTabKeyDown}
            className={`flex-1 min-h-[44px] py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
              activeTab === "wia"
                ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs border border-slate-200 dark:border-zinc-700"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
            }`}
          >
            <Usb className="w-3.5 h-3.5" aria-hidden="true" />
            <span>USB / WIA Scanner</span>
          </button>
          <button
            type="button"
            role="tab"
            id="scanner-tab-watch"
            aria-selected={activeTab === "watch"}
            aria-controls="scanner-tabpanel-watch"
            tabIndex={activeTab === "watch" ? 0 : -1}
            onClick={() => {
              setActiveTab("watch");
              setErrorMsg(null);
            }}
            onKeyDown={handleTabKeyDown}
            className={`flex-1 min-h-[44px] py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
              activeTab === "watch"
                ? "bg-white dark:bg-zinc-800 text-emerald-600 dark:text-emerald-400 shadow-xs border border-slate-200 dark:border-zinc-700"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
            }`}
          >
            <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Auto-Watch Folder</span>
          </button>
          <button
            type="button"
            role="tab"
            id="scanner-tab-wifi"
            aria-selected={activeTab === "wifi"}
            aria-controls="scanner-tabpanel-wifi"
            tabIndex={activeTab === "wifi" ? 0 : -1}
            onClick={() => {
              setActiveTab("wifi");
              setErrorMsg(null);
            }}
            onKeyDown={handleTabKeyDown}
            className={`flex-1 min-h-[44px] py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
              activeTab === "wifi"
                ? "bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 shadow-xs border border-slate-200 dark:border-zinc-700"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
            }`}
          >
            <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Wi-Fi IP (AirScan)</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5 overflow-y-auto flex-1">
          {errorMsg && (
            <div
              role="alert"
              className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div
              role="status"
              aria-live="polite"
              className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* TAB 1: DIRECT USB / WI-FI WINDOWS WIA BRIDGE */}
          {activeTab === "wia" && (
            <div
              role="tabpanel"
              id="scanner-tabpanel-wia"
              aria-labelledby="scanner-tab-wia"
              className="space-y-3.5"
            >
              {/* Bridge Connection Bar */}
              <div
                className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                  bridgeConnected
                    ? "bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900/60"
                    : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      isChecking
                        ? "bg-amber-500 animate-pulse"
                        : bridgeConnected
                        ? "bg-emerald-500"
                        : "bg-slate-400"
                    }`}
                  />
                  <div className="text-xs min-w-0">
                    <div className="font-bold text-slate-900 dark:text-zinc-100">
                      {isChecking
                        ? "Detecting local printer scanners..."
                        : bridgeConnected
                        ? `Scanner Bridge Connected (${bridgeEngine})`
                        : "Local Scanner Bridge Offline"}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono truncate">
                      {bridgeConnected
                        ? `${scanners.length} hardware scanner(s) detected on ${bridgeUrl}`
                        : `Waiting for ${bridgeUrl}`}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isChecking || isScanning}
                  onClick={() => probeBridge()}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? "animate-spin" : ""}`} />
                  <span>Detect Scanners</span>
                </button>
              </div>

              {bridgeConnected ? (
                <div className="space-y-3">
                  {/* Scanner Device Selector */}
                  <div className="space-y-1">
                    <label
                      htmlFor="printer-scanner-device-select"
                      className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 block"
                    >
                      Connected Printer Scanner
                    </label>
                    {scanners.length > 0 ? (
                      <select
                        id="printer-scanner-device-select"
                        value={selectedDeviceId}
                        onChange={(e) => setSelectedDeviceId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold text-slate-900 dark:text-zinc-100"
                      >
                        {scanners.map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name} ({sc.manufacturer})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300">
                        Bridge is running, but Windows WIA reported 0 scanners. Check USB cable / Wi-Fi power or enable <strong>Native Windows Scan Dialog</strong> below.
                      </div>
                    )}
                  </div>

                  {/* Resolution, Color, Source */}
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 block mb-1">
                        Resolution
                      </label>
                      <select
                        value={dpi}
                        onChange={(e) => setDpi(Number(e.target.value) as 150 | 200 | 300 | 600)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold"
                      >
                        <option value={150}>150 DPI (Fast)</option>
                        <option value={200}>200 DPI (Standard)</option>
                        <option value={300}>300 DPI (HD Crisp)</option>
                        <option value={600}>600 DPI (Ultra)</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 block mb-1">
                        Color Mode
                      </label>
                      <select
                        value={colorMode}
                        onChange={(e) => setColorMode(e.target.value as "color" | "grayscale" | "bw")}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold"
                      >
                        <option value="color">Color</option>
                        <option value="grayscale">Grayscale</option>
                        <option value="bw">Black &amp; White</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 block mb-1">
                        Paper Source
                      </label>
                      <select
                        value={source}
                        onChange={(e) => setSource(e.target.value as "flatbed" | "adf")}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold"
                      >
                        <option value="flatbed">Flatbed Glass</option>
                        <option value="adf">ADF Feeder</option>
                      </select>
                    </div>
                  </div>

                  {/* Checkboxes */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-zinc-300">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showNativeDialog}
                        onChange={(e) => setShowNativeDialog(e.target.checked)}
                        className="accent-amber-600"
                      />
                      <span>Use native Windows Scanner popup</span>
                    </label>
                    {allowMultiPage && (
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={keepOpenAfterScan}
                          onChange={(e) => setKeepOpenAfterScan(e.target.checked)}
                          className="accent-amber-600"
                        />
                        <span>Keep open for multi-page scan</span>
                      </label>
                    )}
                  </div>

                  {/* Scan Trigger Button(s) */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={handleRunWiaScan}
                      className="flex-1 py-2.5 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50 shadow-sm"
                    >
                      {isScanning ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Scanning ({dpi} DPI)...</span>
                        </>
                      ) : (
                        <>
                          <ScanLine className="w-4 h-4" />
                          <span>
                            {scannedCount > 0 ? `Scan Next Page (#${scannedCount + 1})` : "Scan Single Page"}
                          </span>
                        </>
                      )}
                    </button>

                    {allowMultiPage && (
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={handleRunAdfBatchScan}
                        title="Continuously pull all stacked pages from the printer ADF feeder (up to 20 pages)"
                        className="py-2.5 px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm whitespace-nowrap"
                      >
                        <Printer className="w-4 h-4" />
                        <span>Scan All ADF Stack</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                /* 3-Step One-Time Windows WIA Setup Card */
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-3">
                  <div className="text-xs font-bold text-slate-900 dark:text-zinc-100">
                    Connect Your Physical Printer Scanner in 10 Seconds (Windows 10 / 11)
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-zinc-400 leading-relaxed">
                    Browsers block direct USB scanner hardware access for security. Run our tiny local Windows WIA Bridge (no installation, no admin rights) to scan straight from <strong>Epson, HP, Canon, Brother, or Kyocera</strong> flatbed &amp; ADF scanners.
                  </p>

                  <ol className="text-[11px] text-slate-700 dark:text-zinc-300 space-y-1.5 list-decimal pl-4">
                    <li>
                      Click <strong>Download Scanner Bridge (.bat)</strong> below.
                    </li>
                    <li>
                      Double-click <code className="px-1 py-0.5 rounded bg-slate-200/80 dark:bg-zinc-800 font-mono text-[11px]">PhotoPDF-Scanner-Bridge.bat</code> (keep the black window open).
                    </li>
                    <li>
                      Click <strong>Detect Scanners</strong> above and scan directly into this workspace!
                    </li>
                  </ol>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleDownloadBridgeScript}
                      className="px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Scanner Bridge (.bat)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => probeBridge()}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-emerald-600" />
                      <span>I Started It — Connect Now</span>
                    </button>
                  </div>

                  {/* Custom Bridge URL */}
                  <div className="pt-2 border-t border-slate-200/80 dark:border-zinc-800 flex items-center gap-2 text-[11px]">
                    <label
                      htmlFor="printer-scanner-bridge-url"
                      className="text-slate-500 dark:text-zinc-400 shrink-0"
                    >
                      Bridge URL:
                    </label>
                    <input
                      id="printer-scanner-bridge-url"
                      type="text"
                      value={bridgeUrl}
                      onChange={(e) => setBridgeUrl(e.target.value)}
                      className="flex-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-[11px]"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: AUTO-WATCH PRINTER SCAN FOLDER (ZERO INSTALL) */}
          {activeTab === "watch" && (
            <div
              role="tabpanel"
              id="scanner-tabpanel-watch"
              aria-labelledby="scanner-tab-watch"
              className="space-y-3"
            >
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-900 dark:text-zinc-100">
                    Live Auto-Import from Printer Scan Folder (Zero Install)
                  </div>
                  {isWatchingFolder && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                      LIVE WATCHING
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-zinc-400 leading-relaxed">
                  Select the folder where your printer software (<strong>Windows Scan, Epson Scan 2, HP Smart, Canon IJ Scan, NAPS2</strong>) saves scanned files (e.g., <code className="font-mono">Pictures\Scans</code>). Every time you press <strong>SCAN</strong> on your printer, the new page automatically loads here!
                </p>

                {isWatchingFolder && watchedFolderName && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
                    <span className="truncate">
                      Watching folder: <strong>{watchedFolderName}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={handleToggleWatchFolder}
                      className="px-2 py-1 rounded-md bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      <span>Stop</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {onStartWatchFolder && !isWatchingFolder && (
                    <button
                      type="button"
                      onClick={handleToggleWatchFolder}
                      className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderSync className="w-4 h-4" />
                      <span>Select Printer Scan Folder</span>
                    </button>
                  )}

                  {onUploadFallbackFiles && (
                    <label className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5 text-amber-600" />
                      <span>Pick Already Scanned Files</span>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        multiple={allowMultiPage}
                        onChange={(e) => {
                          onUploadFallbackFiles(e.target.files);
                          e.target.value = "";
                          onClose();
                        }}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-xl border border-dashed border-slate-200 dark:border-zinc-800 text-[11px] text-slate-500 dark:text-zinc-400">
                <strong className="text-slate-700 dark:text-zinc-200">Quick Shortcut:</strong> You can also copy any scan from Windows Scan / HP Smart and press <kbd className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-zinc-800 font-mono text-[11px]">Ctrl + V</kbd> directly on the Document Scanner screen.
              </div>
            </div>
          )}

          {/* TAB 3: WI-FI PRINTER IP (eSCL / AirScan) */}
          {activeTab === "wifi" && (
            <div
              role="tabpanel"
              id="scanner-tabpanel-wifi"
              aria-labelledby="scanner-tab-wifi"
              className="space-y-3"
            >
              <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200 dark:border-blue-900/60 text-[11px] text-blue-900 dark:text-blue-200 leading-relaxed">
                Scan directly over Wi-Fi from any modern AirScan / eSCL All-in-One printer (<strong>HP LaserJet/DeskJet, Canon Pixma/ImageClass, Epson EcoTank, Brother DCP</strong>) using its local network IP address. Requires the Local Scanner Bridge to be running.
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="printer-scanner-wifi-ip"
                  className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 block"
                >
                  Wi-Fi Printer IP Address
                </label>
                <input
                  id="printer-scanner-wifi-ip"
                  type="text"
                  value={wifiPrinterIp}
                  onChange={(e) => setWifiPrinterIp(e.target.value)}
                  placeholder="e.g. 192.168.1.45"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-xs"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 block mb-1">DPI</label>
                  <select
                    value={dpi === 600 ? 300 : dpi}
                    onChange={(e) => setDpi(Number(e.target.value) as 150 | 200 | 300)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold"
                  >
                    <option value={150}>150 DPI</option>
                    <option value={200}>200 DPI</option>
                    <option value={300}>300 DPI</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 block mb-1">Color</label>
                  <select
                    value={colorMode}
                    onChange={(e) => setColorMode(e.target.value as "color" | "grayscale" | "bw")}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold"
                  >
                    <option value="color">Color</option>
                    <option value="grayscale">Grayscale</option>
                    <option value="bw">B&amp;W</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 block mb-1">Source</label>
                  <select
                    value={source}
                    onChange={(e) => setSource(e.target.value as "flatbed" | "adf")}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold"
                  >
                    <option value="flatbed">Flatbed Glass</option>
                    <option value="adf">ADF Feeder</option>
                  </select>
                </div>
              </div>

              {!bridgeConnected && (
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300">
                  <span>Start the Local Scanner Bridge first to forward Wi-Fi eSCL scans.</span>
                  <button
                    type="button"
                    onClick={handleDownloadBridgeScript}
                    className="px-2.5 py-1 rounded-lg bg-amber-700 text-white font-semibold shrink-0 cursor-pointer"
                  >
                    Download .bat
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={isScanning || !bridgeConnected}
                onClick={handleRunWifiEsclScan}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
              >
                {isScanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Scanning via Wi-Fi Printer...</span>
                  </>
                ) : (
                  <>
                    <Wifi className="w-4 h-4" />
                    <span>Scan from Wi-Fi Printer Now</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-950/60 flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400">
          <span>
            {scannedCount > 0
              ? `${scannedCount} page(s) scanned in this session`
              : "Supports flatbed glass, ADF feeder & multi-page scanning"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-3 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            Done
          </button>
        </div>
    </Modal>
  );
};

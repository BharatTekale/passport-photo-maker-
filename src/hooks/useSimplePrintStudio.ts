/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from "react";
import type { PrintStudioSubmitPayload } from "../components/PrintStudioModal";
import {
  PAPER_TYPE_QUICK_PILLS,
  PRINT_QUALITY_PILLS,
  detectLocalPrintBridge,
  executeNativePrintJob,
  isMobileBrowserDevice,
  loadShopPrintPreset,
  printSheetsViaBrowserFallback,
  saveShopPrintPreset,
  type LocalPrintBridgeDiscovery,
  type PrintColorMode,
  type ShopPrintPreset,
} from "../utils/localPrintBridge";

export interface SimplePrintJobSpec {
  pages: Array<{ dataUrl: string; widthMm: number; heightMm: number }>;
  paperId: string;
  paperShortName: string;
  paperWidthMm: number;
  paperHeightMm: number;
  orientation: "portrait" | "landscape";
  totalPhotosCount: number;
  photoSizeLabel: string;
  title: string;
  initialColorMode?: PrintColorMode;
  onError?: (message: string) => void;
  onAfterPrint?: (pages: Array<{ dataUrl: string; widthMm: number; heightMm: number }>) => void;
}

/**
 * Shared Print Studio controller for secondary print modules (e-Aadhaar PVC,
 * ID Card A4 Sheet, Document Scanner) so every print action opens the same
 * Paper Type / Paper Source / Quality / 100% Scale studio modal on desktop.
 */
export function useSimplePrintStudio() {
  const [printBridge, setPrintBridge] = useState<LocalPrintBridgeDiscovery | null>(null);
  const [savedShopPreset, setSavedShopPreset] = useState<ShopPrintPreset | null>(() =>
    loadShopPrintPreset()
  );
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [jobSpec, setJobSpec] = useState<SimplePrintJobSpec | null>(null);
  const [isSendingNativePrint, setIsSendingNativePrint] = useState(false);
  const [nativePrintError, setNativePrintError] = useState<string | null>(null);
  const [printToast, setPrintToast] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void detectLocalPrintBridge().then((info) => {
      if (active) setPrintBridge(info);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!printToast) return;
    const timer = window.setTimeout(() => setPrintToast(null), 5500);
    return () => window.clearTimeout(timer);
  }, [printToast]);

  const handleRefreshPrinters = useCallback(async () => {
    const next = await detectLocalPrintBridge(true);
    setPrintBridge(next);
  }, []);

  const openPrintStudio = useCallback(
    async (spec: SimplePrintJobSpec) => {
      if (spec.pages.length === 0) return;
      const bridge = printBridge ?? (await detectLocalPrintBridge());
      if (!printBridge) setPrintBridge(bridge);

      if (!isMobileBrowserDevice() || (bridge.available && bridge.printers.length > 0)) {
        setNativePrintError(null);
        setJobSpec(spec);
        setPrintModalOpen(true);
        return;
      }

      spec.onAfterPrint?.(spec.pages);
      await printSheetsViaBrowserFallback({
        pages: spec.pages,
        title: spec.title,
        onError: spec.onError,
      });
    },
    [printBridge]
  );

  const handleConfirmPrint = useCallback(
    async (payload: PrintStudioSubmitPayload) => {
      if (!jobSpec) return;
      const bridge = printBridge ?? (await detectLocalPrintBridge());
      if (!bridge.available) {
        setNativePrintError("Local Windows Print Bridge became unreachable.");
        return;
      }
      setIsSendingNativePrint(true);
      setNativePrintError(null);
      try {
        const result = await executeNativePrintJob(bridge.baseUrl, {
          printerName: payload.printerName,
          paperSize: jobSpec.paperId,
          widthMm: jobSpec.paperWidthMm,
          heightMm: jobSpec.paperHeightMm,
          orientation: jobSpec.orientation,
          paperType: payload.driverMediaType,
          paperSource: payload.paperSource,
          printQuality: payload.printQuality,
          colorMode: payload.colorMode,
          copies: payload.copies,
          scale: 100,
          pages: jobSpec.pages,
        });

        if (payload.rememberDefault) {
          const saved = saveShopPrintPreset({
            printerName: payload.printerName,
            paperTypePreset: payload.paperTypePreset,
            driverMediaType: payload.driverMediaType,
            paperSource: payload.paperSource,
            printQuality: payload.printQuality,
            colorMode: payload.colorMode,
          });
          setSavedShopPreset(saved);
        }

        jobSpec.onAfterPrint?.(jobSpec.pages);
        const qualityShort =
          PRINT_QUALITY_PILLS.find((q) => q.id === payload.printQuality)?.shortLabel || "Best";
        const mediaShort =
          PAPER_TYPE_QUICK_PILLS.find((p) => p.id === payload.paperTypePreset)?.shortLabel ||
          payload.paperTypeDisplay;
        setPrintModalOpen(false);
        setPrintToast(
          `Sent to ${result.printerName} (${jobSpec.paperShortName} • ${mediaShort} • ${qualityShort}${
            result.copies > 1 ? ` • ${result.copies} copies` : ""
          })`
        );
      } catch (err) {
        setNativePrintError(
          err instanceof Error ? err.message : "Failed to send job to Windows printer."
        );
      } finally {
        setIsSendingNativePrint(false);
      }
    },
    [jobSpec, printBridge]
  );

  const handleBrowserPrintFallback = useCallback(async () => {
    if (!jobSpec) return;
    setPrintModalOpen(false);
    jobSpec.onAfterPrint?.(jobSpec.pages);
    await printSheetsViaBrowserFallback({
      pages: jobSpec.pages,
      title: jobSpec.title,
      onError: jobSpec.onError,
    });
  }, [jobSpec]);

  const closePrintModal = useCallback(() => {
    if (!isSendingNativePrint) setPrintModalOpen(false);
  }, [isSendingNativePrint]);

  return {
    printToast,
    setPrintToast,
    openPrintStudio,
    modalProps: {
      isOpen: printModalOpen && Boolean(jobSpec),
      bridgeConnected: Boolean(printBridge?.available && printBridge.printers.length > 0),
      bridgeBaseUrl: printBridge?.baseUrl || "",
      printers: printBridge?.printers || [],
      defaultPrinter: printBridge?.defaultPrinter || null,
      savedPreset: savedShopPreset,
      sheetPages: jobSpec?.pages || [],
      paperShortName: jobSpec?.paperShortName || "A4",
      paperWidthMm: jobSpec?.paperWidthMm || 210,
      paperHeightMm: jobSpec?.paperHeightMm || 297,
      orientation: jobSpec?.orientation || "portrait",
      initialColorMode: jobSpec?.initialColorMode || "color",
      totalPhotosCount: jobSpec?.totalPhotosCount || 1,
      photoSizeLabel: jobSpec?.photoSizeLabel || "Print Sheet",
      isSubmitting: isSendingNativePrint,
      errorMessage: nativePrintError,
      onRefreshPrinters: handleRefreshPrinters,
      onConfirmPrint: handleConfirmPrint,
      onBrowserPrintFallback: () => void handleBrowserPrintFallback(),
      onClose: closePrintModal,
    },
  };
}

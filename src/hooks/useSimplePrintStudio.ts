/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from "react";
import type {
  PrintBrowserFallbackOptions,
  PrintStudioSubmitPayload,
} from "../components/PrintStudioModal";
import {
  PAPER_TYPE_QUICK_PILLS,
  PRINT_QUALITY_PILLS,
  detectLocalPrintBridge,
  executeNativePrintJob,
  loadShopPrintPreset,
  normalizePrintPaperSizeId,
  printSheetsViaBrowserFallback,
  saveShopPrintPreset,
  type LocalPrintBridgeDiscovery,
  type PaperTypePresetKey,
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
  initialPaperTypePreset?: PaperTypePresetKey;
  initialCutMarks?: boolean;
  initialBorderless?: boolean;
  initialMirrorHorizontal?: boolean;
  /** True when the rendered sheet dataUrl already has card cut marks baked into the canvas */
  hasBakedCutMarks?: boolean;
  calibration?: {
    offsetXmm: number;
    offsetYmm: number;
    scalePct: number;
  };
  onError?: (message: string) => void;
  onAfterPrint?: (pages: Array<{ dataUrl: string; widthMm: number; heightMm: number }>) => void;
}

/**
 * Shared Print Studio controller for secondary print modules (e-Aadhaar PVC,
 * ID Card A4 Sheet, Document Scanner) so every print action opens the full
 * Printer Profile / Paper Type / Mirror / Copies / Quality / 100% Scale studio modal
 * on both desktop and mobile browsers.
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

      setNativePrintError(null);
      setJobSpec(spec);
      setPrintModalOpen(true);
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
        const pagesToSend =
          payload.selectedPageIndices && payload.selectedPageIndices.length > 0
            ? payload.selectedPageIndices
                .map((idx) => jobSpec.pages[idx] || jobSpec.pages[0])
                .filter(Boolean)
            : jobSpec.pages;
        const result = await executeNativePrintJob(bridge.baseUrl, {
          printerName: payload.printerName,
          paperSize: payload.paperSizeId === "custom" ? jobSpec.paperId : payload.paperSizeId,
          widthMm: payload.paperWidthMm || jobSpec.paperWidthMm,
          heightMm: payload.paperHeightMm || jobSpec.paperHeightMm,
          orientation: payload.orientation || jobSpec.orientation,
          paperType: payload.driverMediaType,
          paperSource: payload.paperSource,
          printQuality: payload.printQuality,
          colorMode: payload.colorMode,
          duplex: payload.duplex,
          borderless: payload.borderless,
          collate: payload.collate,
          scaleMode: payload.scaleMode,
          mirrorHorizontal: payload.mirrorHorizontal,
          copies: payload.copies,
          scale: payload.scaleMode === "shrink" ? 96 : 100,
          pages: pagesToSend,
        });

        if (payload.rememberDefault) {
          const saved = saveShopPrintPreset({
            printerName: payload.printerName,
            printerProfileId: payload.printerProfileId,
            paperTypePreset: payload.paperTypePreset,
            driverMediaType: payload.driverMediaType,
            paperSource: payload.paperSource,
            printQuality: payload.printQuality,
            colorMode: payload.colorMode,
            paperSizeId: payload.paperSizeId,
            orientation: payload.orientation,
            borderless: payload.borderless,
            cutMarks: payload.cutMarks,
            mirrorHorizontal: payload.mirrorHorizontal,
            scaleMode: payload.scaleMode,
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

  const handleBrowserPrintFallback = useCallback(
    async (colorMode?: PrintColorMode, options?: PrintBrowserFallbackOptions) => {
      if (!jobSpec) return;
      setPrintModalOpen(false);
      const effectiveColorMode = colorMode ?? jobSpec.initialColorMode ?? "color";
      const pagesToPrint =
        options?.selectedPageIndices && options.selectedPageIndices.length > 0
          ? options.selectedPageIndices
              .map((idx) => jobSpec.pages[idx] || jobSpec.pages[0])
              .filter(Boolean)
          : jobSpec.pages;

      if (options?.rememberDefault) {
        const saved = saveShopPrintPreset({
          printerName: options.printerName || "Shop Default",
          printerProfileId: options.printerProfileId,
          paperTypePreset: options.paperTypePreset,
          driverMediaType: options.driverMediaType,
          printQuality: options.printQuality,
          colorMode: effectiveColorMode,
          paperSizeId: options.paperSizeId,
          orientation: options.orientation,
          borderless: options.borderless,
          cutMarks: options.cutMarks,
          mirrorHorizontal: options.mirrorHorizontal,
          scaleMode: options.scaleMode,
        });
        setSavedShopPreset(saved);
      }

      jobSpec.onAfterPrint?.(pagesToPrint);
      await printSheetsViaBrowserFallback({
        pages: pagesToPrint,
        title: jobSpec.title,
        colorMode: effectiveColorMode,
        scaleMode: options?.scaleMode,
        copies: options?.copies ?? 1,
        collate: options?.collate ?? true,
        paperTypePreset: options?.paperTypePreset ?? jobSpec.initialPaperTypePreset ?? "glossy",
        printerProfileId: options?.printerProfileId,
        borderless: options?.borderless ?? jobSpec.initialBorderless ?? true,
        mirrorHorizontal: options?.mirrorHorizontal ?? jobSpec.initialMirrorHorizontal ?? false,
        offsetXmm: jobSpec.calibration?.offsetXmm ?? 0,
        offsetYmm: jobSpec.calibration?.offsetYmm ?? 0,
        scalePct: jobSpec.calibration?.scalePct ?? 100,
        showCutMarksOverlay: Boolean(options?.cutMarks && !jobSpec.hasBakedCutMarks),
        onError: jobSpec.onError,
      });
    },
    [jobSpec]
  );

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
      initialPaperSizeId: normalizePrintPaperSizeId(jobSpec?.paperId),
      initialPaperTypePreset: jobSpec?.initialPaperTypePreset,
      initialCutMarks: jobSpec?.initialCutMarks ?? true,
      initialBorderless: jobSpec?.initialBorderless ?? true,
      initialMirrorHorizontal: jobSpec?.initialMirrorHorizontal ?? false,
      hasBakedCutMarks: jobSpec?.hasBakedCutMarks ?? false,
      totalPhotosCount: jobSpec?.totalPhotosCount || 1,
      photoSizeLabel: jobSpec?.photoSizeLabel || "Print Sheet",
      isSubmitting: isSendingNativePrint,
      errorMessage: nativePrintError,
      onRefreshPrinters: handleRefreshPrinters,
      onConfirmPrint: handleConfirmPrint,
      onBrowserPrintFallback: (mode: PrintColorMode, opts?: PrintBrowserFallbackOptions) =>
        void handleBrowserPrintFallback(mode, opts),
      onClose: closePrintModal,
    },
  };
}


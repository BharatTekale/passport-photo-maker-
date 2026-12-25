/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  PrintBrowserFallbackOptions,
  PrintStudioLayoutChangePayload,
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
  resolvePrintDimensionsMm,
  saveShopPrintPreset,
  type LocalPrintBridgeDiscovery,
  type PaperTypePresetKey,
  type PrintColorMode,
  type PrintPaperSizeId,
  type ShopPrintPreset,
} from "../utils/localPrintBridge";

export interface SimplePrintPage {
  dataUrl: string;
  widthMm: number;
  heightMm: number;
}

export interface SimplePrintLayoutSnapshot {
  paperSizeId: PrintPaperSizeId;
  orientation: "portrait" | "landscape";
  cutMarks: boolean;
  borderless: boolean;
  colorMode: PrintColorMode;
}

export interface SimplePrintJobSpec {
  pages: SimplePrintPage[];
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
  /** Called whenever Print Studio changes paper, orientation, cut marks, borderless or color mode. */
  onLayoutChange?: (layout: SimplePrintLayoutSnapshot) => void;
  /**
   * Optional renderer invoked when the Print Studio layout changes. When provided,
   * the returned pages replace the modal's sheet pages and are used for the actual print.
   */
  renderPagesForLayout?: (
    layout: SimplePrintLayoutSnapshot,
    currentPages: SimplePrintPage[]
  ) => Promise<SimplePrintPage[]> | SimplePrintPage[];
  onError?: (message: string) => void;
  onAfterPrint?: (pages: SimplePrintPage[]) => void;
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return Boolean(
    value && typeof (value as Promise<T>).then === "function"
  );
}

function buildInitialLayout(spec: SimplePrintJobSpec): SimplePrintLayoutSnapshot {
  return {
    paperSizeId: normalizePrintPaperSizeId(spec.paperId),
    orientation: spec.orientation,
    cutMarks: spec.initialCutMarks ?? true,
    borderless: spec.initialBorderless ?? true,
    colorMode: spec.initialColorMode ?? "color",
  };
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
  const [sheetPages, setSheetPages] = useState<SimplePrintPage[]>([]);
  const [activeLayout, setActiveLayout] = useState<SimplePrintLayoutSnapshot | null>(null);
  const [isRegeneratingPages, setIsRegeneratingPages] = useState(false);
  const [isSendingNativePrint, setIsSendingNativePrint] = useState(false);
  const [nativePrintError, setNativePrintError] = useState<string | null>(null);
  const [printToast, setPrintToast] = useState<string | null>(null);

  const jobSpecRef = useRef<SimplePrintJobSpec | null>(null);
  const latestPagesRef = useRef<SimplePrintPage[]>([]);
  const layoutRef = useRef<SimplePrintLayoutSnapshot | null>(null);
  const regenSeqRef = useRef(0);
  const pendingRegenRef = useRef<Promise<void> | null>(null);

  // Bridge discovery happens lazily when the print dialog opens. Probing loopback on
  // every mount makes browsers log CORS/PNA errors whenever the local bridge is absent.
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

      const initialLayout = buildInitialLayout(spec);
      regenSeqRef.current += 1;
      pendingRegenRef.current = null;
      jobSpecRef.current = spec;
      latestPagesRef.current = spec.pages;
      layoutRef.current = initialLayout;
      setSheetPages(spec.pages);
      setActiveLayout(initialLayout);
      setIsRegeneratingPages(false);
      setNativePrintError(null);
      setJobSpec(spec);
      setPrintModalOpen(true);
    },
    [printBridge]
  );

  const handleSheetLayoutChange = useCallback((updates: PrintStudioLayoutChangePayload) => {
    const spec = jobSpecRef.current;
    const prevLayout = layoutRef.current;
    if (!spec || !prevLayout) return;

    const nextLayout: SimplePrintLayoutSnapshot = {
      ...prevLayout,
      ...(updates.paperSizeId !== undefined ? { paperSizeId: updates.paperSizeId } : {}),
      ...(updates.orientation !== undefined ? { orientation: updates.orientation } : {}),
      ...(updates.cutMarks !== undefined ? { cutMarks: updates.cutMarks } : {}),
      ...(updates.borderless !== undefined ? { borderless: updates.borderless } : {}),
      ...(updates.colorMode !== undefined ? { colorMode: updates.colorMode } : {}),
    };
    layoutRef.current = nextLayout;
    setActiveLayout(nextLayout);
    spec.onLayoutChange?.(nextLayout);

    if (!spec.renderPagesForLayout) return;

    const seq = ++regenSeqRef.current;
    let rendered: Promise<SimplePrintPage[]> | SimplePrintPage[];
    try {
      rendered = spec.renderPagesForLayout(nextLayout, latestPagesRef.current);
    } catch (err) {
      spec.onError?.(
        err instanceof Error ? err.message : "Could not regenerate the print sheet."
      );
      return;
    }

    if (isPromiseLike(rendered)) {
      setIsRegeneratingPages(true);
      const task = Promise.resolve(rendered)
        .then((pages) => {
          if (seq !== regenSeqRef.current) return;
          if (pages.length > 0) {
            latestPagesRef.current = pages;
            setSheetPages(pages);
          }
        })
        .catch((err) => {
          if (seq === regenSeqRef.current) {
            spec.onError?.(
              err instanceof Error ? err.message : "Could not regenerate the print sheet."
            );
          }
        })
        .finally(() => {
          if (seq === regenSeqRef.current) {
            setIsRegeneratingPages(false);
            pendingRegenRef.current = null;
          }
        });
      pendingRegenRef.current = task.then(() => undefined);
    } else {
      setIsRegeneratingPages(false);
      pendingRegenRef.current = null;
      if (rendered.length > 0) {
        latestPagesRef.current = rendered;
        setSheetPages(rendered);
      }
    }
  }, []);

  const handleConfirmPrint = useCallback(
    async (payload: PrintStudioSubmitPayload) => {
      const spec = jobSpecRef.current;
      if (!spec) return;
      if (pendingRegenRef.current) {
        await pendingRegenRef.current;
      }
      const bridge = printBridge ?? (await detectLocalPrintBridge());
      if (!bridge.available) {
        setNativePrintError("Local Windows Print Bridge became unreachable.");
        return;
      }
      setIsSendingNativePrint(true);
      setNativePrintError(null);
      try {
        const currentPages =
          latestPagesRef.current.length > 0 ? latestPagesRef.current : spec.pages;
        const pagesToSend =
          payload.selectedPageIndices && payload.selectedPageIndices.length > 0
            ? payload.selectedPageIndices
                .map((idx) => currentPages[idx] || currentPages[0])
                .filter(Boolean)
            : currentPages;
        const result = await executeNativePrintJob(bridge.baseUrl, {
          printerName: payload.printerName,
          paperSize: payload.paperSizeId === "custom" ? spec.paperId : payload.paperSizeId,
          widthMm: payload.paperWidthMm || spec.paperWidthMm,
          heightMm: payload.paperHeightMm || spec.paperHeightMm,
          orientation: payload.orientation || spec.orientation,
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

        spec.onAfterPrint?.(pagesToSend);
        const qualityShort =
          PRINT_QUALITY_PILLS.find((q) => q.id === payload.printQuality)?.shortLabel || "Best";
        const mediaShort =
          PAPER_TYPE_QUICK_PILLS.find((p) => p.id === payload.paperTypePreset)?.shortLabel ||
          payload.paperTypeDisplay;
        const resolvedDims = resolvePrintDimensionsMm(
          payload.paperSizeId,
          payload.orientation || spec.orientation,
          payload.paperWidthMm || spec.paperWidthMm,
          payload.paperHeightMm || spec.paperHeightMm
        );
        const paperShortName =
          payload.paperSizeId === "custom" ? spec.paperShortName : resolvedDims.shortName;
        setPrintModalOpen(false);
        setPrintToast(
          `Sent to ${result.printerName} (${paperShortName} • ${mediaShort} • ${qualityShort}${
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
    [printBridge]
  );

  const handleBrowserPrintFallback = useCallback(
    async (colorMode?: PrintColorMode, options?: PrintBrowserFallbackOptions) => {
      const spec = jobSpecRef.current;
      if (!spec) return;
      if (pendingRegenRef.current) {
        await pendingRegenRef.current;
      }
      setPrintModalOpen(false);
      const currentPages =
        latestPagesRef.current.length > 0 ? latestPagesRef.current : spec.pages;
      const effectiveColorMode =
        colorMode ?? layoutRef.current?.colorMode ?? spec.initialColorMode ?? "color";
      const pagesToPrint =
        options?.selectedPageIndices && options.selectedPageIndices.length > 0
          ? options.selectedPageIndices
              .map((idx) => currentPages[idx] || currentPages[0])
              .filter(Boolean)
          : currentPages;

      if (options?.rememberDefault) {
        const saved = saveShopPrintPreset({
          printerName: options.printerName || "Shop Default",
          printerProfileId: options.printerProfileId,
          paperTypePreset: options.paperTypePreset,
          driverMediaType: options.driverMediaType,
          paperSource: options.paperSource,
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

      spec.onAfterPrint?.(pagesToPrint);
      const pagesBakeCutMarks = spec.renderPagesForLayout
        ? Boolean(layoutRef.current?.cutMarks)
        : Boolean(spec.hasBakedCutMarks);
      await printSheetsViaBrowserFallback({
        pages: pagesToPrint,
        title: spec.title,
        colorMode: effectiveColorMode,
        scaleMode: options?.scaleMode,
        copies: options?.copies ?? 1,
        collate: options?.collate ?? true,
        paperTypePreset: options?.paperTypePreset ?? spec.initialPaperTypePreset ?? "glossy",
        printerProfileId: options?.printerProfileId,
        borderless: options?.borderless ?? spec.initialBorderless ?? true,
        mirrorHorizontal: options?.mirrorHorizontal ?? spec.initialMirrorHorizontal ?? false,
        offsetXmm: spec.calibration?.offsetXmm ?? 0,
        offsetYmm: spec.calibration?.offsetYmm ?? 0,
        scalePct: spec.calibration?.scalePct ?? 100,
        showCutMarksOverlay: Boolean(options?.cutMarks && !pagesBakeCutMarks),
        onError: spec.onError,
      });
    },
    []
  );

  const closePrintModal = useCallback(() => {
    if (!isSendingNativePrint) setPrintModalOpen(false);
  }, [isSendingNativePrint]);

  const hasBakedCutMarks = jobSpec?.renderPagesForLayout
    ? Boolean(activeLayout?.cutMarks)
    : Boolean(jobSpec?.hasBakedCutMarks);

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
      sheetPages,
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
      hasBakedCutMarks,
      isRegeneratingPages,
      totalPhotosCount: jobSpec?.totalPhotosCount || 1,
      photoSizeLabel: jobSpec?.photoSizeLabel || "Print Sheet",
      isSubmitting: isSendingNativePrint,
      errorMessage: nativePrintError,
      onRefreshPrinters: handleRefreshPrinters,
      onConfirmPrint: handleConfirmPrint,
      onBrowserPrintFallback: (mode: PrintColorMode, opts?: PrintBrowserFallbackOptions) =>
        void handleBrowserPrintFallback(mode, opts),
      onSheetLayoutChange: handleSheetLayoutChange,
      onClose: closePrintModal,
    },
  };
}

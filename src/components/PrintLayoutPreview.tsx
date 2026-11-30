/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useEffect, useState, useMemo } from "react";
import { PDFDocument } from "@cantoo/pdf-lib";
import {
  PassportSize,
  SheetSize,
  PhotoFilters,
  SHEET_SIZES,
  SheetPhotoItem,
} from "../types";
import { SinglePhotoExport } from "./SinglePhotoExport";
import { PhotoMetadataPanel } from "./PhotoMetadataPanel";
import { ImageExifMetadata, evaluatePrintQuality } from "../utils/exifMetadata";
import { usePrinterCalibration } from "../utils/printerCalibration";
import { PrinterCalibrationControl } from "./PrinterCalibrationControl";
import { useStudioShortcuts } from "../utils/useStudioShortcuts";
import { saveReprintJob } from "../utils/draftStorage";
import {
  Printer,
  Download,
  Grid,
  Check,
  Scissors,
  Eye,
  Minus,
  Plus,
  FileText,
  FileImage,
  ArrowLeft,
  ShieldAlert,
  ImagePlus,
  SlidersHorizontal,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Users,
  ZoomIn,
  ZoomOut,
  Maximize2,
  AlignVerticalJustifyStart,
  AlignVerticalJustifyCenter,
} from "lucide-react";

interface PrintLayoutPreviewProps {
  processedImage: string;
  selectedSize: PassportSize;
  customSize: { widthMm: number; heightMm: number };
  sheetSize: SheetSize;
  customSheetSize: { widthMm: number; heightMm: number };
  borderWidthPx: number;
  borderColor: string;
  gapMm: number;
  showCuttingLines: boolean;
  filters: PhotoFilters;
  cropScale: number;
  cropRotate: number;
  cropX: number;
  cropY: number;

  sheetPhotos: SheetPhotoItem[];
  activeSheetPhotoId: string | null;
  onUpdateSheetPhotos: React.Dispatch<React.SetStateAction<SheetPhotoItem[]>>;
  onSaveCurrentAndAddNext: () => void;
  onEditSheetPhoto: (photoId: string) => void;
  onRemoveSheetPhoto: (photoId: string) => void;

  photoMetadata?: ImageExifMetadata | null;
  onApplyOptimalSize?: (target: {
    preset?: PassportSize | null;
    widthMm: number;
    heightMm: number;
  }) => void;
  onBackToFilters?: () => void;
  dopStripEnabled?: boolean;
  onRequestEnableDopStrip?: () => void;

  onChangeConfig: (updates: {
    sheetSize?: SheetSize;
    borderWidthPx?: number;
    borderColor?: string;
    gapMm?: number;
    showCuttingLines?: boolean;
    customSheetSize?: { widthMm: number; heightMm: number };
  }) => void;
}

interface ComputedGridLayout {
  marginMm: number;
  actualGapMm: number;
  cols: number;
  rows: number;
  maxCols: number;
  maxRows: number;
  renderedCount: number;
}

type SheetColorMode = "color" | "bw" | "bw-sharp";
type SheetOrientation = "portrait" | "landscape";
type SheetVerticalAlign = "top" | "center";
type PreviewZoomMode = "fit" | 75 | 100 | 125;

const BORDER_COLOR_OPTIONS = [
  { hex: "#ffffff", label: "White", swatchClass: "bg-white" },
  { hex: "#cbd5e1", label: "Light Grey", swatchClass: "bg-slate-300" },
  { hex: "#000000", label: "Black", swatchClass: "bg-black" },
  { hex: "#1e3a8a", label: "Navy", swatchClass: "bg-blue-900" },
];

const SHEET_COMPACT_LABELS: Record<string, string> = {
  a4: "A4",
  a6: "A6",
  "4x6": "4×6",
  custom: "Custom",
};

function defaultOrientationForSheet(sheetId: string): SheetOrientation {
  if (sheetId === "a6" || sheetId === "4x6") return "landscape";
  return "portrait";
}

function makePhotoLabel(index: number): string {
  if (index < 26) {
    return `Photo ${String.fromCharCode(65 + index)}`;
  }
  return `Photo ${index + 1}`;
}

function nextUniquePhotoLabel(existing: SheetPhotoItem[], offset = 0): string {
  const used = new Set(existing.map((p) => p.label.trim().toLowerCase()));
  let idx = 0;
  let skipped = 0;
  while (idx < 200) {
    const candidate = makePhotoLabel(idx);
    if (!used.has(candidate.toLowerCase())) {
      if (skipped === offset) return candidate;
      skipped++;
    }
    idx++;
  }
  return `Photo ${existing.length + offset + 1}`;
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  verticalAnchor = 0.5
) {
  if (!img.naturalWidth || !img.naturalHeight) return;
  const imgRatio = img.naturalWidth / img.naturalHeight;
  const boxRatio = w / h;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (Math.abs(imgRatio - boxRatio) > 0.015) {
    if (imgRatio > boxRatio) {
      sw = img.naturalHeight * boxRatio;
      sx = (img.naturalWidth - sw) / 2;
    } else {
      sh = img.naturalWidth / boxRatio;
      sy = (img.naturalHeight - sh) * verticalAnchor;
    }
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

async function prepareQuickAddedPhoto(
  file: File,
  photoWmm: number,
  photoHmm: number
): Promise<{ dataUrl: string; rawSourceUrl: string } | null> {
  const rawSourceUrl = await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  if (!rawSourceUrl) return null;

  const img = new Image();
  const loaded = await new Promise<boolean>((resolve) => {
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = rawSourceUrl;
  });
  if (!loaded || !img.naturalWidth || !img.naturalHeight) return null;

  const safeWmm = Math.max(10, Math.min(300, Number(photoWmm) || 35));
  const safeHmm = Math.max(10, Math.min(300, Number(photoHmm) || 45));
  const targetW = Math.max(420, Math.min(1200, Math.ceil((safeWmm / 25.4) * 300)));
  const targetH = Math.max(160, Math.min(1600, Math.round((targetW * safeHmm) / safeWmm)));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { dataUrl: rawSourceUrl, rawSourceUrl };

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  drawImageCover(ctx, img, 0, 0, targetW, targetH, 0.32);

  return {
    dataUrl: canvas.toDataURL("image/png"),
    rawSourceUrl,
  };
}

function computeSheetLayout(
  paperW: number,
  paperH: number,
  photoW: number,
  photoH: number,
  sheetId: string,
  requestedGapMm: number,
  requestedCount: number,
  verticalAlign: SheetVerticalAlign = "center"
): ComputedGridLayout {
  let marginMm = 6;
  let actualGapMm = requestedGapMm;

  if (sheetId === "a6" || sheetId === "4x6") {
    marginMm = 1.5;
    actualGapMm = Math.min(2.5, requestedGapMm);
    if (photoW === 35 && photoH === 45) {
      actualGapMm = Math.min(1.5, requestedGapMm);
    }
  }

  const availableWidth = Math.max(photoW, paperW - 2 * marginMm);
  const availableHeight = Math.max(photoH, paperH - 2 * marginMm);

  const maxCols = Math.max(1, Math.floor((availableWidth + actualGapMm) / (photoW + actualGapMm)));
  const maxRows = Math.max(1, Math.floor((availableHeight + actualGapMm) / (photoH + actualGapMm)));
  const maxCapacity = maxCols * maxRows;

  let cols = maxCols;
  let rows = maxRows;
  const safeRequested = Math.max(1, requestedCount);

  if (safeRequested < maxCapacity) {
    if (verticalAlign === "top") {
      // Paper-saver packing: fill full rows across the top to leave maximum reusable bottom sheet area
      cols = Math.min(maxCols, safeRequested);
      rows = Math.min(maxRows, Math.ceil(safeRequested / cols));
    } else {
      let bestCols = maxCols;
      let bestRows = maxRows;
      let minUnused = Infinity;
      let bestAspectDiff = Infinity;
      const sheetRatio = availableWidth / availableHeight;

      for (let c = 1; c <= maxCols; c++) {
        for (let r = 1; r <= maxRows; r++) {
          const capacity = c * r;
          if (capacity >= safeRequested) {
            const unused = capacity - safeRequested;
            const gridRatio = (c * photoW) / (r * photoH);
            const aspectDiff = Math.abs(gridRatio - sheetRatio);
            if (unused < minUnused || (unused === minUnused && aspectDiff < bestAspectDiff)) {
              minUnused = unused;
              bestCols = c;
              bestRows = r;
              bestAspectDiff = aspectDiff;
            }
          }
        }
      }
      cols = bestCols;
      rows = bestRows;
    }
  }

  return {
    marginMm,
    actualGapMm,
    cols,
    rows,
    maxCols,
    maxRows,
    renderedCount: Math.min(requestedCount, cols * rows),
  };
}

export const PrintLayoutPreview: React.FC<PrintLayoutPreviewProps> = ({
  processedImage,
  selectedSize,
  customSize,
  sheetSize,
  customSheetSize,
  borderWidthPx,
  borderColor,
  gapMm,
  showCuttingLines,
  cropScale,
  sheetPhotos,
  activeSheetPhotoId,
  onUpdateSheetPhotos,
  onSaveCurrentAndAddNext,
  onEditSheetPhoto,
  onRemoveSheetPhoto,
  photoMetadata,
  onApplyOptimalSize,
  onBackToFilters,
  dopStripEnabled,
  onRequestEnableDopStrip,
  onChangeConfig,
}) => {
  const { activeProfile: printerCalib } = usePrinterCalibration();
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);
  const drawSeqRef = useRef<number>(0);
  const prevSheetIdRef = useRef<string>(sheetSize.id);

  const [exportMode, setExportMode] = useState<"sheet" | "preview" | "single">("sheet");
  const [orientation, setOrientation] = useState<SheetOrientation>(() =>
    defaultOrientationForSheet(sheetSize.id)
  );
  const [verticalAlign, setVerticalAlign] = useState<SheetVerticalAlign>("center");
  const [colorMode, setColorMode] = useState<SheetColorMode>("color");
  const [previewZoom, setPreviewZoom] = useState<PreviewZoomMode>("fit");
  const [activePageIndex, setActivePageIndex] = useState<number>(0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isAddingPhotos, setIsAddingPhotos] = useState(false);
  const [showSafeZone, setShowSafeZone] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const photoW = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
  const photoH = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;

  const printQuality = useMemo(() => {
    if (!photoMetadata || photoMetadata.width <= 0 || photoMetadata.height <= 0) return null;
    return evaluatePrintQuality(photoMetadata, photoW, photoH, cropScale);
  }, [photoMetadata, photoW, photoH, cropScale]);

  const paperDetails = useMemo(() => {
    let baseW = 148;
    let baseH = 105;
    let baseName = "A6";
    if (sheetSize.id === "a4") {
      baseW = 210;
      baseH = 297;
      baseName = "A4";
    } else if (sheetSize.id === "4x6") {
      baseW = 152.4;
      baseH = 101.6;
      baseName = "4×6 Photo";
    } else if (sheetSize.id === "custom") {
      baseW = Math.max(50, customSheetSize.widthMm || 210);
      baseH = Math.max(50, customSheetSize.heightMm || 297);
      baseName = "Custom";
    }

    const shortSide = Math.min(baseW, baseH);
    const longSide = Math.max(baseW, baseH);
    const widthMm = orientation === "landscape" ? longSide : shortSide;
    const heightMm = orientation === "landscape" ? shortSide : longSide;
    const orientLabel = orientation === "landscape" ? "Landscape" : "Portrait";
    return {
      widthMm,
      heightMm,
      name: `${baseName} ${orientLabel}`,
      shortName: baseName,
    };
  }, [sheetSize.id, customSheetSize.widthMm, customSheetSize.heightMm, orientation]);

  // Always resolve the live active photo's latest 300-DPI image seamlessly
  const resolvedPhotos = useMemo<SheetPhotoItem[]>(() => {
    if (sheetPhotos.length === 0) {
      return [
        {
          id: activeSheetPhotoId || "live-photo",
          label: "Photo A",
          dataUrl: processedImage,
          copies: sheetSize.id === "a4" ? 30 : 8,
        },
      ];
    }
    return sheetPhotos.map((item, idx) => ({
      ...item,
      label: item.label || makePhotoLabel(idx),
      dataUrl: item.id === activeSheetPhotoId ? processedImage || item.dataUrl : item.dataUrl,
    }));
  }, [sheetPhotos, activeSheetPhotoId, processedImage, sheetSize.id]);

  // Expand each photo by its manual copy count into the ordered print slot list
  const slotUrls = useMemo<string[]>(() => {
    const slots: string[] = [];
    for (const item of resolvedPhotos) {
      const count = Math.max(0, Math.min(200, Math.floor(Number(item.copies) || 0)));
      if (!item.dataUrl || count <= 0) continue;
      for (let i = 0; i < count; i++) {
        slots.push(item.dataUrl);
      }
    }
    return slots;
  }, [resolvedPhotos]);

  const capacityProbe = computeSheetLayout(
    paperDetails.widthMm,
    paperDetails.heightMm,
    photoW,
    photoH,
    sheetSize.id,
    gapMm,
    9999,
    verticalAlign
  );
  const maxAllowedPhotos = Math.max(1, capacityProbe.maxCols * capacityProbe.maxRows);

  const totalRequestedPhotos = slotUrls.length;
  const totalSheets = Math.max(1, Math.ceil(totalRequestedPhotos / maxAllowedPhotos));
  const safePageIndex = Math.min(activePageIndex, totalSheets - 1);

  const pageSlotUrls = useMemo(() => {
    const start = safePageIndex * maxAllowedPhotos;
    return slotUrls.slice(start, start + maxAllowedPhotos);
  }, [slotUrls, safePageIndex, maxAllowedPhotos]);

  const layout = computeSheetLayout(
    paperDetails.widthMm,
    paperDetails.heightMm,
    photoW,
    photoH,
    sheetSize.id,
    gapMm,
    pageSlotUrls.length,
    verticalAlign
  );

  const maxGapForSheet =
    sheetSize.id === "a6" || sheetSize.id === "4x6"
      ? photoW === 35 && photoH === 45
        ? 1.5
        : 2.5
      : 10;
  const gapStep = sheetSize.id === "a6" || sheetSize.id === "4x6" ? 0.5 : 1;

  // Keep page index valid when copy counts or sheet size shrink total sheets
  useEffect(() => {
    if (activePageIndex > totalSheets - 1) {
      setActivePageIndex(Math.max(0, totalSheets - 1));
    }
  }, [activePageIndex, totalSheets]);

  // Sync smart default orientation when switching sheet size; adjust single-photo default count only if 1 photo
  useEffect(() => {
    if (prevSheetIdRef.current === sheetSize.id) return;
    prevSheetIdRef.current = sheetSize.id;

    const nextOrient = defaultOrientationForSheet(sheetSize.id);
    setOrientation(nextOrient);

    // Compute capacity under the new orientation so single-photo count matches immediately
    const nextW =
      sheetSize.id === "a4"
        ? 210
        : sheetSize.id === "4x6"
        ? 152.4
        : sheetSize.id === "custom"
        ? Math.max(50, customSheetSize.widthMm || 210)
        : 148;
    const nextH =
      sheetSize.id === "a4"
        ? 297
        : sheetSize.id === "4x6"
        ? 101.6
        : sheetSize.id === "custom"
        ? Math.max(50, customSheetSize.heightMm || 297)
        : 105;
    const probe = computeSheetLayout(nextW, nextH, photoW, photoH, sheetSize.id, gapMm, 9999);
    const nextMax = Math.max(1, probe.maxCols * probe.maxRows);

    if (sheetPhotos.length === 1) {
      const targetDefault =
        sheetSize.id === "a6" || sheetSize.id === "4x6"
          ? Math.min(8, nextMax)
          : sheetSize.id === "a4"
          ? Math.min(30, nextMax)
          : Math.min(12, nextMax);
      onUpdateSheetPhotos((prev) =>
        prev.length === 1 ? [{ ...prev[0], copies: targetDefault }] : prev
      );
    }
  }, [sheetSize.id, customSheetSize.widthMm, customSheetSize.heightMm, photoW, photoH, gapMm, sheetPhotos.length, onUpdateSheetPhotos]);

  const setPhotoCopies = (photoId: string, nextCopies: number) => {
    const clamped = Math.max(0, Math.min(99, Math.floor(Number.isFinite(nextCopies) ? nextCopies : 0)));
    onUpdateSheetPhotos((prev) =>
      prev.map((item) => (item.id === photoId ? { ...item, copies: clamped } : item))
    );
  };

  const moveSheetPhoto = (index: number, direction: -1 | 1) => {
    onUpdateSheetPhotos((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleEqualSplit = () => {
    if (resolvedPhotos.length === 0) return;
    const count = resolvedPhotos.length;
    const base = Math.max(1, Math.floor(maxAllowedPhotos / count));
    const remainder = Math.max(0, maxAllowedPhotos - base * count);
    onUpdateSheetPhotos((prev) =>
      prev.map((item, idx) => ({
        ...item,
        copies: base + (idx < remainder ? 1 : 0),
      }))
    );
  };

  const handleFillCurrentSheet = () => {
    if (resolvedPhotos.length === 0) return;
    const rem = totalRequestedPhotos % maxAllowedPhotos;
    const needed = totalRequestedPhotos === 0 ? maxAllowedPhotos : rem === 0 ? 0 : maxAllowedPhotos - rem;
    if (needed <= 0) return;

    const count = resolvedPhotos.length;
    const addEach = Math.floor(needed / count);
    const extra = needed % count;
    onUpdateSheetPhotos((prev) =>
      prev.map((item, idx) => ({
        ...item,
        copies: item.copies + addEach + (idx < extra ? 1 : 0),
      }))
    );
  };

  const handleQuickAddFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length === 0) return;

    setIsAddingPhotos(true);
    setStatusNotice(null);
    try {
      const prepared: Array<{ dataUrl: string; rawSourceUrl: string }> = [];
      for (const file of files) {
        if (!file.type.startsWith("image/")) continue;
        const result = await prepareQuickAddedPhoto(file, photoW, photoH);
        if (result) prepared.push(result);
      }

      if (prepared.length === 0) {
        setStatusNotice("Could not load the selected image(s). Please choose JPG or PNG files.");
        return;
      }

      onUpdateSheetPhotos((prev) => {
        const existing =
          prev.length > 0
            ? prev
            : [
                {
                  id: activeSheetPhotoId || `photo-${Date.now()}`,
                  label: "Photo A",
                  dataUrl: processedImage,
                  copies: Math.min(8, maxAllowedPhotos),
                },
              ];

        const totalAfter = existing.length + prepared.length;
        const wasSingleFullSheet =
          existing.length === 1 && existing[0].copies >= maxAllowedPhotos;

        let updatedExisting = existing;
        let newCopiesEach = Math.max(2, Math.min(4, Math.floor(maxAllowedPhotos / totalAfter) || 2));

        if (wasSingleFullSheet && maxAllowedPhotos >= totalAfter) {
          const base = Math.max(1, Math.floor(maxAllowedPhotos / totalAfter));
          const remainder = maxAllowedPhotos - base * totalAfter;
          updatedExisting = [
            {
              ...existing[0],
              copies: base + remainder,
            },
          ];
          newCopiesEach = base;
        }

        const now = Date.now();
        const additions: SheetPhotoItem[] = prepared.map((item, idx) => ({
          id: `photo-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          label: nextUniquePhotoLabel(updatedExisting, idx),
          dataUrl: item.dataUrl,
          rawSourceUrl: item.rawSourceUrl,
          copies: newCopiesEach,
        }));

        return [...updatedExisting, ...additions];
      });
    } catch (err) {
      console.error("Failed adding multiple sheet photos:", err);
      setStatusNotice("Could not add one or more photos. Please try again.");
    } finally {
      setIsAddingPhotos(false);
    }
  };

  useEffect(() => {
    if (exportMode === "sheet") {
      drawSheetOnCanvas({ mode: "setup", pageIndex: safePageIndex });
    } else if (exportMode === "preview") {
      drawSheetOnCanvas({ mode: "proof", pageIndex: safePageIndex });
    }
  }, [
    exportMode,
    slotUrls,
    safePageIndex,
    photoW,
    photoH,
    paperDetails.widthMm,
    paperDetails.heightMm,
    borderWidthPx,
    borderColor,
    gapMm,
    showCuttingLines,
    showSafeZone,
    sheetSize.id,
    verticalAlign,
    colorMode,
    printerCalib.offsetXmm,
    printerCalib.offsetYmm,
    printerCalib.scalePct,
  ]);

  useStudioShortcuts({
    onPrint: () => setExportMode((m) => (m === "preview" ? "sheet" : "preview")),
    onPrevPage:
      exportMode === "preview" && totalSheets > 1
        ? () => setActivePageIndex((p) => Math.max(0, p - 1))
        : undefined,
    onNextPage:
      exportMode === "preview" && totalSheets > 1
        ? () => setActivePageIndex((p) => Math.min(totalSheets - 1, p + 1))
        : undefined,
  });

  const drawSheetOnCanvas = async (options: {
    mode: "setup" | "proof" | "export";
    pageIndex?: number;
  }): Promise<HTMLCanvasElement | null> => {
    const { mode, pageIndex = safePageIndex } = options;
    const isHighResExport = mode === "export";
    const isProofPreview = mode === "proof";
    const canvas = isHighResExport
      ? document.createElement("canvas")
      : isProofPreview
      ? fullPreviewCanvasRef.current
      : previewCanvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const currentSeq = isHighResExport ? 0 : ++drawSeqRef.current;

    const pageStart = pageIndex * maxAllowedPhotos;
    const pageSlots = slotUrls.slice(pageStart, pageStart + maxAllowedPhotos);
    const pageLayout = computeSheetLayout(
      paperDetails.widthMm,
      paperDetails.heightMm,
      photoW,
      photoH,
      sheetSize.id,
      gapMm,
      pageSlots.length,
      verticalAlign
    );

    const uniqueUrls: string[] = Array.from(new Set<string>(pageSlots));
    const loadedMap = new Map<string, HTMLImageElement>();
    await Promise.all(
      uniqueUrls.map(
        (url) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.crossOrigin = "anonymous";
            img.onload = () => {
              loadedMap.set(url, img);
              resolve();
            };
            img.onerror = () => resolve();
            img.src = url;
          })
      )
    );

    if (!isHighResExport && currentSeq !== drawSeqRef.current) {
      return null;
    }

    const dpi = isHighResExport ? 300 : isProofPreview ? 240 : 180;
    const pxPerMm = dpi / 25.4;

    const canvasWidth = Math.round(paperDetails.widthMm * pxPerMm);
    const canvasHeight = Math.round(paperDetails.heightMm * pxPerMm);

    canvas.width = canvasWidth;
    canvas.height = canvasHeight;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    if (pageSlots.length === 0) {
      ctx.save();
      ctx.fillStyle = "#94a3b8";
      ctx.font = `600 ${Math.round(canvasWidth * 0.028)}px "Plus Jakarta Sans", Arial, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Set at least 1 copy for a photo to preview print sheet", canvasWidth / 2, canvasHeight / 2);
      ctx.restore();
      return canvas;
    }

    const photoWidthPx = photoW * pxPerMm;
    const photoHeightPx = photoH * pxPerMm;
    const gapPx = pageLayout.actualGapMm * pxPerMm;
    const borderPx =
      borderWidthPx > 0 ? Math.max(1, Math.round(borderWidthPx * (dpi / 96))) : 0;

    const gridWidth = pageLayout.cols * photoWidthPx + (pageLayout.cols - 1) * gapPx;
    const gridHeight = pageLayout.rows * photoHeightPx + (pageLayout.rows - 1) * gapPx;
    const calibShiftX = printerCalib.offsetXmm * pxPerMm;
    const calibShiftY = printerCalib.offsetYmm * pxPerMm;
    const startX = (canvasWidth - gridWidth) / 2 + calibShiftX;

    const minTopMarginMm = showCuttingLines
      ? Math.max(pageLayout.marginMm, 5.5)
      : Math.max(pageLayout.marginMm, 3.5);
    const startY =
      (verticalAlign === "top"
        ? Math.min(minTopMarginMm * pxPerMm, Math.max(0, (canvasHeight - gridHeight) / 2))
        : (canvasHeight - gridHeight) / 2) + calibShiftY;

    const toneFilter =
      colorMode === "bw"
        ? "grayscale(100%)"
        : colorMode === "bw-sharp"
        ? "grayscale(100%) contrast(116%) brightness(103%)"
        : "none";

    const calibScale = Math.max(0.95, Math.min(1.05, (printerCalib.scalePct || 100) / 100));
    ctx.save();
    if (Math.abs(calibScale - 1) > 0.0005) {
      ctx.translate(canvasWidth / 2, canvasHeight / 2);
      ctx.scale(calibScale, calibScale);
      ctx.translate(-canvasWidth / 2, -canvasHeight / 2);
    }

    let drawnCount = 0;
    for (let r = 0; r < pageLayout.rows; r++) {
      for (let c = 0; c < pageLayout.cols; c++) {
        if (drawnCount >= pageSlots.length) break;
        const slotUrl = pageSlots[drawnCount];
        const img = loadedMap.get(slotUrl);
        const x = startX + c * (photoWidthPx + gapPx);
        const y = startY + r * (photoHeightPx + gapPx);

        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, photoWidthPx, photoHeightPx);
        ctx.clip();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        if (img && img.naturalWidth > 0) {
          ctx.filter = toneFilter;
          drawImageCover(ctx, img, x, y, photoWidthPx, photoHeightPx, 0.5);
          ctx.filter = "none";
        }

        // Safe Zone only appears in Setup mode — Print Preview & Exports are 100% clean WYSIWYG output
        if (showSafeZone && mode === "setup") {
          const safeZoneMarginPx = 2.5 * pxPerMm;
          ctx.save();
          ctx.fillStyle = "rgba(239, 68, 68, 0.09)";
          ctx.strokeStyle = "rgba(249, 115, 22, 0.72)";
          ctx.lineWidth = 1.4;
          ctx.setLineDash([5, 4]);
          ctx.strokeRect(
            x + safeZoneMarginPx,
            y + safeZoneMarginPx,
            photoWidthPx - 2 * safeZoneMarginPx,
            photoHeightPx - 2 * safeZoneMarginPx
          );
          ctx.fillRect(x, y, photoWidthPx, safeZoneMarginPx);
          ctx.fillRect(x, y + photoHeightPx - safeZoneMarginPx, photoWidthPx, safeZoneMarginPx);
          ctx.fillRect(
            x,
            y + safeZoneMarginPx,
            safeZoneMarginPx,
            photoHeightPx - 2 * safeZoneMarginPx
          );
          ctx.fillRect(
            x + photoWidthPx - safeZoneMarginPx,
            y + safeZoneMarginPx,
            safeZoneMarginPx,
            photoHeightPx - 2 * safeZoneMarginPx
          );
          ctx.restore();
        }
        ctx.restore();

        if (borderPx > 0) {
          ctx.save();
          ctx.strokeStyle = borderColor;
          ctx.lineWidth = borderPx;
          ctx.strokeRect(x, y, photoWidthPx, photoHeightPx);
          ctx.restore();
        }

        drawnCount++;
      }
    }

    if (showCuttingLines) {
      ctx.save();
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = isHighResExport ? 1.5 : 1.1;
      ctx.setLineDash([6, 5]);
      const lineExt = 4 * pxPerMm;

      for (let c = 0; c < pageLayout.cols - 1; c++) {
        const gapCenterX = startX + (c + 1) * photoWidthPx + c * gapPx + gapPx / 2;
        ctx.beginPath();
        ctx.moveTo(gapCenterX, startY - lineExt);
        ctx.lineTo(gapCenterX, startY + gridHeight + lineExt);
        ctx.stroke();

        ctx.save();
        ctx.setLineDash([]);
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = isHighResExport ? 2.5 : 1.8;
        ctx.beginPath();
        ctx.moveTo(gapCenterX, startY - lineExt);
        ctx.lineTo(gapCenterX, startY);
        ctx.moveTo(gapCenterX, startY + gridHeight);
        ctx.lineTo(gapCenterX, startY + gridHeight + lineExt);
        ctx.stroke();
        ctx.restore();
      }

      for (let r = 0; r < pageLayout.rows - 1; r++) {
        const gapCenterY = startY + (r + 1) * photoHeightPx + r * gapPx + gapPx / 2;
        ctx.beginPath();
        ctx.moveTo(startX - lineExt, gapCenterY);
        ctx.lineTo(startX + gridWidth + lineExt, gapCenterY);
        ctx.stroke();

        ctx.save();
        ctx.setLineDash([]);
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = isHighResExport ? 2.5 : 1.8;
        ctx.beginPath();
        ctx.moveTo(startX - lineExt, gapCenterY);
        ctx.lineTo(startX, gapCenterY);
        ctx.moveTo(startX + gridWidth, gapCenterY);
        ctx.lineTo(startX + gridWidth + lineExt, gapCenterY);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.setLineDash([]);
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = isHighResExport ? 2.5 : 1.8;
      [startX, startX + gridWidth].forEach((bx) => {
        ctx.beginPath();
        ctx.moveTo(bx, startY - lineExt);
        ctx.lineTo(bx, startY);
        ctx.moveTo(bx, startY + gridHeight);
        ctx.lineTo(bx, startY + gridHeight + lineExt);
        ctx.stroke();
      });
      [startY, startY + gridHeight].forEach((by) => {
        ctx.beginPath();
        ctx.moveTo(startX - lineExt, by);
        ctx.lineTo(startX, by);
        ctx.moveTo(startX + gridWidth, by);
        ctx.lineTo(startX + gridWidth + lineExt, by);
        ctx.stroke();
      });
      ctx.restore();
      ctx.restore();
    }

    ctx.restore();
    return canvas;
  };

  const handleDownloadPng = async () => {
    if (totalRequestedPhotos === 0) {
      setStatusNotice("Please set at least 1 copy before exporting.");
      return;
    }
    setIsGenerating(true);
    setStatusNotice(null);
    try {
      const exportCanvas = await drawSheetOnCanvas({ mode: "export", pageIndex: safePageIndex });
      if (exportCanvas) {
        const url = exportCanvas.toDataURL("image/png");
        const link = document.createElement("a");
        const pageSuffix = totalSheets > 1 ? `_Sheet${safePageIndex + 1}of${totalSheets}` : "";
        const toneSuffix = colorMode !== "color" ? "_BW" : "";
        link.download = `PassportSheet_${sheetSize.id.toUpperCase()}_${pageSlotUrls.length}photos${pageSuffix}${toneSuffix}_300DPI.png`;
        link.href = url;
        link.click();
      }
    } catch (err) {
      console.error(err);
      setStatusNotice("PNG export failed. Please try again.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (totalRequestedPhotos === 0) {
      setStatusNotice("Please set at least 1 copy before exporting.");
      return;
    }
    setIsGenerating(true);
    setStatusNotice(null);
    try {
      const pdfDoc = await PDFDocument.create();
      const ptPerMm = 72 / 25.4;
      const pageW = paperDetails.widthMm * ptPerMm;
      const pageH = paperDetails.heightMm * ptPerMm;

      for (let p = 0; p < totalSheets; p++) {
        const exportCanvas = await drawSheetOnCanvas({ mode: "export", pageIndex: p });
        if (!exportCanvas) continue;
        const jpegUrl = exportCanvas.toDataURL("image/jpeg", 0.96);
        const base64 = jpegUrl.split(",")[1];
        const imgBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const page = pdfDoc.addPage([pageW, pageH]);
        const embedded = await pdfDoc.embedJpg(imgBytes);
        page.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
      }

      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const pagesTag = totalSheets > 1 ? `_${totalSheets}sheets` : "";
      const toneSuffix = colorMode !== "color" ? "_BW" : "";
      const filename = `PassportSheet_${sheetSize.id.toUpperCase()}_${totalRequestedPhotos}photos${pagesTag}${toneSuffix}_PrintReady.pdf`;
      link.download = filename;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      void saveReprintJob({
        category: "passport-sheet",
        title: `Passport Sheet (${totalRequestedPhotos} photos)`,
        subtitle: `${paperDetails.shortName} · ${totalSheets} ${totalSheets === 1 ? "page" : "pages"}`,
        filename,
        mimeType: "application/pdf",
        blob,
      });
    } catch (err) {
      console.error("Print-ready PDF export failed:", err);
      setStatusNotice("PDF export failed. Please try PNG download.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handlePrint = async () => {
    if (totalRequestedPhotos === 0) {
      setStatusNotice("Please set at least 1 copy before printing.");
      return;
    }
    setIsGenerating(true);
    setStatusNotice(null);
    try {
      const pageUrls: string[] = [];
      for (let p = 0; p < totalSheets; p++) {
        const exportCanvas = await drawSheetOnCanvas({ mode: "export", pageIndex: p });
        if (exportCanvas) {
          pageUrls.push(exportCanvas.toDataURL("image/png"));
        }
      }
      if (pageUrls.length === 0) return;

      const safeW = Number(paperDetails.widthMm) || 148;
      const safeH = Number(paperDetails.heightMm) || 105;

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
        document.body.removeChild(iframe);
        setStatusNotice(
          "Direct print is restricted by your browser. Download the Print-Ready PDF to print at 100% scale."
        );
        setIsGenerating(false);
        return;
      }

      doc.head.replaceChildren();
      doc.body.replaceChildren();

      const titleEl = doc.createElement("title");
      titleEl.textContent = "Print Passport Photos";
      doc.head.appendChild(titleEl);

      const styleEl = doc.createElement("style");
      styleEl.textContent = `
        @page { size: ${safeW}mm ${safeH}mm; margin: 0; }
        html, body { margin: 0; padding: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .sheet-page { width: ${safeW}mm; height: ${safeH}mm; page-break-after: always; break-after: page; overflow: hidden; }
        .sheet-page:last-child { page-break-after: auto; break-after: auto; }
        .sheet-page img { display: block; width: ${safeW}mm; height: ${safeH}mm; object-fit: contain; }
      `;
      doc.head.appendChild(styleEl);

      const imgElements: HTMLImageElement[] = [];
      pageUrls.forEach((imgUrl, idx) => {
        const wrapper = doc.createElement("div");
        wrapper.className = "sheet-page";
        const imgEl = doc.createElement("img");
        imgEl.alt = `Passport photo print sheet ${idx + 1}`;
        imgEl.src = imgUrl;
        wrapper.appendChild(imgEl);
        doc.body.appendChild(wrapper);
        imgElements.push(imgEl);
      });

      const waitImages = Promise.all(
        imgElements.map((imgEl) =>
          imgEl.complete
            ? Promise.resolve()
            : new Promise<void>((res) => {
                imgEl.onload = () => res();
                imgEl.onerror = () => res();
              })
        )
      );

      await waitImages;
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
          setStatusNotice("Could not launch print dialog. Use Print-Ready PDF download instead.");
          cleanup();
        }
      }, 120);
    } catch (err) {
      console.error(err);
      setStatusNotice("Could not prepare print sheet. Try Download Print-Ready PDF.");
    } finally {
      setIsGenerating(false);
    }
  };

  const singlePhotoItem = resolvedPhotos.length === 1 ? resolvedPhotos[0] : null;
  const quickCounts = Array.from(
    new Set([4, 6, 8, 12, maxAllowedPhotos].filter((n) => n <= maxAllowedPhotos))
  ).slice(0, 4);

  const cyclePreviewZoom = (dir: -1 | 1) => {
    const steps: PreviewZoomMode[] = ["fit", 75, 100, 125];
    const idx = steps.indexOf(previewZoom);
    const nextIdx = Math.max(0, Math.min(steps.length - 1, idx + dir));
    setPreviewZoom(steps[nextIdx]);
  };

  const modeSwitcher = (
    <div className="inline-flex p-0.5 bg-slate-100 dark:bg-zinc-950 rounded-lg border border-slate-200 dark:border-zinc-800">
      <button
        type="button"
        onClick={() => setExportMode("sheet")}
        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          exportMode === "sheet"
            ? "bg-amber-600 text-white shadow-xs"
            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
        }`}
      >
        <Grid className="w-3 h-3" />
        <span>Sheet Setup</span>
      </button>
      <button
        type="button"
        onClick={() => setExportMode("preview")}
        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          exportMode === "preview"
            ? "bg-emerald-600 text-white shadow-xs"
            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
        }`}
      >
        <Eye className="w-3 h-3" />
        <span>Print Preview</span>
      </button>
      <button
        type="button"
        onClick={() => setExportMode("single")}
        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          exportMode === "single"
            ? "bg-amber-600 text-white shadow-xs"
            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
        }`}
      >
        <FileImage className="w-3 h-3" />
        <span>Single Photo &amp; KB</span>
      </button>
    </div>
  );

  if (exportMode === "single") {
    return (
      <div id="print-layout-component" className="w-full lg:h-full">
        <SinglePhotoExport
          processedImage={processedImage}
          headerSwitcher={modeSwitcher}
          onBackToFilters={onBackToFilters}
          dopStripEnabled={dopStripEnabled}
          onRequestEnableDopStrip={onRequestEnableDopStrip}
        />
      </div>
    );
  }

  const remainingOnLastSheet =
    totalRequestedPhotos === 0
      ? maxAllowedPhotos
      : totalRequestedPhotos % maxAllowedPhotos === 0
      ? 0
      : maxAllowedPhotos - (totalRequestedPhotos % maxAllowedPhotos);

  // =========================================================================
  // DEDICATED FULL-STAGE PRINT PREVIEW MODE (100% WYSIWYG 300-DPI PROOFING)
  // =========================================================================
  if (exportMode === "preview") {
    const zoomWidthPx =
      previewZoom === "fit"
        ? undefined
        : Math.round(paperDetails.widthMm * 3.2 * (previewZoom / 100));

    return (
      <div
        id="print-layout-component"
        className="w-full lg:h-full lg:min-h-0 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex flex-col"
      >
        {/* Top Proofing Toolbar: Mode Switcher + Quick Paper/Orient/Align/Tone + Zoom */}
        <div className="px-3.5 py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white dark:bg-zinc-900">
          <div className="flex items-center gap-2 flex-wrap">
            {modeSwitcher}

            {/* Quick Paper Selector */}
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
              {SHEET_SIZES.map((sheet) => {
                const active = sheetSize.id === sheet.id;
                return (
                  <button
                    key={sheet.id}
                    type="button"
                    onClick={() => onChangeConfig({ sheetSize: sheet })}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                        : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                    }`}
                  >
                    {SHEET_COMPACT_LABELS[sheet.id] || sheet.name}
                  </button>
                );
              })}
            </div>

            {/* Orientation Toggle */}
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
              {(["portrait", "landscape"] as const).map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => setOrientation(o)}
                  className={`px-2 py-1 rounded-md capitalize cursor-pointer transition-colors ${
                    orientation === o
                      ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                      : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                  }`}
                >
                  {o === "portrait" ? "Portrait" : "Landscape"}
                </button>
              ))}
            </div>

            {/* Placement Toggle (Top saves paper on A4!) */}
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setVerticalAlign("top")}
                className={`px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer transition-colors ${
                  verticalAlign === "top"
                    ? "bg-amber-600 text-white shadow-xs"
                    : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                }`}
                title="Align photos at top of sheet to save lower half of photo paper"
              >
                <AlignVerticalJustifyStart className="w-3 h-3" />
                <span>Top</span>
              </button>
              <button
                type="button"
                onClick={() => setVerticalAlign("center")}
                className={`px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer transition-colors ${
                  verticalAlign === "center"
                    ? "bg-amber-600 text-white shadow-xs"
                    : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                }`}
                title="Center photos on the sheet"
              >
                <AlignVerticalJustifyCenter className="w-3 h-3" />
                <span>Center</span>
              </button>
            </div>

            {/* Color / B&W Toggle */}
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
              {(
                [
                  { id: "color", label: "Color" },
                  { id: "bw", label: "B&W" },
                  { id: "bw-sharp", label: "B&W+" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setColorMode(m.id)}
                  className={`px-2 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                    colorMode === m.id
                      ? m.id === "color"
                        ? "bg-amber-600 text-white shadow-xs"
                        : "bg-slate-800 dark:bg-zinc-200 text-white dark:text-zinc-900 shadow-xs"
                      : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Cut Marks Quick Toggle */}
            <button
              type="button"
              onClick={() => onChangeConfig({ showCuttingLines: !showCuttingLines })}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                showCuttingLines
                  ? "border-amber-500/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
                  : "border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-800"
              }`}
            >
              <Scissors className="w-3 h-3" />
              <span>Cut Marks {showCuttingLines ? "ON" : "OFF"}</span>
            </button>
          </div>

          {/* Right: Multi-Sheet Switcher + Zoom Controls */}
          <div className="flex items-center gap-2">
            {totalSheets > 1 && (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                <button
                  type="button"
                  disabled={safePageIndex <= 0}
                  onClick={() => setActivePageIndex((p) => Math.max(0, p - 1))}
                  className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                  aria-label="Previous sheet"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-1 font-semibold text-slate-700 dark:text-zinc-200">
                  Sheet {safePageIndex + 1}/{totalSheets}
                </span>
                <button
                  type="button"
                  disabled={safePageIndex >= totalSheets - 1}
                  onClick={() => setActivePageIndex((p) => Math.min(totalSheets - 1, p + 1))}
                  className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                  aria-label="Next sheet"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
              <button
                type="button"
                onClick={() => cyclePreviewZoom(-1)}
                disabled={previewZoom === "fit"}
                className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                title="Zoom Out"
                aria-label="Zoom out preview"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewZoom("fit")}
                className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                  previewZoom === "fit"
                    ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                    : "text-slate-500 dark:text-zinc-400"
                }`}
                title="Fit full sheet in viewport"
              >
                {previewZoom === "fit" ? "Fit" : `${previewZoom}%`}
              </button>
              <button
                type="button"
                onClick={() => cyclePreviewZoom(1)}
                disabled={previewZoom === 125}
                className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                title="Zoom In"
                aria-label="Zoom in preview"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <PrinterCalibrationControl compact align="right" />
          </div>
        </div>

        {/* Print Proofing Paper Viewport */}
        <div className="flex-1 min-h-[380px] overflow-auto bg-slate-200/80 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] p-4 sm:p-6 flex flex-col items-center">
          {/* Paper Spec Header right above the physical sheet */}
          <div className="w-full max-w-4xl flex flex-wrap items-center justify-between gap-2 mb-2.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-zinc-400">
            <div className="flex items-center gap-2 font-sans font-semibold text-slate-700 dark:text-zinc-200">
              <span>{paperDetails.name}</span>
              <span className="font-mono text-slate-500 dark:text-zinc-400 font-normal">
                ({paperDetails.widthMm} × {paperDetails.heightMm} mm)
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span>
                Photo: {photoW}×{photoH} mm
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Grid {layout.cols}×{layout.rows}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                {totalRequestedPhotos} Photos
                {resolvedPhotos.length > 1 ? ` (${resolvedPhotos.length} sets)` : ""} · 300 DPI
              </span>
            </div>
          </div>

          {/* Crisp Physical White Sheet Canvas */}
          <div className="flex-1 w-full flex items-center justify-center min-h-0">
            <div className="bg-white rounded-sm shadow-[0_24px_64px_-16px_rgba(15,23,42,0.38)] dark:shadow-[0_28px_72px_-16px_rgba(0,0,0,0.95)] ring-1 ring-slate-900/15 dark:ring-white/15 overflow-hidden">
              <canvas
                ref={fullPreviewCanvasRef}
                style={zoomWidthPx ? { width: `${zoomWidthPx}px`, height: "auto" } : undefined}
                className={
                  previewZoom === "fit"
                    ? "block bg-white max-h-[calc(100vh-255px)] max-w-full w-auto h-auto object-contain"
                    : "block bg-white max-w-none"
                }
              />
            </div>
          </div>
        </div>

        {/* Pinned Print Preview Footer: Scale Tip + Direct Print / PDF / PNG */}
        <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 shrink-0 space-y-2">
          {statusNotice && (
            <div className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 font-medium">
              {statusNotice}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400 min-w-0">
              <button
                type="button"
                onClick={() => setExportMode("sheet")}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Edit Sheet</span>
              </button>
              <span className="truncate hidden md:inline">
                Tip: Printer dialog me Scale <strong className="text-slate-700 dark:text-zinc-200">100% (Actual Size)</strong> aur Margins <strong className="text-slate-700 dark:text-zinc-200">None</strong> rakhen for exact {photoW}×{photoH} mm print.
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handleDownloadPng}
                className="py-2 px-3.5 border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>{totalSheets > 1 ? `Sheet ${safePageIndex + 1} PNG` : "300 DPI PNG"}</span>
              </button>

              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handleDownloadPdf}
                className="py-2 px-3.5 bg-amber-600 hover:bg-amber-500 text-white font-semibold rounded-xl text-xs shadow-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isGenerating
                    ? "Preparing..."
                    : totalSheets > 1
                    ? `Download ${totalSheets}-Page PDF`
                    : "Download PDF"}
                </span>
              </button>

              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handlePrint}
                className="py-2 px-4 bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>{totalSheets > 1 ? `Print ${totalSheets} Sheets` : "Print Now"}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // SHEET SETUP MODE (COMPACT 2-COLUMN WORKBENCH)
  // =========================================================================
  return (
    <div
      id="print-layout-component"
      className="flex flex-col lg:flex-row gap-3 w-full lg:h-full lg:min-h-0"
    >
      {/* Hidden multi-file input for instant multi-photo adding */}
      <input
        ref={quickAddInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleQuickAddFiles}
        className="hidden"
      />

      {/* LEFT COMPACT CONTROLS SIDEBAR */}
      <div className="lg:w-[350px] xl:w-[372px] shrink-0 lg:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex flex-col overflow-hidden">
        <div className="p-3.5 space-y-3 flex-1 overflow-y-auto">
          {/* 1. Compact Paper Sheet Size + Orientation */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-zinc-300">
                Paper Sheet / पेपर
              </span>
              <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-zinc-400">
                {paperDetails.widthMm}×{paperDetails.heightMm} mm
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {SHEET_SIZES.map((sheet) => {
                const active = sheetSize.id === sheet.id;
                return (
                  <button
                    key={sheet.id}
                    type="button"
                    onClick={() => onChangeConfig({ sheetSize: sheet })}
                    className={`py-1.5 px-1.5 rounded-lg border text-center text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? "border-amber-600 bg-amber-50/90 dark:bg-amber-950/35 text-amber-900 dark:text-amber-300"
                        : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/60 hover:border-slate-300 dark:hover:border-zinc-700 text-slate-700 dark:text-zinc-300"
                    }`}
                  >
                    {SHEET_COMPACT_LABELS[sheet.id] || sheet.name}
                  </button>
                );
              })}
            </div>

            {/* Orientation + Vertical Alignment Row */}
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <div className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[10px] font-semibold">
                <button
                  type="button"
                  onClick={() => setOrientation("portrait")}
                  className={`py-1 rounded-md cursor-pointer transition-colors ${
                    orientation === "portrait"
                      ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                      : "text-slate-500 dark:text-zinc-400"
                  }`}
                >
                  Portrait
                </button>
                <button
                  type="button"
                  onClick={() => setOrientation("landscape")}
                  className={`py-1 rounded-md cursor-pointer transition-colors ${
                    orientation === "landscape"
                      ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                      : "text-slate-500 dark:text-zinc-400"
                  }`}
                >
                  Landscape
                </button>
              </div>

              <div className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[10px] font-semibold">
                <button
                  type="button"
                  onClick={() => setVerticalAlign("top")}
                  className={`py-1 rounded-md cursor-pointer transition-colors ${
                    verticalAlign === "top"
                      ? "bg-amber-600 text-white shadow-xs"
                      : "text-slate-500 dark:text-zinc-400"
                  }`}
                  title="Pack rows at the top of the sheet to save paper"
                >
                  Top Save
                </button>
                <button
                  type="button"
                  onClick={() => setVerticalAlign("center")}
                  className={`py-1 rounded-md cursor-pointer transition-colors ${
                    verticalAlign === "center"
                      ? "bg-amber-600 text-white shadow-xs"
                      : "text-slate-500 dark:text-zinc-400"
                  }`}
                  title="Center photo grid on the sheet"
                >
                  Center
                </button>
              </div>
            </div>

            {sheetSize.id === "custom" && (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <div>
                  <label className="text-[10px] text-slate-500 dark:text-zinc-400 block mb-0.5">
                    Width (mm)
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={420}
                    value={customSheetSize.widthMm}
                    onChange={(e) =>
                      onChangeConfig({
                        customSheetSize: { ...customSheetSize, widthMm: Number(e.target.value) },
                      })
                    }
                    className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-500 dark:text-zinc-400 block mb-0.5">
                    Height (mm)
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={594}
                    value={customSheetSize.heightMm}
                    onChange={(e) =>
                      onChangeConfig({
                        customSheetSize: { ...customSheetSize, heightMm: Number(e.target.value) },
                      })
                    }
                    className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 2. Multi-Photo Sheet Mix & Manual Copies */}
          <div className="space-y-2 pt-2.5 border-t border-slate-100 dark:border-zinc-800">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Sheet Photos / मल्टी फोटो</span>
              </span>
              <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                {totalRequestedPhotos} / {maxAllowedPhotos}
                {totalSheets > 1 ? ` (${totalSheets}p)` : ""}
              </span>
            </div>

            {/* Per-Photo Manual Copy List */}
            <div className="space-y-1.5 max-h-[192px] overflow-y-auto pr-0.5">
              {resolvedPhotos.map((item, idx) => {
                const isLive = item.id === activeSheetPhotoId;
                return (
                  <div
                    key={item.id}
                    className={`flex items-center gap-1.5 p-1.5 rounded-xl border transition-colors ${
                      isLive
                        ? "border-amber-500/70 bg-amber-50/50 dark:bg-amber-950/20"
                        : "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/60"
                    }`}
                  >
                    {/* Reorder Up/Down when multiple photos */}
                    {resolvedPhotos.length > 1 && (
                      <div className="flex flex-col gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveSheetPhoto(idx, -1)}
                          className="w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 disabled:opacity-20 cursor-pointer"
                          title="Move up on sheet"
                          aria-label={`Move ${item.label} up`}
                        >
                          <ChevronUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === resolvedPhotos.length - 1}
                          onClick={() => moveSheetPhoto(idx, 1)}
                          className="w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 disabled:opacity-20 cursor-pointer"
                          title="Move down on sheet"
                          aria-label={`Move ${item.label} down`}
                        >
                          <ChevronDown className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    {/* Crisp Passport Thumbnail */}
                    <div className="w-8 h-10 rounded-md overflow-hidden border border-slate-200 dark:border-zinc-700 bg-white shrink-0">
                      {item.dataUrl && (
                        <img
                          src={item.dataUrl}
                          alt={item.label}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>

                    {/* Label + Edit trigger */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100 truncate">
                          {item.label || makePhotoLabel(idx)}
                        </span>
                        {isLive && (
                          <span className="text-[9px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <button
                          type="button"
                          onClick={() => onEditSheetPhoto(item.id)}
                          className="text-[10px] font-semibold text-slate-500 hover:text-amber-600 dark:text-zinc-400 dark:hover:text-amber-400 inline-flex items-center gap-1 cursor-pointer transition-colors"
                          title="Crop, remove background, or color-adjust this photo in Studio"
                        >
                          <SlidersHorizontal className="w-2.5 h-2.5" />
                          <span>{isLive ? "Edit Crop/BG" : "Edit Photo"}</span>
                        </button>
                      </div>
                    </div>

                    {/* Manual Copy Count Stepper + Direct Number Input */}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPhotoCopies(item.id, item.copies - 1)}
                        className="w-6 h-6 flex items-center justify-center bg-white hover:bg-slate-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700 cursor-pointer"
                        title="Decrease copies"
                        aria-label={`Decrease copies for ${item.label}`}
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={99}
                        value={item.copies}
                        onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          setPhotoCopies(item.id, Number.isNaN(parsed) ? 0 : parsed);
                        }}
                        className="w-9 h-6 text-center text-xs font-mono tabular-nums font-bold rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 focus:outline-none focus:border-amber-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        aria-label={`Copies for ${item.label}`}
                      />
                      <button
                        type="button"
                        onClick={() => setPhotoCopies(item.id, item.copies + 1)}
                        className="w-6 h-6 flex items-center justify-center bg-white hover:bg-slate-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700 cursor-pointer"
                        title="Increase copies"
                        aria-label={`Increase copies for ${item.label}`}
                      >
                        <Plus className="w-3 h-3" />
                      </button>

                      {resolvedPhotos.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onRemoveSheetPhoto(item.id)}
                          className="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-red-600 dark:text-zinc-500 dark:hover:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer transition-colors"
                          title={`Remove ${item.label}`}
                          aria-label={`Remove ${item.label}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Single-photo convenience slider & presets */}
            {singlePhotoItem && (
              <div className="space-y-1.5 pt-0.5">
                <input
                  type="range"
                  min="1"
                  max={maxAllowedPhotos}
                  value={Math.min(Math.max(1, singlePhotoItem.copies), maxAllowedPhotos)}
                  onChange={(e) => setPhotoCopies(singlePhotoItem.id, parseInt(e.target.value, 10))}
                  className="w-full h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                />
                {quickCounts.length > 1 && (
                  <div className="flex items-center gap-1">
                    {quickCounts.map((countVal) => {
                      const isSelected = singlePhotoItem.copies === countVal;
                      return (
                        <button
                          key={countVal}
                          type="button"
                          onClick={() => setPhotoCopies(singlePhotoItem.id, countVal)}
                          className={`flex-1 py-1 rounded-md text-[10px] font-mono tabular-nums font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                            isSelected
                              ? "border-amber-600 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
                              : "border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-800"
                          }`}
                        >
                          {countVal === maxAllowedPhotos ? `Max (${countVal})` : `${countVal} pcs`}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Add More Photos Action Row */}
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <button
                type="button"
                disabled={isAddingPhotos}
                onClick={() => quickAddInputRef.current?.click()}
                className="py-1.5 px-2.5 rounded-xl border border-amber-500/60 bg-amber-50/70 hover:bg-amber-100/80 dark:bg-amber-950/30 dark:hover:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                title="Select 1 or more photos to add directly onto this sheet"
              >
                <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                <span>{isAddingPhotos ? "Adding..." : "+ Add Photos"}</span>
              </button>
              <button
                type="button"
                onClick={onSaveCurrentAndAddNext}
                className="py-1.5 px-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                title="Upload next person's photo with full Crop & Background Removal first"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>+ Edit Next</span>
              </button>
            </div>

            {/* Multi-photo quick distribution helpers */}
            {resolvedPhotos.length > 1 && (
              <div className="flex items-center justify-between gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={handleEqualSplit}
                  className="flex-1 py-1 px-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-slate-50 dark:hover:bg-zinc-800 text-[10px] font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors whitespace-nowrap"
                  title="Split 1 full sheet equally across all photos"
                >
                  Equal Split ({maxAllowedPhotos})
                </button>
                <button
                  type="button"
                  disabled={remainingOnLastSheet === 0}
                  onClick={handleFillCurrentSheet}
                  className="flex-1 py-1 px-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-slate-50 dark:hover:bg-zinc-800 text-[10px] font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors disabled:opacity-40 whitespace-nowrap"
                  title="Fill remaining empty slots on the current sheet"
                >
                  {remainingOnLastSheet > 0 ? `Fill +${remainingOnLastSheet} Empty` : "Sheet Full"}
                </button>
              </div>
            )}

            {(sheetSize.id === "a6" || sheetSize.id === "4x6") &&
              totalRequestedPhotos === 8 &&
              totalSheets === 1 && (
                <p className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1">
                  <Check className="w-3 h-3 shrink-0" />
                  Optimal 4×2 grid (8 photos) fitted on 1 sheet.
                </p>
              )}
          </div>

          {/* 3. Print Tone (Color / Black & White) */}
          <div className="space-y-1.5 pt-2.5 border-t border-slate-100 dark:border-zinc-800">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300 block">
              Print Color / रंग
            </span>
            <div className="grid grid-cols-3 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[10.5px] font-semibold">
              {(
                [
                  { id: "color", label: "Color" },
                  { id: "bw", label: "Black & White" },
                  { id: "bw-sharp", label: "B&W Sharp" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setColorMode(m.id)}
                  className={`py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                    colorMode === m.id
                      ? m.id === "color"
                        ? "bg-amber-600 text-white shadow-xs"
                        : "bg-slate-800 dark:bg-zinc-200 text-white dark:text-zinc-900 shadow-xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* 4. Border + Color Swatches */}
          <div className="space-y-2 pt-2.5 border-t border-slate-100 dark:border-zinc-800">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-zinc-300">
                Outline Border / बॉर्डर
              </span>
              <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                {borderWidthPx}px
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onChangeConfig({ borderWidthPx: Math.max(0, borderWidthPx - 1) })}
                className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="range"
                min="0"
                max="8"
                value={borderWidthPx}
                onChange={(e) => onChangeConfig({ borderWidthPx: parseInt(e.target.value, 10) })}
                className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
              />
              <button
                type="button"
                onClick={() => onChangeConfig({ borderWidthPx: Math.min(8, borderWidthPx + 1) })}
                className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400">
                Border Color
              </span>
              <div className="flex items-center gap-2">
                {BORDER_COLOR_OPTIONS.map((opt) => (
                  <button
                    key={opt.hex}
                    type="button"
                    onClick={() => onChangeConfig({ borderColor: opt.hex })}
                    className={`w-4 h-4 rounded-full border border-slate-300 dark:border-zinc-600 cursor-pointer transition-transform ${
                      opt.swatchClass
                    } ${
                      borderColor === opt.hex
                        ? "ring-2 ring-amber-500 ring-offset-1 ring-offset-white dark:ring-offset-zinc-900 scale-110"
                        : "opacity-80 hover:scale-105"
                    }`}
                    title={opt.label}
                    aria-label={`Border color ${opt.label}`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* 5. Spacing Gap */}
          <div className="space-y-1.5 pt-2.5 border-t border-slate-100 dark:border-zinc-800">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-zinc-300">
                Spacing Gap / दूरी
              </span>
              <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                {layout.actualGapMm} mm
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onChangeConfig({
                    gapMm: Math.max(0, Number((Math.min(gapMm, maxGapForSheet) - gapStep).toFixed(1))),
                  })
                }
                className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="range"
                min="0"
                max={maxGapForSheet}
                step={gapStep}
                value={Math.min(gapMm, maxGapForSheet)}
                onChange={(e) => onChangeConfig({ gapMm: parseFloat(e.target.value) })}
                className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
              />
              <button
                type="button"
                onClick={() =>
                  onChangeConfig({
                    gapMm: Math.min(maxGapForSheet, Number((Math.min(gapMm, maxGapForSheet) + gapStep).toFixed(1))),
                  })
                }
                className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* 6. Compact 2-Column Print Guides */}
          <div className="grid grid-cols-2 gap-1.5 pt-2.5 border-t border-slate-100 dark:border-zinc-800">
            <label className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showCuttingLines}
                onChange={(e) => onChangeConfig({ showCuttingLines: e.target.checked })}
                className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
              />
              <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1 whitespace-nowrap truncate">
                <Scissors className="w-3 h-3 text-slate-400 shrink-0" />
                Cut Marks
              </span>
            </label>

            <label className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showSafeZone}
                onChange={(e) => setShowSafeZone(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
              />
              <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1 whitespace-nowrap truncate">
                <Eye className="w-3 h-3 text-slate-400 shrink-0" />
                Safe Zone
              </span>
            </label>
          </div>

          {/* 7. Pre-Print Quality Indicator & EXIF Readiness Summary */}
          {photoMetadata && (
            <div className="pt-2.5 border-t border-slate-100 dark:border-zinc-800">
              <PhotoMetadataPanel
                metadata={photoMetadata}
                intendedWidthMm={photoW}
                intendedHeightMm={photoH}
                intendedSizeLabel={`${selectedSize.name} (${photoW}×${photoH} mm)`}
                cropScalePct={cropScale}
                variant="inline-print"
                onApplyOptimalSize={onApplyOptimalSize}
              />
            </div>
          )}
        </div>

        {/* Pinned Bottom Back Action */}
        {onBackToFilters && (
          <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900 shrink-0">
            <button
              type="button"
              onClick={onBackToFilters}
              className="w-full py-2 px-3 border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 text-slate-700 dark:text-zinc-300"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Color Adjust</span>
            </button>
          </div>
        )}
      </div>

      {/* RIGHT DOMINANT PRINT CANVAS STAGE */}
      <div className="flex-1 min-w-0 lg:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex flex-col">
        {/* Stage Header Bar with Mode Switcher + Sheet Specs + Multi-Page Switcher */}
        <div className="px-4 py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0 min-h-[44px]">
          <div className="flex items-center gap-2 flex-wrap">
            {modeSwitcher}
            {totalSheets > 1 && (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                <button
                  type="button"
                  disabled={safePageIndex <= 0}
                  onClick={() => setActivePageIndex((p) => Math.max(0, p - 1))}
                  className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                  aria-label="Previous sheet"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-1 font-semibold text-slate-700 dark:text-zinc-200">
                  Sheet {safePageIndex + 1} / {totalSheets}
                </span>
                <button
                  type="button"
                  disabled={safePageIndex >= totalSheets - 1}
                  onClick={() => setActivePageIndex((p) => Math.min(totalSheets - 1, p + 1))}
                  className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                  aria-label="Next sheet"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums whitespace-nowrap">
            <span>
              {paperDetails.name} ({paperDetails.widthMm}×{paperDetails.heightMm} mm)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Grid {layout.cols}×{layout.rows}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-700 dark:text-amber-400 font-bold">
              {totalRequestedPhotos} Photos
              {resolvedPhotos.length > 1 ? ` (${resolvedPhotos.length} sets)` : ""}
            </span>
          </div>
        </div>

        {/* Large Studio Drafting-Mat Viewport */}
        <div className="flex-1 min-h-[340px] flex items-center justify-center p-4 sm:p-6 bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] overflow-hidden">
          <div className="bg-white rounded-sm shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] ring-1 ring-slate-900/12 dark:ring-white/12 overflow-hidden max-w-full max-h-full flex items-center justify-center">
            <canvas
              ref={previewCanvasRef}
              className="block bg-white max-h-[calc(100vh-235px)] max-w-full w-auto h-auto object-contain"
            />
          </div>
        </div>

        {/* Pinned Bottom Export Action Bar */}
        <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 shrink-0 space-y-2">
          {printQuality?.level === "low" && (
            <div
              role="alert"
              className="px-3 py-2 rounded-xl bg-red-50/90 dark:bg-red-950/35 border border-red-200 dark:border-red-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-red-800 dark:text-red-300"
            >
              <div className="flex items-start gap-2 min-w-0">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                <div className="leading-snug">
                  <span className="font-bold">Low-Resolution Print Warning:</span>{" "}
                  Effective print density is{" "}
                  <span className="font-mono tabular-nums font-bold">
                    {printQuality.effectiveDpi} DPI
                  </span>{" "}
                  for{" "}
                  <span className="font-mono tabular-nums">
                    {photoW}×{photoH} mm
                  </span>
                  . Optimal sharp print size is up to{" "}
                  <span className="font-mono tabular-nums font-bold">
                    {printQuality.optimal300WidthMm}×{printQuality.optimal300HeightMm} mm
                  </span>{" "}
                  (300 DPI).
                </div>
              </div>
              {onApplyOptimalSize &&
                (printQuality.optimal300WidthMm < photoW ||
                  printQuality.optimal300HeightMm < photoH) && (
                  <button
                    type="button"
                    onClick={() => {
                      const preset = printQuality.suggestedPassportPreset;
                      const usePreset =
                        preset && preset.widthMm * preset.heightMm < photoW * photoH
                          ? preset
                          : null;
                      if (usePreset) {
                        onApplyOptimalSize({
                          preset: usePreset,
                          widthMm: usePreset.widthMm,
                          heightMm: usePreset.heightMm,
                        });
                      } else {
                        onApplyOptimalSize({
                          preset: null,
                          widthMm: Math.max(15, printQuality.optimal300WidthMm),
                          heightMm: Math.max(15, printQuality.optimal300HeightMm),
                        });
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-red-300 dark:border-red-800/70 hover:bg-red-100/60 dark:hover:bg-red-950/60 text-red-700 dark:text-red-300 font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    Use Optimal Size
                  </button>
                )}
            </div>
          )}

          {statusNotice && (
            <div className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 font-medium">
              {statusNotice}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <button
              type="button"
              disabled={isGenerating || totalRequestedPhotos === 0}
              onClick={handleDownloadPdf}
              className="flex-1 py-2.5 px-4 bg-amber-600 hover:bg-amber-500 active:scale-[0.99] text-white font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 whitespace-nowrap"
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>
                {isGenerating
                  ? "Generating 300 DPI Sheet..."
                  : totalSheets > 1
                  ? `Download ${totalSheets}-Page Print PDF (Exact mm)`
                  : "Download Print-Ready PDF (Exact mm Scale)"}
              </span>
            </button>

            <button
              type="button"
              disabled={totalRequestedPhotos === 0}
              onClick={() => setExportMode("preview")}
              className="py-2.5 px-3.5 border border-emerald-500/60 bg-emerald-50/70 hover:bg-emerald-100/80 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Maximize2 className="w-3.5 h-3.5 shrink-0" />
              <span>Print Preview</span>
            </button>

            <button
              type="button"
              disabled={isGenerating || totalRequestedPhotos === 0}
              onClick={handleDownloadPng}
              className="py-2.5 px-3.5 border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{totalSheets > 1 ? `Sheet ${safePageIndex + 1} PNG` : "300 DPI PNG"}</span>
            </button>

            <button
              type="button"
              disabled={isGenerating || totalRequestedPhotos === 0}
              onClick={handlePrint}
              className="py-2.5 px-3.5 border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>{totalSheets > 1 ? `Print ${totalSheets} Sheets` : "Print Sheet"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

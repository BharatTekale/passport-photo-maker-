/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useEffect, useState, useMemo, useCallback } from "react";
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
import { useRegisterStudioHistory } from "../utils/studioUndoBus";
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
  Share2,
  Store,
} from "lucide-react";
import { shareOrDownloadDataUrl } from "../utils/shareOutput";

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
  onBackToCrop?: () => void;
  dopStripEnabled?: boolean;
  onRequestEnableDopStrip?: () => void;
  mobileToolsOpen?: boolean;
  onSetMobileToolsOpen?: (open: boolean) => void;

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
  cellWidthMm: number;
  cellHeightMm: number;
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
  let cellWidthMm = photoW;
  let cellHeightMm = photoH;

  if (sheetId === "a6" || sheetId === "4x6") {
    marginMm = 1.5;
    actualGapMm = Math.min(2.5, requestedGapMm);
    if (photoW === 35 && photoH === 45) {
      actualGapMm = Math.min(1.5, requestedGapMm);
    }

    // True photo-lab 2x2 inch (50.8mm) packing on 4x6" (152.4x101.6mm -> 6 photos 3x2) & A6 (148x105mm -> 4 photos 2x2)
    const isTwoByTwo = Math.abs(photoW - 51) <= 0.5 && Math.abs(photoH - 51) <= 0.5;
    if (isTwoByTwo && sheetId === "4x6") {
      // Exact 2.00" = 50.8mm fits 3x2 (or 2x3 portrait) cleanly edge-to-edge on 4x6 photo paper
      cellWidthMm = 50.8;
      cellHeightMm = 50.8;
      marginMm = 0;
      actualGapMm = 0;
    } else if (isTwoByTwo && sheetId === "a6") {
      marginMm = 1.0;
      actualGapMm = Math.min(1.0, requestedGapMm);
    } else {
      // For any other photo size on small photo paper, tighten margin/gap if doing so fits more photos cleanly
      const baseCols = Math.max(1, Math.floor((Math.max(photoW, paperW - 2 * marginMm) + actualGapMm) / (photoW + actualGapMm)));
      const baseRows = Math.max(1, Math.floor((Math.max(photoH, paperH - 2 * marginMm) + actualGapMm) / (photoH + actualGapMm)));
      const tightMargin = 0.8;
      const tightGap = Math.min(1.0, requestedGapMm);
      const tightCols = Math.max(1, Math.floor((Math.max(photoW, paperW - 2 * tightMargin) + tightGap) / (photoW + tightGap)));
      const tightRows = Math.max(1, Math.floor((Math.max(photoH, paperH - 2 * tightMargin) + tightGap) / (photoH + tightGap)));
      if (tightCols * tightRows > baseCols * baseRows) {
        marginMm = tightMargin;
        actualGapMm = tightGap;
      }
    }
  }

  const availableWidth = Math.max(cellWidthMm, paperW - 2 * marginMm);
  const availableHeight = Math.max(cellHeightMm, paperH - 2 * marginMm);

  const maxCols = Math.max(1, Math.floor((availableWidth + actualGapMm + 0.05) / (cellWidthMm + actualGapMm)));
  const maxRows = Math.max(1, Math.floor((availableHeight + actualGapMm + 0.05) / (cellHeightMm + actualGapMm)));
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
            const gridRatio = (c * cellWidthMm) / (r * cellHeightMm);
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
    cellWidthMm,
    cellHeightMm,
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
  onBackToCrop,
  dopStripEnabled = false,
  onRequestEnableDopStrip,
  mobileToolsOpen: controlledMobileToolsOpen,
  onSetMobileToolsOpen,
  onChangeConfig,
}) => {
  const { activeProfile: printerCalib } = usePrinterCalibration();
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);
  const drawSeqRef = useRef<number>(0);
  const prevSheetIdRef = useRef<string>(sheetSize.id);
  const lastBorderWidthRef = useRef<number>(Math.max(1, borderWidthPx || 1));

  const isBorderEnabled = borderWidthPx > 0 && borderColor !== "none";
  if (isBorderEnabled && borderWidthPx > 0) {
    lastBorderWidthRef.current = borderWidthPx;
  }

  const [exportMode, setExportMode] = useState<"sheet" | "preview" | "single">("sheet");
  const [internalMobileSheetToolsOpen, setInternalMobileSheetToolsOpen] = useState<boolean>(false);
  const mobileSheetToolsOpen =
    controlledMobileToolsOpen !== undefined ? controlledMobileToolsOpen : internalMobileSheetToolsOpen;
  const setMobileSheetToolsOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(mobileSheetToolsOpen) : next;
    if (onSetMobileToolsOpen) onSetMobileToolsOpen(resolved);
    else setInternalMobileSheetToolsOpen(resolved);
  };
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
  const [showCustomerLabels, setShowCustomerLabels] = useState<boolean>(false);
  const [shopHeader, setShopHeader] = useState<{
    enabled: boolean;
    shopName: string;
    phone: string;
  }>(() => {
    try {
      const raw = window.localStorage.getItem("studio_shop_header_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          enabled: Boolean(parsed.enabled),
          shopName: typeof parsed.shopName === "string" ? parsed.shopName.slice(0, 60) : "",
          phone: typeof parsed.phone === "string" ? parsed.phone.slice(0, 30) : "",
        };
      }
    } catch {
      // Ignore storage errors
    }
    return { enabled: false, shopName: "", phone: "" };
  });

  useEffect(() => {
    try {
      window.localStorage.setItem("studio_shop_header_v1", JSON.stringify(shopHeader));
    } catch {
      // Ignore quota errors
    }
  }, [shopHeader]);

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
  const slotEntries = useMemo<Array<{ url: string; label: string }>>(() => {
    const slots: Array<{ url: string; label: string }> = [];
    for (const item of resolvedPhotos) {
      const count = Math.max(0, Math.min(200, Math.floor(Number(item.copies) || 0)));
      if (!item.dataUrl || count <= 0) continue;
      for (let i = 0; i < count; i++) {
        slots.push({ url: item.dataUrl, label: item.label });
      }
    }
    return slots;
  }, [resolvedPhotos]);

  const slotUrls = useMemo<string[]>(
    () => slotEntries.map((s) => s.url),
    [slotEntries]
  );

  const updatePhotoLabel = (photoId: string, nextLabel: string) => {
    const clean = nextLabel.slice(0, 28);
    onUpdateSheetPhotos((prev) => {
      if (prev.length === 0) {
        return resolvedPhotos.map((p) =>
          p.id === photoId ? { ...p, label: clean } : p
        );
      }
      return prev.map((p) => (p.id === photoId ? { ...p, label: clean } : p));
    });
  };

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

  const skipNextAutoSheetDefaultsRef = useRef<boolean>(false);

  // Sync smart default orientation when switching sheet size; adjust single-photo default count only if 1 photo
  useEffect(() => {
    if (prevSheetIdRef.current === sheetSize.id) return;
    prevSheetIdRef.current = sheetSize.id;
    if (skipNextAutoSheetDefaultsRef.current) {
      skipNextAutoSheetDefaultsRef.current = false;
      return;
    }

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

  // Universal Top-Navbar Undo/Redo History for Print Sheet Setup
  interface PrintSheetHistorySnapshot {
    sheetSizeId: string;
    customSheetSize: { widthMm: number; heightMm: number };
    orientation: SheetOrientation;
    verticalAlign: SheetVerticalAlign;
    colorMode: SheetColorMode;
    borderWidthPx: number;
    borderColor: string;
    gapMm: number;
    showCuttingLines: boolean;
    photoCopies: Array<{ id: string; copies: number }>;
  }

  const sheetHistoryRef = useRef<{
    past: PrintSheetHistorySnapshot[];
    present: PrintSheetHistorySnapshot | null;
    future: PrintSheetHistorySnapshot[];
  }>({ past: [], present: null, future: [] });
  const isRestoringSheetHistoryRef = useRef<boolean>(false);
  const [, setSheetHistoryTick] = useState(0);

  const photoCopiesSignature = useMemo(
    () => sheetPhotos.map((p) => `${p.id}:${p.copies}`).join(","),
    [sheetPhotos]
  );

  const sheetSnapshotKey = `${sheetSize.id}|${customSheetSize.widthMm}x${customSheetSize.heightMm}|${orientation}|${verticalAlign}|${colorMode}|${borderWidthPx}|${borderColor}|${gapMm}|${showCuttingLines ? 1 : 0}|${photoCopiesSignature}`;

  const latestSheetSnapshotRef = useRef<PrintSheetHistorySnapshot>({
    sheetSizeId: sheetSize.id,
    customSheetSize: { ...customSheetSize },
    orientation,
    verticalAlign,
    colorMode,
    borderWidthPx,
    borderColor,
    gapMm,
    showCuttingLines,
    photoCopies: sheetPhotos.map((p) => ({ id: p.id, copies: p.copies })),
  });
  latestSheetSnapshotRef.current = {
    sheetSizeId: sheetSize.id,
    customSheetSize: { ...customSheetSize },
    orientation,
    verticalAlign,
    colorMode,
    borderWidthPx,
    borderColor,
    gapMm,
    showCuttingLines,
    photoCopies: sheetPhotos.map((p) => ({ id: p.id, copies: p.copies })),
  };

  const sheetSnapKeyOf = (s: PrintSheetHistorySnapshot) =>
    `${s.sheetSizeId}|${s.customSheetSize.widthMm}x${s.customSheetSize.heightMm}|${s.orientation}|${s.verticalAlign}|${s.colorMode}|${s.borderWidthPx}|${s.borderColor}|${s.gapMm}|${s.showCuttingLines ? 1 : 0}|${s.photoCopies.map((p) => `${p.id}:${p.copies}`).join(",")}`;

  useEffect(() => {
    if (isRestoringSheetHistoryRef.current) {
      isRestoringSheetHistoryRef.current = false;
      return;
    }
    const snap = latestSheetSnapshotRef.current;
    const h = sheetHistoryRef.current;
    if (!h.present) {
      h.present = snap;
      return;
    }
    if (sheetSnapKeyOf(h.present) === sheetSnapshotKey) return;

    const timer = window.setTimeout(() => {
      const curr = latestSheetSnapshotRef.current;
      const hist = sheetHistoryRef.current;
      if (!hist.present) {
        hist.present = curr;
        return;
      }
      if (sheetSnapKeyOf(hist.present) === sheetSnapKeyOf(curr)) return;
      hist.past = [...hist.past.slice(-39), hist.present];
      hist.present = curr;
      hist.future = [];
      setSheetHistoryTick((t) => t + 1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [sheetSnapshotKey]);

  const applySheetHistorySnapshot = useCallback(
    (snap: PrintSheetHistorySnapshot) => {
      isRestoringSheetHistoryRef.current = true;
      const targetSheet = SHEET_SIZES.find((s) => s.id === snap.sheetSizeId);
      if (targetSheet && targetSheet.id !== sheetSize.id) {
        skipNextAutoSheetDefaultsRef.current = true;
      }
      setOrientation(snap.orientation);
      setVerticalAlign(snap.verticalAlign);
      setColorMode(snap.colorMode);
      onChangeConfig({
        ...(targetSheet ? { sheetSize: targetSheet } : {}),
        customSheetSize: { ...snap.customSheetSize },
        borderWidthPx: snap.borderWidthPx,
        borderColor: snap.borderColor,
        gapMm: snap.gapMm,
        showCuttingLines: snap.showCuttingLines,
      });
      if (snap.photoCopies.length > 0) {
        const copiesById = new Map(snap.photoCopies.map((p) => [p.id, p.copies]));
        onUpdateSheetPhotos((prev) =>
          prev.map((item) =>
            copiesById.has(item.id) ? { ...item, copies: copiesById.get(item.id)! } : item
          )
        );
      }
    },
    [sheetSize.id, onChangeConfig, onUpdateSheetPhotos]
  );

  const handleSheetUndo = useCallback(() => {
    const h = sheetHistoryRef.current;
    if (h.past.length === 0 || !h.present) return;
    const previous = h.past[h.past.length - 1];
    h.past = h.past.slice(0, -1);
    h.future = [h.present, ...h.future.slice(0, 39)];
    h.present = previous;
    applySheetHistorySnapshot(previous);
    setSheetHistoryTick((t) => t + 1);
  }, [applySheetHistorySnapshot]);

  const handleSheetRedo = useCallback(() => {
    const h = sheetHistoryRef.current;
    if (h.future.length === 0 || !h.present) return;
    const next = h.future[0];
    h.future = h.future.slice(1);
    h.past = [...h.past.slice(-39), h.present];
    h.present = next;
    applySheetHistorySnapshot(next);
    setSheetHistoryTick((t) => t + 1);
  }, [applySheetHistorySnapshot]);

  useRegisterStudioHistory(
    exportMode !== "single"
      ? {
          canUndo: sheetHistoryRef.current.past.length > 0,
          canRedo: sheetHistoryRef.current.future.length > 0,
          undo: handleSheetUndo,
          redo: handleSheetRedo,
          label: "Print Sheet",
        }
      : null
  );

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
    shopHeader.enabled,
    shopHeader.shopName,
    shopHeader.phone,
    showCustomerLabels,
    slotEntries,
  ]);

  useStudioShortcuts({
    onPrint: () => setExportMode((m) => (m === "preview" ? "sheet" : "preview")),
    onUndo: exportMode !== "single" ? handleSheetUndo : undefined,
    onRedo: exportMode !== "single" ? handleSheetRedo : undefined,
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
    const pageEntries = slotEntries.slice(pageStart, pageStart + maxAllowedPhotos);
    const pageSlots = pageEntries.map((s) => s.url);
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

    const photoWidthPx = pageLayout.cellWidthMm * pxPerMm;
    const photoHeightPx = pageLayout.cellHeightMm * pxPerMm;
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

        if (borderPx > 0 && borderColor !== "none") {
          ctx.save();
          ctx.strokeStyle = "#000000";
          ctx.lineWidth = borderPx;
          ctx.strokeRect(x, y, photoWidthPx, photoHeightPx);
          ctx.restore();
        }

        // Optional micro customer name label beneath photo for multi-customer batch sheets
        const slotLabel = pageEntries[drawnCount]?.label?.trim();
        if (showCustomerLabels && slotLabel) {
          const labelFontPx = Math.max(7, Math.round(1.9 * pxPerMm));
          ctx.save();
          ctx.font = `600 ${labelFontPx}px "Plus Jakarta Sans", Arial, sans-serif`;
          ctx.fillStyle = "#334155";
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          const maxLabelW = Math.max(20, photoWidthPx - 4);
          let displayLabel = slotLabel;
          while (displayLabel.length > 2 && ctx.measureText(displayLabel).width > maxLabelW) {
            displayLabel = displayLabel.slice(0, -1);
          }
          if (displayLabel !== slotLabel) displayLabel += "…";
          const labelY = Math.min(canvasHeight - labelFontPx - 2, y + photoHeightPx + Math.max(1, 0.35 * pxPerMm));
          ctx.fillText(displayLabel, x + photoWidthPx / 2, labelY);
          ctx.restore();
        }

        drawnCount++;
      }
    }

    // Optional Studio / Shop Header strip printed crisply in top margin
    if (shopHeader.enabled && (shopHeader.shopName.trim() || shopHeader.phone.trim())) {
      const headerParts = [shopHeader.shopName.trim(), shopHeader.phone.trim()].filter(Boolean);
      const sheetTag = totalSheets > 1 ? ` · Sheet ${pageIndex + 1}/${totalSheets}` : "";
      const headerText = `${headerParts.join("  ·  ")}${sheetTag}`;
      const headerFontPx = Math.max(8, Math.round(2.6 * pxPerMm));
      ctx.save();
      ctx.font = `700 ${headerFontPx}px "Plus Jakarta Sans", Arial, sans-serif`;
      ctx.fillStyle = "#0f172a";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const headerY = Math.max(2, Math.min(startY - headerFontPx - 1.2 * pxPerMm, 1.8 * pxPerMm));
      if (headerY >= 1) {
        ctx.fillText(headerText, canvasWidth / 2, headerY, Math.max(60, canvasWidth - 8 * pxPerMm));
      }
      ctx.restore();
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

  const handleSharePng = async () => {
    if (totalRequestedPhotos === 0) {
      setStatusNotice("Please set at least 1 copy before sharing.");
      return;
    }
    setIsGenerating(true);
    setStatusNotice(null);
    try {
      const exportCanvas = await drawSheetOnCanvas({ mode: "export", pageIndex: safePageIndex });
      if (!exportCanvas) return;
      const pngUrl = exportCanvas.toDataURL("image/png");
      const filename = `PassportSheet_${sheetSize.id.toUpperCase()}_${totalRequestedPhotos}photos_300DPI.png`;
      const outcome = await shareOrDownloadDataUrl(
        pngUrl,
        filename,
        `Passport Print Sheet (${paperDetails.shortName})`,
        `${totalRequestedPhotos} photos ready to print at 300 DPI`
      );
      if (outcome === "downloaded") {
        setStatusNotice("Saved 300 DPI PNG (direct share is supported on mobile browsers).");
      }
    } catch (err) {
      console.error("Share PNG failed:", err);
      setStatusNotice("Could not share PNG. Please use 300 DPI PNG download.");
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
            ? "bg-amber-700 text-white shadow-xs"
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
            ? "bg-amber-700 text-white shadow-xs"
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
      <div id="print-layout-component" className="w-full flex-1 h-full min-h-0 flex flex-col overflow-hidden">
        <SinglePhotoExport
          processedImage={processedImage}
          headerSwitcher={modeSwitcher}
          onBackToFilters={onBackToFilters}
          dopStripEnabled={dopStripEnabled}
          onRequestEnableDopStrip={onRequestEnableDopStrip}
          mobileToolsOpen={mobileSheetToolsOpen}
          onSetMobileToolsOpen={setMobileSheetToolsOpen}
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
        className="w-full flex-1 h-full min-h-0 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex flex-col"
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
                    ? "bg-amber-700 text-white shadow-xs"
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
                    ? "bg-amber-700 text-white shadow-xs"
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
                        ? "bg-amber-700 text-white shadow-xs"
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
                  data-tip="Previous Sheet"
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
                  data-tip="Next Sheet"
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
                data-tip="Zoom Out"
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
                data-tip="Fit Sheet in View"
              >
                {previewZoom === "fit" ? "Fit" : `${previewZoom}%`}
              </button>
              <button
                type="button"
                onClick={() => cyclePreviewZoom(1)}
                disabled={previewZoom === 125}
                className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                data-tip="Zoom In"
                data-tip-align="right"
                aria-label="Zoom in preview"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <PrinterCalibrationControl compact align="right" />
          </div>
        </div>

        {/* Print Proofing Paper Viewport */}
        <div className="flex-1 min-h-0 md:min-h-[380px] overflow-auto bg-slate-200/80 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] p-4 sm:p-6 flex flex-col items-center">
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
                    ? "block bg-white max-h-full md:max-h-[calc(100dvh-205px)] max-w-full w-auto h-auto object-contain"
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

            <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 w-full sm:w-auto">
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
                className="py-2 px-3.5 bg-amber-700 hover:bg-amber-700 text-white font-semibold rounded-xl text-xs shadow-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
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
      className="flex flex-col md:flex-row gap-1.5 md:gap-2.5 lg:gap-3 w-full flex-1 h-full min-h-0 overflow-hidden"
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

      {/* LEFT COMPACT CONTROLS SIDEBAR (Collapsible bottom drawer on mobile so live Print Sheet stays pinned on top) */}
      <div
        className={`${
          mobileSheetToolsOpen ? "flex" : "hidden md:flex"
        } order-2 md:order-1 max-h-[42dvh] md:max-h-none md:w-[270px] lg:w-[320px] xl:w-[364px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
      >
        <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
          <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
            Print Sheet Settings (Paper · Qty · Border)
          </span>
          <button
            type="button"
            onClick={() => setMobileSheetToolsOpen(false)}
            className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-zinc-800 text-[10px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-0.5 cursor-pointer"
          >
            <ChevronDown className="w-3 h-3" />
            <span>Hide</span>
          </button>
        </div>
        <div className="p-3 sm:p-3.5 space-y-3 flex-1 overflow-y-auto">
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
                      ? "bg-amber-700 text-white shadow-xs"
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
                      ? "bg-amber-700 text-white shadow-xs"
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

                    {/* Editable Customer Label + Edit trigger */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={item.label}
                          placeholder={makePhotoLabel(idx)}
                          onChange={(e) => updatePhotoLabel(item.id, e.target.value)}
                          aria-label={`Customer name for ${makePhotoLabel(idx)}`}
                          data-tip="Rename customer label"
                          className="w-full min-w-0 bg-transparent text-[11px] font-bold text-slate-800 dark:text-zinc-100 rounded px-1 -mx-1 py-0.5 hover:bg-slate-200/60 dark:hover:bg-zinc-800/80 focus:bg-white dark:focus:bg-zinc-900 focus:outline-none focus:ring-1 focus:ring-amber-500 truncate"
                        />
                        {isLive && (
                          <span className="text-[9px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400 shrink-0">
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
                          className="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer transition-colors"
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

            {totalSheets > 1 && (() => {
              const a4Preset = SHEET_SIZES.find((s) => s.id === "a4");
              const a4Layout = computeSheetLayout(210, 297, photoW, photoH, "a4", gapMm, totalRequestedPhotos, verticalAlign);
              const a4Cap = a4Layout.maxCols * a4Layout.maxRows;
              return (
                <div className="p-2 rounded-lg bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/60 space-y-1.5 text-[10.5px] text-amber-900 dark:text-amber-200">
                  <div className="leading-snug">
                    <span className="font-bold">
                      {maxAllowedPhotos} photos fit per {SHEET_COMPACT_LABELS[sheetSize.id] || sheetSize.name} sheet
                    </span>{" "}
                    for {photoW}×{photoH}mm ({totalSheets} sheets total · viewing Sheet {activePageIndex + 1}/{totalSheets}).
                  </div>
                  {sheetSize.id !== "a4" && a4Preset && a4Cap > maxAllowedPhotos && (
                    <button
                      type="button"
                      onClick={() => {
                        setOrientation("portrait");
                        onChangeConfig({ sheetSize: a4Preset });
                      }}
                      className="w-full py-1 px-2 rounded-md bg-amber-700 hover:bg-amber-700 text-white font-semibold text-[10.5px] cursor-pointer transition-colors"
                    >
                      Switch to A4 Paper (Fits up to {a4Cap} on 1 Sheet)
                    </button>
                  )}
                </div>
              );
            })()}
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
                        ? "bg-amber-700 text-white shadow-xs"
                        : "bg-slate-800 dark:bg-zinc-200 text-white dark:text-zinc-900 shadow-xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* 4. Outline Border (Default Black / Optional None) */}
          <div className="space-y-2 pt-2.5 border-t border-slate-100 dark:border-zinc-800">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-zinc-300">
                Outline Border / बॉर्डर
              </span>
              <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                {isBorderEnabled ? `Black · ${borderWidthPx}px` : "None"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() =>
                  onChangeConfig({
                    borderColor: "#000000",
                    borderWidthPx: Math.max(1, lastBorderWidthRef.current || 1),
                  })
                }
                className={`py-1 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  isBorderEnabled
                    ? "bg-amber-700 text-white shadow-xs"
                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-black border border-white/70 shrink-0" />
                <span>Black</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (borderWidthPx > 0) lastBorderWidthRef.current = borderWidthPx;
                  onChangeConfig({ borderColor: "none", borderWidthPx: 0 });
                }}
                className={`py-1 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  !isBorderEnabled
                    ? "bg-slate-800 dark:bg-zinc-200 text-white dark:text-zinc-900 shadow-xs"
                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                }`}
              >
                <span>None</span>
              </button>
            </div>

            {isBorderEnabled && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next = Math.max(1, borderWidthPx - 1);
                    lastBorderWidthRef.current = next;
                    onChangeConfig({ borderColor: "#000000", borderWidthPx: next });
                  }}
                  disabled={borderWidthPx <= 1}
                  className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0 disabled:opacity-40"
                  aria-label="Decrease border thickness"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <input
                  type="range"
                  min="1"
                  max="6"
                  value={Math.max(1, Math.min(6, borderWidthPx))}
                  onChange={(e) => {
                    const next = parseInt(e.target.value, 10);
                    lastBorderWidthRef.current = next;
                    onChangeConfig({ borderColor: "#000000", borderWidthPx: next });
                  }}
                  className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                />
                <button
                  type="button"
                  onClick={() => {
                    const next = Math.min(6, borderWidthPx + 1);
                    lastBorderWidthRef.current = next;
                    onChangeConfig({ borderColor: "#000000", borderWidthPx: next });
                  }}
                  disabled={borderWidthPx >= 6}
                  className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0 disabled:opacity-40"
                  aria-label="Increase border thickness"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            )}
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

          {/* 6b. Studio Shop Header & Multi-Customer Name Labels */}
          <div className="pt-2.5 border-t border-slate-100 dark:border-zinc-800 space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={shopHeader.enabled}
                  onChange={(e) =>
                    setShopHeader((prev) => ({ ...prev, enabled: e.target.checked }))
                  }
                  className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
                />
                <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1 whitespace-nowrap truncate">
                  <Store className="w-3 h-3 text-amber-600 shrink-0" />
                  Shop Header
                </span>
              </label>

              <label className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showCustomerLabels}
                  onChange={(e) => setShowCustomerLabels(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
                />
                <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1 whitespace-nowrap truncate">
                  <Users className="w-3 h-3 text-slate-400 shrink-0" />
                  Name Tags
                </span>
              </label>
            </div>

            {shopHeader.enabled && (
              <div className="p-2 rounded-xl border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 space-y-1.5">
                <input
                  type="text"
                  maxLength={60}
                  value={shopHeader.shopName}
                  onChange={(e) =>
                    setShopHeader((prev) => ({ ...prev, shopName: e.target.value }))
                  }
                  placeholder="Studio / CSC Name (e.g. Sharma Photo Studio)"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:border-amber-500"
                />
                <input
                  type="text"
                  maxLength={30}
                  value={shopHeader.phone}
                  onChange={(e) =>
                    setShopHeader((prev) => ({ ...prev, phone: e.target.value }))
                  }
                  placeholder="Phone / WhatsApp (e.g. +91 98765 43210)"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:border-amber-500"
                />
              </div>
            )}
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

      {/* RIGHT DOMINANT PRINT CANVAS STAGE (Pinned on top on mobile for zero-scroll preview) */}
      <div className="order-1 md:order-2 flex-1 min-w-0 min-h-0 h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex flex-col">
        {/* Stage Header Bar with Mode Switcher + Sheet Specs + Multi-Page Switcher */}
        <div className="px-2.5 sm:px-4 py-1.5 sm:py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 shrink-0 min-h-[40px] sm:min-h-[44px]">
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            {modeSwitcher}
            <button
              type="button"
              onClick={() => setMobileSheetToolsOpen((v) => !v)}
              className={`md:hidden px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                mobileSheetToolsOpen
                  ? "bg-amber-600 border-amber-600 text-white"
                  : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200"
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>{mobileSheetToolsOpen ? "Hide" : "Sheet Setup"}</span>
              {mobileSheetToolsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
            </button>
            {totalSheets > 1 && (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                <button
                  type="button"
                  disabled={safePageIndex <= 0}
                  onClick={() => setActivePageIndex((p) => Math.max(0, p - 1))}
                  className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                  aria-label="Previous sheet"
                  data-tip="Previous Sheet"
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
                  data-tip="Next Sheet"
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
        <div className="flex-1 min-h-0 md:min-h-[340px] flex items-center justify-center p-4 sm:p-6 bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] overflow-hidden">
          <div className="bg-white rounded-sm shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] ring-1 ring-slate-900/12 dark:ring-white/12 overflow-hidden max-w-full max-h-full flex items-center justify-center">
            <canvas
              ref={previewCanvasRef}
              className="block bg-white max-h-full md:max-h-[calc(100dvh-190px)] max-w-full w-auto h-auto object-contain"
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
              {(() => {
                const preset = printQuality.suggestedPassportPreset;
                const usePreset =
                  preset && preset.widthMm * preset.heightMm < photoW * photoH ? preset : null;
                const canResizeUsefully =
                  Boolean(usePreset) ||
                  (printQuality.optimal300WidthMm >= 20 &&
                    printQuality.optimal300HeightMm >= 20 &&
                    (printQuality.optimal300WidthMm < photoW ||
                      printQuality.optimal300HeightMm < photoH));

                if (!canResizeUsefully && onBackToCrop) {
                  return (
                    <button
                      type="button"
                      onClick={onBackToCrop}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-red-300 dark:border-red-800/70 hover:bg-red-100/60 dark:hover:bg-red-950/60 text-red-700 dark:text-red-300 font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                    >
                      AI HD Enhance (Step 1)
                    </button>
                  );
                }

                if (onApplyOptimalSize && canResizeUsefully) {
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        if (usePreset) {
                          onApplyOptimalSize({
                            preset: usePreset,
                            widthMm: usePreset.widthMm,
                            heightMm: usePreset.heightMm,
                          });
                        } else {
                          onApplyOptimalSize({
                            preset: null,
                            widthMm: Math.max(20, printQuality.optimal300WidthMm),
                            heightMm: Math.max(20, printQuality.optimal300HeightMm),
                          });
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-red-300 dark:border-red-800/70 hover:bg-red-100/60 dark:hover:bg-red-950/60 text-red-700 dark:text-red-300 font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                    >
                      {usePreset ? `Use ${usePreset.name}` : "Use Optimal Size"}
                    </button>
                  );
                }
                return null;
              })()}
            </div>
          )}

          {statusNotice && (
            <div className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 font-medium">
              {statusNotice}
            </div>
          )}

          <div className="flex flex-col lg:flex-row lg:flex-wrap items-stretch lg:items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              disabled={isGenerating || totalRequestedPhotos === 0}
              onClick={handleDownloadPdf}
              className="lg:flex-1 min-w-[200px] py-2 sm:py-2.5 px-3.5 sm:px-4 bg-amber-700 hover:bg-amber-600 active:scale-[0.99] text-white font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 whitespace-nowrap"
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {isGenerating
                  ? "Generating 300 DPI Sheet..."
                  : totalSheets > 1
                  ? `Download ${totalSheets}-Page Print PDF`
                  : "Download Print-Ready PDF (Exact mm)"}
              </span>
            </button>

            <div className="grid grid-cols-4 lg:flex lg:flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                disabled={totalRequestedPhotos === 0}
                onClick={() => setExportMode("preview")}
                data-tip="Full-Page Print Preview"
                data-tip-pos="top"
                className="py-2 sm:py-2.5 px-2 sm:px-3 border border-emerald-500/60 bg-emerald-50/70 hover:bg-emerald-100/80 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 font-semibold rounded-xl text-[11px] sm:text-xs flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                <span>Preview</span>
              </button>

              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handleDownloadPng}
                data-tip="Download 300 DPI PNG Sheet"
                data-tip-pos="top"
                className="py-2 sm:py-2.5 px-2 sm:px-3 border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold rounded-xl text-[11px] sm:text-xs flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>{totalSheets > 1 ? `P${safePageIndex + 1} PNG` : "PNG"}</span>
              </button>

              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handleSharePng}
                data-tip="Share 300 DPI Sheet to WhatsApp / Apps"
                data-tip-pos="top"
                className="py-2 sm:py-2.5 px-2 sm:px-3 border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold rounded-xl text-[11px] sm:text-xs flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5 shrink-0" />
                <span>Share</span>
              </button>

              <button
                type="button"
                disabled={isGenerating || totalRequestedPhotos === 0}
                onClick={handlePrint}
                data-tip="Print Sheet Directly"
                data-tip-pos="top"
                data-tip-align="right"
                className="py-2 sm:py-2.5 px-2 sm:px-3 border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold rounded-xl text-[11px] sm:text-xs flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5 shrink-0" />
                <span>Print</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

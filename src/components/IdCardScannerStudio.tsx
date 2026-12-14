/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { PDFDocument } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import JSZip from "jszip";
import { useRegisterStudioHistory } from "../utils/studioUndoBus";
import {
  CreditCard,
  ScanLine,
  Upload,
  Camera,
  RotateCw,
  Wand2,
  Printer,
  Download,
  FileText,
  FileSignature,
  RefreshCcw,
  Trash2,
  Plus,
  Check,
  Sparkles,
  ArrowLeft,
  ArrowRight,
  Sliders,
  Eye,
  Copy,
  ZoomIn,
  ZoomOut,
  FileSpreadsheet,
  FolderArchive,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Layers,
  Maximize2,
  FolderSync,
  Undo2,
  Redo2,
  Languages,
  Users,
  Minimize2,
  CheckCircle2,
  Loader2,
  ClipboardCopy,
  Square,
  Share2,
  X,
} from "lucide-react";
import {
  INDIAN_ID_CARD_TEMPLATES,
  IndianCardTypeTag,
  IndianIdCardTemplate,
} from "../utils/indianIdTemplates";
import { shareOrDownloadBlob } from "../utils/shareOutput";
import {
  QuadCorners,
  ScanFilterPreset,
  DEFAULT_FULL_QUAD,
  detectDocumentQuad,
  warpAndEnhanceDocument,
  estimateQuadAspectRatio,
} from "../utils/perspectiveWarp";
import { warpDocumentAsync } from "../utils/scannerWorkerClient";
import { downloadBlob, downloadPdfBytes, formatBytes, loadHtmlImage } from "../utils/pdfToolkitEngine";
import { buildScannedDocxBlob, buildEditableOcrDocxBlob, DocxPageInput } from "../utils/docxExport";
import {
  OcrLanguage,
  runOfflineOcr,
  runAiHdOcr,
  buildSearchablePdfBytes,
  terminateOcrWorkerPool,
} from "../utils/ocrEngine";
import {
  createManagedObjectUrl,
  revokeManagedObjectUrl,
  urlOrDataToBlob,
} from "../utils/blobMemoryPool";
import {
  saveWorkspaceDraft,
  loadWorkspaceDraft,
  clearWorkspaceDraft,
  saveReprintJob,
} from "../utils/draftStorage";
import { buildSheetPdfBlob } from "../utils/printSheetPdf";
import { usePrinterCalibration } from "../utils/printerCalibration";
import { PrinterCalibrationControl } from "./PrinterCalibrationControl";
import { useStudioShortcuts } from "../utils/useStudioShortcuts";
import { CameraCapture } from "./CameraCapture";
import { PrinterScannerModal } from "./PrinterScannerModal";
import { PrintStudioModal } from "./PrintStudioModal";
import { useSimplePrintStudio } from "../hooks/useSimplePrintStudio";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface IdCardScannerStudioProps {
  onSendToPdfStudio?: (file: File) => void;
  onSendToPdfCompress?: (file: File) => void;
  requestedMode?: { id: number; mode: "id-card" | "doc-scanner" } | null;
  resumeDraftRequest?: { id: number; key: "scanner" | "pvc-batch" } | null;
}

interface CardSideData {
  dataUrl: string;
  sourceBlob?: Blob;
  img: HTMLImageElement;
  corners: QuadCorners;
  rotation: number;
  filter: ScanFilterPreset;
  brightness: number;
  contrast: number;
}

type CardTypeTag = IndianCardTypeTag;

interface BatchCardPair {
  id: string;
  customerName: string;
  cardType: CardTypeTag;
  front: CardSideData | null;
  back: CardSideData | null;
}

type DocPageSizeId = "a4" | "legal" | "letter" | "a5" | "receipt" | "id-card" | "auto" | "custom";
type PageOrientation = "portrait" | "landscape";
type PrintPaperTarget = "match" | "a4" | "legal" | "letter" | "a5";
type PreviewZoomMode = "fit" | 75 | 100 | 125 | 150 | 200;

interface ScannedDocPage {
  id: string;
  name: string;
  dataUrl: string;
  sourceBlob?: Blob;
  img: HTMLImageElement;
  corners: QuadCorners;
  rotation: number;
  filter: ScanFilterPreset;
  brightness: number;
  contrast: number;
  pageSizeId: DocPageSizeId;
  orientation: PageOrientation;
  customMm: { w: number; h: number };
  ocrText?: string;
}

interface SerializedDocPageDraft {
  id: string;
  name: string;
  blob: Blob;
  corners: QuadCorners;
  rotation: number;
  filter: ScanFilterPreset;
  brightness: number;
  contrast: number;
  pageSizeId: DocPageSizeId;
  orientation: PageOrientation;
  customMm: { w: number; h: number };
  ocrText?: string;
}

interface SerializedCardSideDraft {
  blob: Blob;
  corners: QuadCorners;
  rotation: number;
  filter: ScanFilterPreset;
  brightness: number;
  contrast: number;
}

interface SerializedBatchCardDraft {
  id: string;
  customerName: string;
  cardType: CardTypeTag;
  front: SerializedCardSideDraft | null;
  back: SerializedCardSideDraft | null;
}

const CARD_SIZE_PRESETS = [
  { id: "cr80", label: "Standard PVC / CR80 (85.6 × 54 mm)", sub: "Aadhaar · PAN · DL · Smart Voter", wMm: 85.6, hMm: 54.0 },
  { id: "laminate", label: "Lamination Pouch Card (88 × 56 mm)", sub: "Classic Voter / Paper ID", wMm: 88.0, hMm: 56.0 },
  { id: "custom", label: "Custom Card Size (mm)", sub: "Employee / School ID", wMm: 85.6, hMm: 54.0 },
] as const;

const DOC_PAGE_SIZE_PRESETS: Array<{
  id: DocPageSizeId;
  label: string;
  shortLabel: string;
  wMm: number;
  hMm: number;
  defaultOrient: PageOrientation;
}> = [
  { id: "a4", label: "A4 (210 × 297 mm)", shortLabel: "A4", wMm: 210, hMm: 297, defaultOrient: "portrait" },
  { id: "legal", label: "Legal / Stamp (216 × 356 mm)", shortLabel: "Legal", wMm: 215.9, hMm: 355.6, defaultOrient: "portrait" },
  { id: "letter", label: "US Letter (216 × 279 mm)", shortLabel: "Letter", wMm: 215.9, hMm: 279.4, defaultOrient: "portrait" },
  { id: "a5", label: "A5 Half-Page (148 × 210 mm)", shortLabel: "A5", wMm: 148, hMm: 210, defaultOrient: "portrait" },
  { id: "receipt", label: "Bill / Receipt (80 × 180 mm)", shortLabel: "Receipt", wMm: 80, hMm: 180, defaultOrient: "portrait" },
  { id: "id-card", label: "ID Card CR80 (85.6 × 54 mm)", shortLabel: "ID Card", wMm: 85.6, hMm: 54, defaultOrient: "landscape" },
  { id: "auto", label: "Auto / Original Ratio", shortLabel: "Auto", wMm: 210, hMm: 297, defaultOrient: "portrait" },
  { id: "custom", label: "Custom Size (mm)", shortLabel: "Custom", wMm: 210, hMm: 297, defaultOrient: "portrait" },
];

const PRINT_PAPER_TARGETS: Array<{ id: PrintPaperTarget; label: string; wMm: number; hMm: number }> = [
  { id: "match", label: "Match Page Size", wMm: 210, hMm: 297 },
  { id: "a4", label: "A4 (210×297)", wMm: 210, hMm: 297 },
  { id: "legal", label: "Legal (216×356)", wMm: 215.9, hMm: 355.6 },
  { id: "letter", label: "Letter (216×279)", wMm: 215.9, hMm: 279.4 },
  { id: "a5", label: "A5 (148×210)", wMm: 148, hMm: 210 },
];

const FILTER_PRESETS: Array<{ id: ScanFilterPreset; label: string }> = [
  { id: "original", label: "Original" },
  { id: "smart-card", label: "Magic Color" },
  { id: "clean-scan", label: "Clean Scan" },
  { id: "grayscale", label: "Grayscale" },
  { id: "bw-xerox", label: "B&W Xerox" },
];

const CORNER_LABELS = ["TL", "TR", "BR", "BL"] as const;

function resolveDocPageDimsMm(pg: ScannedDocPage): { wMm: number; hMm: number; tag: string } {
  if (pg.pageSizeId === "auto") {
    const ratio = estimateQuadAspectRatio(pg.img, pg.corners, pg.rotation);
    let wMm = 210;
    let hMm = 297;
    if (ratio <= 1) {
      if (ratio < 210 / 297) {
        hMm = 297;
        wMm = Math.max(60, Math.round(297 * ratio));
      } else {
        wMm = 210;
        hMm = Math.max(80, Math.round(210 / ratio));
      }
    } else {
      wMm = 297;
      hMm = Math.max(60, Math.round(297 / ratio));
    }
    return { wMm, hMm, tag: "Auto" };
  }

  if (pg.pageSizeId === "custom") {
    const rawW = Math.max(40, Math.min(420, Number(pg.customMm.w) || 210));
    const rawH = Math.max(40, Math.min(594, Number(pg.customMm.h) || 297));
    return { wMm: rawW, hMm: rawH, tag: "Custom" };
  }

  const preset = DOC_PAGE_SIZE_PRESETS.find((p) => p.id === pg.pageSizeId) || DOC_PAGE_SIZE_PRESETS[0];
  const shortSide = Math.min(preset.wMm, preset.hMm);
  const longSide = Math.max(preset.wMm, preset.hMm);
  if (pg.orientation === "landscape") {
    return { wMm: longSide, hMm: shortSide, tag: preset.shortLabel };
  }
  return { wMm: shortSide, hMm: longSide, tag: preset.shortLabel };
}

function renderFlattenedDocPage(pg: ScannedDocPage, dpi: number): {
  canvas: HTMLCanvasElement;
  wMm: number;
  hMm: number;
} {
  const { wMm, hMm } = resolveDocPageDimsMm(pg);
  const pxPerMm = dpi / 25.4;
  // Cap pixel dimensions safely for mobile/desktop responsiveness while staying razor sharp
  const rawW = Math.round(wMm * pxPerMm);
  const rawH = Math.round(hMm * pxPerMm);
  const maxPx = dpi >= 220 ? 2480 : 1200;
  const scale = Math.min(1, maxPx / Math.max(rawW, rawH, 1));
  const outW = Math.max(220, Math.round(rawW * scale));
  const outH = Math.max(220, Math.round(rawH * scale));

  const canvas = warpAndEnhanceDocument(pg.img, pg.corners, outW, outH, {
    rotation: pg.rotation,
    filter: pg.filter,
    brightness: pg.brightness,
    contrast: pg.contrast,
  });

  return { canvas, wMm, hMm };
}

async function renderFlattenedDocPageAsync(pg: ScannedDocPage, dpi: number): Promise<{
  canvas: HTMLCanvasElement;
  wMm: number;
  hMm: number;
}> {
  const { wMm, hMm } = resolveDocPageDimsMm(pg);
  const pxPerMm = dpi / 25.4;
  const rawW = Math.round(wMm * pxPerMm);
  const rawH = Math.round(hMm * pxPerMm);
  const maxPx = dpi >= 220 ? 2480 : 1200;
  const scale = Math.min(1, maxPx / Math.max(rawW, rawH, 1));
  const outW = Math.max(220, Math.round(rawW * scale));
  const outH = Math.max(220, Math.round(rawH * scale));

  const canvas = await warpDocumentAsync(pg.img, pg.corners, outW, outH, {
    rotation: pg.rotation,
    filter: pg.filter,
    brightness: pg.brightness,
    contrast: pg.contrast,
  });

  return { canvas, wMm, hMm };
}

function drawImageContain(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement | HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  const sw = "naturalWidth" in src ? src.naturalWidth : src.width;
  const sh = "naturalHeight" in src ? src.naturalHeight : src.height;
  if (!sw || !sh) return;
  const scale = Math.min(boxW / sw, boxH / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  const dx = boxX + (boxW - dw) / 2;
  const dy = boxY + (boxH - dh) / 2;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, dx, dy, dw, dh);
}

interface QuadEditorProps {
  imageSrc: string;
  rotation: number;
  corners: QuadCorners;
  onChange: (next: QuadCorners) => void;
}

const InteractiveQuadEditor: React.FC<QuadEditorProps> = ({
  imageSrc,
  rotation,
  corners,
  onChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [rotatedPreviewUrl, setRotatedPreviewUrl] = useState<string>(imageSrc);

  useEffect(() => {
    let active = true;
    const rot = ((rotation % 360) + 360) % 360;
    if (rot === 0) {
      setRotatedPreviewUrl(imageSrc);
      return;
    }
    loadHtmlImage(imageSrc)
      .then((img) => {
        if (!active) return;
        const swap = rot === 90 || rot === 270;
        const maxDim = 900;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const rw = Math.max(1, Math.round(img.naturalWidth * scale));
        const rh = Math.max(1, Math.round(img.naturalHeight * scale));
        const c = document.createElement("canvas");
        c.width = swap ? rh : rw;
        c.height = swap ? rw : rh;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.translate(c.width / 2, c.height / 2);
        ctx.rotate((rot * Math.PI) / 180);
        ctx.drawImage(img, -rw / 2, -rh / 2, rw, rh);
        setRotatedPreviewUrl(c.toDataURL("image/jpeg", 0.88));
      })
      .catch(() => setRotatedPreviewUrl(imageSrc));
    return () => {
      active = false;
    };
  }, [imageSrc, rotation]);

  const updatePointFromClient = useCallback(
    (idx: number, clientX: number, clientY: number) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      const next: QuadCorners = [...corners] as QuadCorners;
      next[idx] = { x: nx, y: ny };
      onChange(next);
    },
    [corners, onChange]
  );

  useEffect(() => {
    if (draggingIdx === null) return;
    const onMove = (e: PointerEvent) => {
      e.preventDefault();
      updatePointFromClient(draggingIdx, e.clientX, e.clientY);
    };
    const onUp = () => setDraggingIdx(null);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [draggingIdx, updatePointFromClient]);

  const polyPoints = corners.map((p) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`).join(" ");

  return (
    <div className="flex items-center justify-center bg-slate-900/95 rounded-xl p-2.5 overflow-hidden select-none">
      <div ref={containerRef} className="relative inline-block max-w-full max-h-[290px] touch-none">
        <img
          src={rotatedPreviewUrl}
          alt="Crop and perspective corner alignment"
          draggable={false}
          className="block max-w-full max-h-[272px] w-auto h-auto rounded-md pointer-events-none select-none"
        />

        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full pointer-events-none"
        >
          <polygon
            points={polyPoints}
            fill="rgba(245, 158, 11, 0.14)"
            stroke="#f59e0b"
            strokeWidth="0.9"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {corners.map((pt, idx) => (
          <button
            key={CORNER_LABELS[idx]}
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDraggingIdx(idx);
            }}
            aria-label={`Drag ${CORNER_LABELS[idx]} corner`}
            style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
            className={`absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 border-white shadow-md flex items-center justify-center text-[8px] font-mono font-bold cursor-grab active:cursor-grabbing transition-transform ${
              draggingIdx === idx ? "bg-amber-500 text-white scale-115" : "bg-amber-700 text-white hover:scale-110"
            }`}
          >
            {CORNER_LABELS[idx]}
          </button>
        ))}
      </div>
    </div>
  );
};

export const IdCardScannerStudio: React.FC<IdCardScannerStudioProps> = ({
  onSendToPdfStudio,
  onSendToPdfCompress,
  requestedMode = null,
  resumeDraftRequest = null,
}) => {
  const { activeProfile: printerCalib } = usePrinterCalibration();

  const [studioMode, setStudioMode] = useState<"id-card" | "doc-scanner">(
    requestedMode?.mode || "doc-scanner"
  );
  const lastRequestedModeIdRef = useRef<number | null>(requestedMode?.id ?? null);
  useEffect(() => {
    if (requestedMode && requestedMode.id !== lastRequestedModeIdRef.current) {
      lastRequestedModeIdRef.current = requestedMode.id;
      setStudioMode(requestedMode.mode);
    }
  }, [requestedMode]);

  // ========== MODE A: SMART ID CARD PRINT SHEET & MULTI-CUSTOMER PVC BATCH ==========
  const [frontCard, setFrontCard] = useState<CardSideData | null>(null);
  const [backCard, setBackCard] = useState<CardSideData | null>(null);
  const [editingSide, setEditingSide] = useState<"front" | "back">("front");
  const [cameraTarget, setCameraTarget] = useState<"front" | "back" | "doc" | null>(null);
  const [printerScanTarget, setPrinterScanTarget] = useState<"front" | "back" | "doc" | null>(null);

  // Multi-Customer PVC Batch Queue (up to 4 distinct customers on one A4 sheet)
  const [customerBatch, setCustomerBatch] = useState<BatchCardPair[]>([]);
  const [batchCustomerName, setBatchCustomerName] = useState<string>("");
  const [batchCardType, setBatchCardType] = useState<CardTypeTag>("Aadhaar");

  // Auto-Watch Printer Scan Folder (File System Access API)
  const [watchedFolderName, setWatchedFolderName] = useState<string | null>(null);
  const watchedDirHandleRef = useRef<{
    name: string;
    values: () => AsyncIterable<{ kind: string; name: string; getFile: () => Promise<File> }>;
  } | null>(null);
  const watchedSeenFilesRef = useRef<Set<string>>(new Set());
  const watchPollTimerRef = useRef<number | null>(null);
  const isPollingFolderRef = useRef<boolean>(false);

  const [sizePresetId, setSizePresetId] = useState<"cr80" | "laminate" | "custom">("cr80");
  const [customCardMm, setCustomCardMm] = useState({ w: 85.6, h: 54.0 });
  const [sheetLayout, setSheetLayout] = useState<"side-by-side" | "stacked" | "bulk" | "multi-batch">("side-by-side");
  const [bulkPairs, setBulkPairs] = useState<number>(3);
  const [gapMm, setGapMm] = useState<number>(8);
  const [showCutMarks, setShowCutMarks] = useState<boolean>(true);
  const [roundedBorder, setRoundedBorder] = useState<boolean>(true);
  const [idPrintTone, setIdPrintTone] = useState<"color" | "bw">("color");
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isImportingFiles, setIsImportingFiles] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const frontFlatCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const backFlatCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sheetPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // ========== MODE B: MULTI-DOCUMENT SCANNER (ANY SIZE + OCR + PRINT PREVIEW + PDF/DOCX/ZIP) ==========
  const [docPages, setDocPages] = useState<ScannedDocPage[]>([]);
  const [activeDocIdx, setActiveDocIdx] = useState<number>(0);
  const [docViewMode, setDocViewMode] = useState<"editor" | "print-preview">("editor");
  const [rightPaneTab, setRightPaneTab] = useState<"preview" | "ocr">("preview");
  const [docPreviewUrl, setDocPreviewUrl] = useState<string | null>(null);
  const [docPdfMarginMm, setDocPdfMarginMm] = useState<number>(6);
  const [docScaleMode, setDocScaleMode] = useState<"fit" | "fill">("fit");
  const [lastDocPdfBytes, setLastDocPdfBytes] = useState<Uint8Array | null>(null);
  const [isDocDragOver, setIsDocDragOver] = useState<boolean>(false);

  // Undo / Redo History for Document Scanner (25-step stack)
  const [docUndoStack, setDocUndoStack] = useState<ScannedDocPage[][]>([]);
  const [docRedoStack, setDocRedoStack] = useState<ScannedDocPage[][]>([]);
  const lastHistoryPushRef = useRef<number>(0);

  // Hybrid OCR state (Offline Tesseract + AI HD Gemini Vision)
  const [ocrLanguage, setOcrLanguage] = useState<OcrLanguage>("eng+hin");
  const [isRunningOcr, setIsRunningOcr] = useState<boolean>(false);
  const [ocrProgressPct, setOcrProgressPct] = useState<number>(0);
  const [ocrProgressLabel, setOcrProgressLabel] = useState<string>("");
  const [copiedOcrNotice, setCopiedOcrNotice] = useState<boolean>(false);
  const ocrAbortControllerRef = useRef<AbortController | null>(null);
  const trackedBlobUrlsRef = useRef<Set<string>>(new Set());

  // Print Preview & Printer settings for Multi-Doc Scanner
  const [printPaperTarget, setPrintPaperTarget] = useState<PrintPaperTarget>("match");
  const [printPagesPerSheet, setPrintPagesPerSheet] = useState<1 | 2>(1);
  const [printRangeMode, setPrintRangeMode] = useState<"all" | "current">("all");
  const [printCopies, setPrintCopies] = useState<number>(1);
  const [printForceBw, setPrintForceBw] = useState<boolean>(false);
  const [printZoom, setPrintZoom] = useState<PreviewZoomMode>("fit");
  const [printSheetIdx, setPrintSheetIdx] = useState<number>(0);
  const [idSheetZoom, setIdSheetZoom] = useState<"fit" | number>("fit");
  const [docEditorZoom, setDocEditorZoom] = useState<"fit" | number>("fit");
  const [idCardInspectorSide, setIdCardInspectorSide] = useState<"front" | "back" | "both" | null>(
    null
  );
  const [idCardInspectorZoom, setIdCardInspectorZoom] = useState<number>(1.5);
  const [idCardInspectorUrls, setIdCardInspectorUrls] = useState<{
    front?: string;
    back?: string;
  } | null>(null);
  const printStudio = useSimplePrintStudio();
  const docPrintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const docPagesRef = useRef<ScannedDocPage[]>(docPages);
  const docUndoStackRef = useRef<ScannedDocPage[][]>(docUndoStack);
  const docRedoStackRef = useRef<ScannedDocPage[][]>(docRedoStack);
  docPagesRef.current = docPages;
  docUndoStackRef.current = docUndoStack;
  docRedoStackRef.current = docRedoStack;

  // Undo / Redo History for ID Card Print Sheet Maker (25-step stack)
  interface IdCardHistorySnapshot {
    editingSide: "front" | "back";
    frontCard: CardSideData | null;
    backCard: CardSideData | null;
    sizePresetId: "cr80" | "laminate" | "custom";
    customCardMm: { w: number; h: number };
    sheetLayout: "side-by-side" | "stacked" | "bulk" | "multi-batch";
    bulkPairs: number;
    gapMm: number;
    showCutMarks: boolean;
    roundedBorder: boolean;
    idPrintTone: "color" | "bw";
  }

  const [idUndoStack, setIdUndoStack] = useState<IdCardHistorySnapshot[]>([]);
  const [idRedoStack, setIdRedoStack] = useState<IdCardHistorySnapshot[]>([]);
  const idUndoStackRef = useRef<IdCardHistorySnapshot[]>(idUndoStack);
  const idRedoStackRef = useRef<IdCardHistorySnapshot[]>(idRedoStack);
  const idPresentRef = useRef<IdCardHistorySnapshot | null>(null);
  const isRestoringIdHistoryRef = useRef<boolean>(false);
  idUndoStackRef.current = idUndoStack;
  idRedoStackRef.current = idRedoStack;

  const cloneCardSide = (side: CardSideData | null): CardSideData | null =>
    side ? { ...side, corners: side.corners.map((p) => ({ ...p })) as QuadCorners } : null;

  const cardSideSig = (s: CardSideData | null) =>
    s
      ? `${s.dataUrl}|${s.rotation}|${s.filter}|${s.brightness}|${s.contrast}|${s.corners
          .map((c) => `${c.x.toFixed(3)},${c.y.toFixed(3)}`)
          .join(";")}`
      : "none";

  const idSnapshotKey = `${editingSide}|${cardSideSig(frontCard)}|${cardSideSig(backCard)}|${sizePresetId}|${customCardMm.w}x${customCardMm.h}|${sheetLayout}|${bulkPairs}|${gapMm}|${showCutMarks ? 1 : 0}|${roundedBorder ? 1 : 0}|${idPrintTone}`;

  const latestIdSnapshotRef = useRef<IdCardHistorySnapshot>({
    editingSide,
    frontCard: cloneCardSide(frontCard),
    backCard: cloneCardSide(backCard),
    sizePresetId,
    customCardMm: { ...customCardMm },
    sheetLayout,
    bulkPairs,
    gapMm,
    showCutMarks,
    roundedBorder,
    idPrintTone,
  });
  latestIdSnapshotRef.current = {
    editingSide,
    frontCard: cloneCardSide(frontCard),
    backCard: cloneCardSide(backCard),
    sizePresetId,
    customCardMm: { ...customCardMm },
    sheetLayout,
    bulkPairs,
    gapMm,
    showCutMarks,
    roundedBorder,
    idPrintTone,
  };

  const idSnapKeyOf = (snap: IdCardHistorySnapshot) =>
    `${snap.editingSide}|${cardSideSig(snap.frontCard)}|${cardSideSig(snap.backCard)}|${snap.sizePresetId}|${snap.customCardMm.w}x${snap.customCardMm.h}|${snap.sheetLayout}|${snap.bulkPairs}|${snap.gapMm}|${snap.showCutMarks ? 1 : 0}|${snap.roundedBorder ? 1 : 0}|${snap.idPrintTone}`;

  useEffect(() => {
    if (isRestoringIdHistoryRef.current) {
      isRestoringIdHistoryRef.current = false;
      return;
    }
    const curr = latestIdSnapshotRef.current;
    if (!idPresentRef.current) {
      idPresentRef.current = curr;
      return;
    }
    if (idSnapKeyOf(idPresentRef.current) === idSnapshotKey) return;

    const timer = window.setTimeout(() => {
      const latest = latestIdSnapshotRef.current;
      if (!idPresentRef.current) {
        idPresentRef.current = latest;
        return;
      }
      if (idSnapKeyOf(idPresentRef.current) === idSnapKeyOf(latest)) return;
      const nextUndo = [...idUndoStackRef.current.slice(-24), idPresentRef.current];
      idUndoStackRef.current = nextUndo;
      idRedoStackRef.current = [];
      idPresentRef.current = latest;
      setIdUndoStack(nextUndo);
      setIdRedoStack([]);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [idSnapshotKey]);

  const applyIdHistorySnapshot = useCallback((snap: IdCardHistorySnapshot) => {
    isRestoringIdHistoryRef.current = true;
    setEditingSide(snap.editingSide);
    setFrontCard(cloneCardSide(snap.frontCard));
    setBackCard(cloneCardSide(snap.backCard));
    setSizePresetId(snap.sizePresetId);
    setCustomCardMm({ ...snap.customCardMm });
    setSheetLayout(snap.sheetLayout);
    setBulkPairs(snap.bulkPairs);
    setGapMm(snap.gapMm);
    setShowCutMarks(snap.showCutMarks);
    setRoundedBorder(snap.roundedBorder);
    setIdPrintTone(snap.idPrintTone);
  }, []);

  const handleIdUndo = useCallback(() => {
    const u = idUndoStackRef.current;
    if (u.length === 0) return;
    const previous = u[u.length - 1];
    const current = idPresentRef.current || latestIdSnapshotRef.current;
    const nextUndo = u.slice(0, -1);
    const nextRedo = [...idRedoStackRef.current.slice(-24), current];
    idUndoStackRef.current = nextUndo;
    idRedoStackRef.current = nextRedo;
    idPresentRef.current = previous;
    setIdUndoStack(nextUndo);
    setIdRedoStack(nextRedo);
    applyIdHistorySnapshot(previous);
  }, [applyIdHistorySnapshot]);

  const handleIdRedo = useCallback(() => {
    const r = idRedoStackRef.current;
    if (r.length === 0) return;
    const next = r[r.length - 1];
    const current = idPresentRef.current || latestIdSnapshotRef.current;
    const nextRedo = r.slice(0, -1);
    const nextUndo = [...idUndoStackRef.current.slice(-24), current];
    idRedoStackRef.current = nextRedo;
    idUndoStackRef.current = nextUndo;
    idPresentRef.current = next;
    setIdRedoStack(nextRedo);
    setIdUndoStack(nextUndo);
    applyIdHistorySnapshot(next);
  }, [applyIdHistorySnapshot]);

  // Safe Blob URL Garbage Collector: tracks all live blob: URLs across active pages, undo/redo stacks,
  // and ID card sides, and revokes any unreferenced URLs immediately to prevent RAM leaks over long sessions.
  useEffect(() => {
    const activeUrls = new Set<string>();
    const collect = (url?: string | null) => {
      if (url && url.startsWith("blob:")) {
        activeUrls.add(url);
        trackedBlobUrlsRef.current.add(url);
      }
    };
    docPages.forEach((p) => collect(p.dataUrl));
    docUndoStack.forEach((snap) => snap.forEach((p) => collect(p.dataUrl)));
    docRedoStack.forEach((snap) => snap.forEach((p) => collect(p.dataUrl)));
    idUndoStack.forEach((snap) => {
      collect(snap.frontCard?.dataUrl);
      collect(snap.backCard?.dataUrl);
    });
    idRedoStack.forEach((snap) => {
      collect(snap.frontCard?.dataUrl);
      collect(snap.backCard?.dataUrl);
    });
    collect(frontCard?.dataUrl);
    collect(backCard?.dataUrl);
    customerBatch.forEach((pair) => {
      collect(pair.front?.dataUrl);
      collect(pair.back?.dataUrl);
    });

    trackedBlobUrlsRef.current.forEach((tracked) => {
      if (!activeUrls.has(tracked)) {
        revokeManagedObjectUrl(tracked);
        trackedBlobUrlsRef.current.delete(tracked);
      }
    });
  }, [docPages, docUndoStack, docRedoStack, idUndoStack, idRedoStack, frontCard, backCard, customerBatch]);

  useEffect(() => {
    const trackedSet = trackedBlobUrlsRef.current;
    return () => {
      ocrAbortControllerRef.current?.abort();
      void terminateOcrWorkerPool();
      trackedSet.forEach((url) => {
        revokeManagedObjectUrl(url);
      });
      trackedSet.clear();
    };
  }, []);

  const commitDocPagesEdit = useCallback(
    (updater: (prev: ScannedDocPage[]) => ScannedDocPage[], recordHistory = true) => {
      const current = docPagesRef.current;
      const next = updater(current);
      if (recordHistory) {
        const now = Date.now();
        if (now - lastHistoryPushRef.current > 350) {
          lastHistoryPushRef.current = now;
          setDocUndoStack((u) => [...u.slice(-24), current]);
          setDocRedoStack([]);
        }
      }
      setDocPages(next);
      setLastDocPdfBytes(null);
    },
    []
  );

  const handleDocUndo = useCallback(() => {
    const u = docUndoStackRef.current;
    if (u.length === 0) return;
    const previous = u[u.length - 1];
    const current = docPagesRef.current;
    setDocUndoStack(u.slice(0, -1));
    setDocRedoStack((r) => [...r.slice(-24), current]);
    setDocPages(previous);
    setActiveDocIdx((idx) => Math.max(0, Math.min(previous.length - 1, idx)));
    setLastDocPdfBytes(null);
  }, []);

  const handleDocRedo = useCallback(() => {
    const r = docRedoStackRef.current;
    if (r.length === 0) return;
    const next = r[r.length - 1];
    const current = docPagesRef.current;
    setDocRedoStack(r.slice(0, -1));
    setDocUndoStack((u) => [...u.slice(-24), current]);
    setDocPages(next);
    setActiveDocIdx((idx) => Math.max(0, Math.min(next.length - 1, idx)));
    setLastDocPdfBytes(null);
  }, []);

  // Debounced Local IndexedDB Auto-Save for Document Scanner queue
  useEffect(() => {
    if (docPages.length === 0) {
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const serialized: SerializedDocPageDraft[] = [];
        for (const pg of docPages.slice(0, 20)) {
          const blob = pg.sourceBlob || (await urlOrDataToBlob(pg.dataUrl));
          serialized.push({
            id: pg.id,
            name: pg.name,
            blob,
            corners: pg.corners,
            rotation: pg.rotation,
            filter: pg.filter,
            brightness: pg.brightness,
            contrast: pg.contrast,
            pageSizeId: pg.pageSizeId,
            orientation: pg.orientation,
            customMm: pg.customMm,
            ocrText: pg.ocrText,
          });
        }
        await saveWorkspaceDraft(
          "scanner",
          `Document Scanner (${serialized.length} page${serialized.length > 1 ? "s" : ""})`,
          serialized.length,
          serialized
        );
      } catch {
        // Ignore quota errors cleanly
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [docPages]);

  // Debounced Local IndexedDB Auto-Save for Multi-Customer PVC Batch Queue
  useEffect(() => {
    if (customerBatch.length === 0) return;
    const timer = window.setTimeout(async () => {
      try {
        const serializeSide = async (side: CardSideData | null): Promise<SerializedCardSideDraft | null> => {
          if (!side) return null;
          const blob = side.sourceBlob || (await urlOrDataToBlob(side.dataUrl));
          return {
            blob,
            corners: side.corners,
            rotation: side.rotation,
            filter: side.filter,
            brightness: side.brightness,
            contrast: side.contrast,
          };
        };
        const serialized: SerializedBatchCardDraft[] = [];
        for (const pair of customerBatch) {
          serialized.push({
            id: pair.id,
            customerName: pair.customerName,
            cardType: pair.cardType,
            front: await serializeSide(pair.front),
            back: await serializeSide(pair.back),
          });
        }
        await saveWorkspaceDraft(
          "pvc-batch",
          `PVC Card Batch (${serialized.length} customer${serialized.length > 1 ? "s" : ""})`,
          serialized.length,
          serialized
        );
      } catch {
        // Ignore quota errors
      }
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [customerBatch]);

  // Resume Saved Draft from IndexedDB when triggered by top Recovery Bar
  const lastResumeIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (!resumeDraftRequest || resumeDraftRequest.id === lastResumeIdRef.current) return;
    lastResumeIdRef.current = resumeDraftRequest.id;

    let cancelled = false;
    (async () => {
      if (resumeDraftRequest.key === "scanner") {
        setStudioMode("doc-scanner");
        const draft = await loadWorkspaceDraft<SerializedDocPageDraft[]>("scanner");
        if (!draft || !Array.isArray(draft.payload) || cancelled) return;
        const restored: ScannedDocPage[] = [];
        for (const item of draft.payload) {
          try {
            const url = createManagedObjectUrl(item.blob);
            const img = await loadHtmlImage(url);
            restored.push({
              id: item.id,
              name: item.name,
              dataUrl: url,
              sourceBlob: item.blob,
              img,
              corners: item.corners,
              rotation: item.rotation,
              filter: item.filter,
              brightness: item.brightness,
              contrast: item.contrast,
              pageSizeId: item.pageSizeId,
              orientation: item.orientation,
              customMm: item.customMm,
              ocrText: item.ocrText,
            });
          } catch {
            // Skip corrupted page
          }
        }
        if (!cancelled && restored.length > 0) {
          setDocPages(restored);
          setActiveDocIdx(0);
          setStatusNotice(`Recovered ${restored.length} scanned page(s) from your last auto-saved session.`);
        }
      } else if (resumeDraftRequest.key === "pvc-batch") {
        setStudioMode("id-card");
        const draft = await loadWorkspaceDraft<SerializedBatchCardDraft[]>("pvc-batch");
        if (!draft || !Array.isArray(draft.payload) || cancelled) return;
        const restoreSide = async (s: SerializedCardSideDraft | null): Promise<CardSideData | null> => {
          if (!s) return null;
          const url = createManagedObjectUrl(s.blob);
          const img = await loadHtmlImage(url);
          return {
            dataUrl: url,
            sourceBlob: s.blob,
            img,
            corners: s.corners,
            rotation: s.rotation,
            filter: s.filter,
            brightness: s.brightness,
            contrast: s.contrast,
          };
        };
        const restoredPairs: BatchCardPair[] = [];
        for (const pair of draft.payload) {
          try {
            restoredPairs.push({
              id: pair.id,
              customerName: pair.customerName,
              cardType: pair.cardType,
              front: await restoreSide(pair.front),
              back: await restoreSide(pair.back),
            });
          } catch {
            // skip
          }
        }
        if (!cancelled && restoredPairs.length > 0) {
          setCustomerBatch(restoredPairs);
          setSheetLayout("multi-batch");
          setStatusNotice(`Recovered ${restoredPairs.length} customer PVC card(s) from your last session.`);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [resumeDraftRequest]);

  const activeCardDims =
    sizePresetId === "custom"
      ? { wMm: Math.max(40, Math.min(180, customCardMm.w || 85.6)), hMm: Math.max(30, Math.min(140, customCardMm.h || 54)) }
      : {
          wMm: CARD_SIZE_PRESETS.find((p) => p.id === sizePresetId)!.wMm,
          hMm: CARD_SIZE_PRESETS.find((p) => p.id === sizePresetId)!.hMm,
        };

  const loadSideFromDataUrl = async (side: "front" | "back", srcUrl: string, sourceBlob?: Blob) => {
    const img = await loadHtmlImage(srcUrl);
    const detected = detectDocumentQuad(img);
    const data: CardSideData = {
      dataUrl: srcUrl,
      sourceBlob,
      img,
      corners: detected,
      rotation: 0,
      filter: "smart-card",
      brightness: 0,
      contrast: 0,
    };
    if (side === "front") {
      setFrontCard(data);
      setEditingSide("front");
    } else {
      setBackCard(data);
      setEditingSide("back");
    }
    setStatusNotice(null);
  };

  const handleUploadCardFile = async (side: "front" | "back", file: File | null) => {
    if (!file || !file.type.startsWith("image/")) return;
    const objUrl = createManagedObjectUrl(file);
    await loadSideFromDataUrl(side, objUrl, file);
  };

  const updateActiveCard = (patch: Partial<CardSideData>) => {
    if (editingSide === "front") {
      setFrontCard((prev) => (prev ? { ...prev, ...patch } : prev));
    } else {
      setBackCard((prev) => (prev ? { ...prev, ...patch } : prev));
    }
  };

  const handleAddCurrentCardToBatch = () => {
    if (!frontCard && !backCard) return;
    if (customerBatch.length >= 4) {
      setStatusNotice("A4 sheet holds up to 4 customer Front+Back pairs. Remove one or export this sheet first.");
      return;
    }
    const label = batchCustomerName.trim() || `Customer #${customerBatch.length + 1}`;
    const newPair: BatchCardPair = {
      id: `pair-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      customerName: label,
      cardType: batchCardType,
      front: frontCard ? { ...frontCard, corners: frontCard.corners.map((p) => ({ ...p })) as QuadCorners } : null,
      back: backCard ? { ...backCard, corners: backCard.corners.map((p) => ({ ...p })) as QuadCorners } : null,
    };
    setCustomerBatch((prev) => [...prev, newPair]);
    setSheetLayout("multi-batch");
    setBatchCustomerName("");
    setFrontCard(null);
    setBackCard(null);
    setEditingSide("front");
    setStatusNotice(`Added "${label} (${batchCardType})" to Multi-Customer A4 Batch (${customerBatch.length + 1}/4). Upload next customer's card.`);
  };

  const handleRemoveBatchPair = (pairId: string) => {
    const target = customerBatch.find((p) => p.id === pairId);
    const next = customerBatch.filter((p) => p.id !== pairId);
    setCustomerBatch(next);
    if (target) {
      revokeManagedObjectUrl(target.front?.dataUrl);
      revokeManagedObjectUrl(target.back?.dataUrl);
    }
    if (next.length === 0) {
      void clearWorkspaceDraft("pvc-batch");
    }
  };

  // Render exact 300 DPI flattened cards & live A4 print sheet preview whenever ID card parameters change
  const renderIdCardSheet = useCallback(
    (targetCanvas: HTMLCanvasElement, dpi: number) => {
      const pxPerMm = dpi / 25.4;
      const a4W = Math.round(210 * pxPerMm);
      const a4H = Math.round(297 * pxPerMm);
      targetCanvas.width = a4W;
      targetCanvas.height = a4H;
      const ctx = targetCanvas.getContext("2d");
      if (!ctx) return;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, a4W, a4H);

      const calibScale = Math.max(0.95, Math.min(1.05, (printerCalib.scalePct || 100) / 100));
      ctx.save();
      if (Math.abs(calibScale - 1) > 0.0005) {
        ctx.translate(a4W / 2, a4H / 2);
        ctx.scale(calibScale, calibScale);
        ctx.translate(-a4W / 2, -a4H / 2);
      }

      const cardW = Math.round(activeCardDims.wMm * pxPerMm);
      const cardH = Math.round(activeCardDims.hMm * pxPerMm);
      const gapPx = Math.round(gapMm * pxPerMm);
      const calibShiftX = Math.round(printerCalib.offsetXmm * pxPerMm);
      const calibShiftY = Math.round(printerCalib.offsetYmm * pxPerMm);
      const topMargin = Math.round(16 * pxPerMm) + calibShiftY;

      const warpSide = (side: CardSideData | null) =>
        side
          ? warpAndEnhanceDocument(side.img, side.corners, cardW, cardH, {
              rotation: side.rotation,
              filter: side.filter,
              brightness: side.brightness,
              contrast: side.contrast,
            })
          : null;

      const frontFlat = warpSide(frontCard);
      const backFlat = warpSide(backCard);

      if (dpi >= 250) {
        frontFlatCanvasRef.current = frontFlat;
        backFlatCanvasRef.current = backFlat;
      }

      const drawCardSlot = (
        src: HTMLCanvasElement | null,
        x: number,
        y: number,
        placeholderLabel: string
      ) => {
        ctx.save();
        const radius = roundedBorder ? Math.round(3.18 * pxPerMm) : 0;

        const traceRoundedRect = () => {
          ctx.beginPath();
          if (radius > 0) {
            if (typeof ctx.roundRect === "function") {
              ctx.roundRect(x, y, cardW, cardH, radius);
            } else {
              const r = Math.min(radius, cardW / 2, cardH / 2);
              ctx.moveTo(x + r, y);
              ctx.arcTo(x + cardW, y, x + cardW, y + cardH, r);
              ctx.arcTo(x + cardW, y + cardH, x, y + cardH, r);
              ctx.arcTo(x, y + cardH, x, y, r);
              ctx.arcTo(x, y, x + cardW, y, r);
              ctx.closePath();
            }
          } else {
            ctx.rect(x, y, cardW, cardH);
          }
        };

        if (src) {
          traceRoundedRect();
          ctx.save();
          ctx.clip();
          if (idPrintTone === "bw") {
            ctx.filter = "grayscale(100%) contrast(110%)";
          }
          ctx.drawImage(src, x, y, cardW, cardH);
          ctx.filter = "none";
          ctx.restore();

          traceRoundedRect();
          ctx.strokeStyle = "#94a3b8";
          ctx.lineWidth = Math.max(1, Math.round(dpi / 150));
          ctx.stroke();
        } else {
          traceRoundedRect();
          ctx.fillStyle = "#f8fafc";
          ctx.fill();
          ctx.setLineDash([Math.max(4, Math.round(dpi / 25)), Math.max(3, Math.round(dpi / 35))]);
          ctx.strokeStyle = "#cbd5e1";
          ctx.lineWidth = Math.max(1, Math.round(dpi / 140));
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = "#94a3b8";
          ctx.font = `600 ${Math.max(11, Math.round(cardH * 0.085))}px "Plus Jakarta Sans", sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(placeholderLabel, x + cardW / 2, y + cardH / 2);
        }

        if (showCutMarks) {
          const mark = Math.round(3.5 * pxPerMm);
          const off = Math.round(1.2 * pxPerMm);
          ctx.strokeStyle = "#64748b";
          ctx.lineWidth = Math.max(1, Math.round(dpi / 180));
          ctx.beginPath();
          ctx.moveTo(x - off - mark, y);
          ctx.lineTo(x - off, y);
          ctx.moveTo(x, y - off - mark);
          ctx.lineTo(x, y - off);
          ctx.moveTo(x + cardW + off, y);
          ctx.lineTo(x + cardW + off + mark, y);
          ctx.moveTo(x + cardW, y - off - mark);
          ctx.lineTo(x + cardW, y - off);
          ctx.moveTo(x - off - mark, y + cardH);
          ctx.lineTo(x - off, y + cardH);
          ctx.moveTo(x, y + cardH + off);
          ctx.lineTo(x, y + cardH + off + mark);
          ctx.moveTo(x + cardW + off, y + cardH);
          ctx.lineTo(x + cardW + off + mark, y + cardH);
          ctx.moveTo(x + cardW, y + cardH + off);
          ctx.lineTo(x + cardW, y + cardH + off + mark);
          ctx.stroke();
        }
        ctx.restore();
      };

      if (sheetLayout === "multi-batch" && customerBatch.length > 0) {
        const totalPairW = cardW * 2 + gapPx;
        const startX = Math.round((a4W - totalPairW) / 2) + calibShiftX;
        const rowPairs: Array<{ label: string; front: HTMLCanvasElement | null; back: HTMLCanvasElement | null }> =
          customerBatch.map((pair) => ({
            label: `${pair.customerName} (${pair.cardType})`,
            front: warpSide(pair.front),
            back: warpSide(pair.back),
          }));
        // Also preview the active unsaved customer if room remains on sheet
        if ((frontFlat || backFlat) && rowPairs.length < 4) {
          rowPairs.push({
            label: `${batchCustomerName.trim() || "Current Card"} (${batchCardType})`,
            front: frontFlat,
            back: backFlat,
          });
        }
        rowPairs.slice(0, 4).forEach((entry, row) => {
          const y = topMargin + row * (cardH + gapPx);
          if (y + cardH > a4H - Math.round(6 * pxPerMm)) return;
          drawCardSlot(entry.front, startX, y, `${entry.label} · FRONT`);
          drawCardSlot(entry.back, startX + cardW + gapPx, y, `${entry.label} · BACK`);
        });
      } else if (sheetLayout === "stacked") {
        const startX = Math.round((a4W - cardW) / 2) + calibShiftX;
        drawCardSlot(frontFlat, startX, topMargin, "FRONT SIDE (85.6 × 54 mm)");
        drawCardSlot(backFlat, startX, topMargin + cardH + gapPx, "BACK SIDE (85.6 × 54 mm)");
      } else {
        const pairCount = sheetLayout === "side-by-side" ? 1 : Math.min(4, Math.max(1, bulkPairs));
        const totalPairW = cardW * 2 + gapPx;
        const startX = Math.round((a4W - totalPairW) / 2) + calibShiftX;
        for (let row = 0; row < pairCount; row++) {
          const y = topMargin + row * (cardH + gapPx);
          if (y + cardH > a4H - Math.round(8 * pxPerMm)) break;
          drawCardSlot(frontFlat, startX, y, "FRONT SIDE");
          drawCardSlot(backFlat, startX + cardW + gapPx, y, "BACK SIDE");
        }
      }
      ctx.restore();
    },
    [
      frontCard,
      backCard,
      customerBatch,
      batchCustomerName,
      batchCardType,
      activeCardDims.wMm,
      activeCardDims.hMm,
      sheetLayout,
      bulkPairs,
      gapMm,
      showCutMarks,
      roundedBorder,
      idPrintTone,
      printerCalib.offsetXmm,
      printerCalib.offsetYmm,
      printerCalib.scalePct,
    ]
  );

  useEffect(() => {
    if (studioMode !== "id-card") return;
    const canvas = sheetPreviewCanvasRef.current;
    if (!canvas) return;
    const timer = window.setTimeout(() => {
      renderIdCardSheet(canvas, 260);
    }, 35);
    return () => window.clearTimeout(timer);
  }, [studioMode, renderIdCardSheet]);

  const buildHighResA4SheetPdfBytes = async (): Promise<Uint8Array> => {
    const hiCanvas = document.createElement("canvas");
    renderIdCardSheet(hiCanvas, 300);
    const dataUrl = hiCanvas.toDataURL("image/jpeg", 0.95);
    const base64 = dataUrl.split(",")[1];
    const jpgBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

    const pdf = await PDFDocument.create();
    const ptPerMm = 72 / 25.4;
    const page = pdf.addPage([210 * ptPerMm, 297 * ptPerMm]);
    const embedded = await pdf.embedJpg(jpgBytes);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: 210 * ptPerMm,
      height: 297 * ptPerMm,
    });
    return await pdf.save({ useObjectStreams: true });
  };

  const hasAnyIdSheetContent = Boolean(frontCard || backCard || customerBatch.length > 0);

  const handleDownloadIdSheetPdf = async () => {
    if (!hasAnyIdSheetContent) return;
    setIsExporting(true);
    try {
      const pdfBytes = await buildHighResA4SheetPdfBytes();
      const filename = `ID_Card_CR80_A4_300DPI.pdf`;
      downloadPdfBytes(pdfBytes, filename);
      void saveReprintJob({
        category: "pvc-sheet",
        title:
          customerBatch.length > 0
            ? `ID Card Sheet (${customerBatch.length} batch cards)`
            : `ID Card A4 Sheet (${activeCardDims.wMm}×${activeCardDims.hMm}mm)`,
        subtitle: `A4 300 DPI · ${sheetLayout}`,
        filename,
        mimeType: "application/pdf",
        blob: new Blob([pdfBytes as BlobPart], { type: "application/pdf" }),
      });
      setStatusNotice(`Downloaded 300 DPI A4 Print Sheet PDF (${formatBytes(pdfBytes.byteLength)}).`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadIdSheetDocx = async () => {
    if (!hasAnyIdSheetContent) return;
    setIsExporting(true);
    try {
      const hiCanvas = document.createElement("canvas");
      renderIdCardSheet(hiCanvas, 260);
      const dataUrl = hiCanvas.toDataURL("image/jpeg", 0.94);
      const base64 = dataUrl.split(",")[1];
      const jpegBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const blob = await buildScannedDocxBlob([
        {
          jpegBytes,
          imgWidthPx: hiCanvas.width,
          imgHeightPx: hiCanvas.height,
          pageWidthMm: 210,
          pageHeightMm: 297,
          marginMm: 0,
          label: "ID Card A4 Sheet",
        },
      ]);
      downloadBlob(blob, "ID_Card_CR80_A4_Sheet.docx");
      setStatusNotice(`Downloaded Word document (.docx · ${formatBytes(blob.size)}).`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadIdSheetPng = () => {
    if (!hasAnyIdSheetContent) return;
    const hiCanvas = document.createElement("canvas");
    renderIdCardSheet(hiCanvas, 300);
    hiCanvas.toBlob((blob) => {
      if (blob) {
        downloadBlob(blob, "ID_Card_CR80_A4_300DPI.png");
        setStatusNotice(`Downloaded 300 DPI A4 Sheet PNG (${formatBytes(blob.size)}).`);
      }
    }, "image/png");
  };

  const handleShareIdSheetPng = () => {
    if (!hasAnyIdSheetContent) return;
    const hiCanvas = document.createElement("canvas");
    renderIdCardSheet(hiCanvas, 300);
    hiCanvas.toBlob(async (blob) => {
      if (!blob) return;
      const outcome = await shareOrDownloadBlob(
        blob,
        `ID_Card_${batchCardType.replace(/\s+/g, "_")}_A4_300DPI.png`,
        `${batchCardType} Print Sheet (300 DPI)`
      );
      if (outcome === "downloaded") {
        setStatusNotice(`Saved 300 DPI A4 PNG (${formatBytes(blob.size)}).`);
      }
    }, "image/png");
  };

  const handleApplyIndianCardTemplate = (tpl: IndianIdCardTemplate) => {
    setBatchCardType(tpl.cardType);
    setSizePresetId(tpl.sizePresetId);
    if (tpl.sizePresetId === "custom") {
      setCustomCardMm({ w: tpl.wMm, h: tpl.hMm });
    }
    setFrontCard((prev) => (prev ? { ...prev, filter: tpl.recommendedFilter } : prev));
    setBackCard((prev) => (prev ? { ...prev, filter: tpl.recommendedFilter } : prev));
    setStatusNotice(`${tpl.label}: ${tpl.printTip}`);
  };

  const handleDownloadIndividualCard = (side: "front" | "back") => {
    const card = side === "front" ? frontCard : backCard;
    if (!card) return;
    const pxPerMm = 300 / 25.4;
    const flat = warpAndEnhanceDocument(
      card.img,
      card.corners,
      Math.round(activeCardDims.wMm * pxPerMm),
      Math.round(activeCardDims.hMm * pxPerMm),
      {
        rotation: card.rotation,
        filter: card.filter,
        brightness: card.brightness,
        contrast: card.contrast,
      }
    );
    flat.toBlob((blob) => {
      if (blob) downloadBlob(blob, `ID_Card_${side.toUpperCase()}_300DPI.png`);
    }, "image/png");
  };

  const handlePrintA4Sheet = () => {
    if (!hasAnyIdSheetContent) return;
    const hiCanvas = document.createElement("canvas");
    renderIdCardSheet(hiCanvas, 300);
    const imgUrl = hiCanvas.toDataURL("image/png");
    const filename = "ID_Card_CR80_A4_300DPI.pdf";
    void printStudio.openPrintStudio({
      pages: [{ dataUrl: imgUrl, widthMm: 210, heightMm: 297 }],
      paperId: "a4",
      paperShortName: "A4",
      paperWidthMm: 210,
      paperHeightMm: 297,
      orientation: "portrait",
      totalPhotosCount: Math.max(1, customerBatch.length || 1),
      photoSizeLabel: `${activeCardDims.wMm}×${activeCardDims.hMm} mm ID`,
      title: "Print ID Card A4 Sheet",
      onError: (msg) => setStatusNotice(msg),
      onAfterPrint: (pages) => {
        void buildSheetPdfBlob(pages)
          .then((blob) =>
            saveReprintJob({
              category: "pvc-sheet",
              title:
                customerBatch.length > 0
                  ? `ID Card Sheet (${customerBatch.length} batch cards)`
                  : `ID Card A4 Sheet (${activeCardDims.wMm}×${activeCardDims.hMm}mm)`,
              subtitle: `A4 300 DPI · ${sheetLayout}`,
              filename,
              mimeType: "application/pdf",
              blob,
            })
          )
          .catch(() => {
            // Reprint filing is non-fatal; printing continues normally.
          });
      },
    });
  };

  const handleSendIdSheetToPdfStudio = async () => {
    if (!onSendToPdfStudio || !hasAnyIdSheetContent) return;
    setIsExporting(true);
    try {
      const pdfBytes = await buildHighResA4SheetPdfBytes();
      const file = new File([pdfBytes as BlobPart], "ID_Card_CR80_A4_Sheet.pdf", {
        type: "application/pdf",
      });
      onSendToPdfStudio(file);
    } finally {
      setIsExporting(false);
    }
  };

  // ========== MODE B: MULTI-DOCUMENT SCANNER HANDLERS ==========
  const createScannedDocPage = async (
    srcUrl: string,
    name: string,
    options?: {
      skipAutoQuad?: boolean;
      defaultFilter?: ScanFilterPreset;
      defaultSizeId?: DocPageSizeId;
      sourceBlob?: Blob;
    }
  ): Promise<ScannedDocPage> => {
    const img = await loadHtmlImage(srcUrl);
    const quad: QuadCorners = options?.skipAutoQuad
      ? [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
          { x: 0, y: 1 },
        ]
      : detectDocumentQuad(img);

    const isLandscapeImg = img.naturalWidth > img.naturalHeight * 1.08;
    const baseSize = options?.defaultSizeId || (activeDocPage?.pageSizeId ?? "a4");
    const preset = DOC_PAGE_SIZE_PRESETS.find((p) => p.id === baseSize);

    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      dataUrl: srcUrl,
      sourceBlob: options?.sourceBlob,
      img,
      corners: quad,
      rotation: 0,
      filter: options?.defaultFilter ?? "clean-scan",
      brightness: 0,
      contrast: 0,
      pageSizeId: baseSize,
      orientation:
        baseSize === "id-card"
          ? "landscape"
          : isLandscapeImg
          ? "landscape"
          : preset?.defaultOrient || "portrait",
      customMm: { w: 210, h: 297 },
    };
  };

  const addDocScanFromDataUrl = async (
    dataUrl: string,
    name: string,
    options?: {
      skipAutoQuad?: boolean;
      defaultFilter?: ScanFilterPreset;
      defaultSizeId?: DocPageSizeId;
      sourceBlob?: Blob;
    }
  ) => {
    let url = dataUrl;
    let blob = options?.sourceBlob;
    if (!blob && dataUrl.startsWith("data:")) {
      try {
        blob = await urlOrDataToBlob(dataUrl);
        url = createManagedObjectUrl(blob);
      } catch {
        // fallback to dataUrl
      }
    }
    const page = await createScannedDocPage(url, name, { ...options, sourceBlob: blob });
    commitDocPagesEdit((prev) => {
      const next = [...prev, page];
      setActiveDocIdx(next.length - 1);
      return next;
    });
  };

  const importPdfFileIntoScanner = async (file: File) => {
    const buf = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
    const pdfDoc = await loadingTask.promise;
    try {
      const maxPagesToImport = Math.min(pdfDoc.numPages, 30);
      const imported: ScannedDocPage[] = [];

      for (let p = 1; p <= maxPagesToImport; p++) {
        const page = await pdfDoc.getPage(p);
        const viewport = page.getViewport({ scale: 1.8 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          canvas.width = 0;
          canvas.height = 0;
          continue;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.92));
        const srcUrl = blob ? createManagedObjectUrl(blob) : canvas.toDataURL("image/jpeg", 0.92);
        canvas.width = 0;
        canvas.height = 0;
        const scanned = await createScannedDocPage(srcUrl, `${file.name} (P${p})`, {
          skipAutoQuad: true,
          defaultFilter: "original",
          defaultSizeId: "auto",
          sourceBlob: blob || undefined,
        });
        imported.push(scanned);
      }

      if (imported.length > 0) {
        commitDocPagesEdit((prev) => {
          const next = [...prev, ...imported];
          setActiveDocIdx(prev.length);
          return next;
        });
        setStatusNotice(
          `Imported ${imported.length} page(s) from ${file.name}${
            pdfDoc.numPages > maxPagesToImport ? ` (first ${maxPagesToImport} pages)` : ""
          }.`
        );
      }
    } finally {
      await pdfDoc.cleanup().catch(() => {});
      await loadingTask.destroy().catch(() => {});
    }
  };

  const handleUploadDocFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList) return;
    const files: File[] = Array.isArray(fileList) ? fileList : Array.from(fileList);
    if (files.length === 0) return;

    setIsImportingFiles(true);
    setStatusNotice(null);
    try {
      let addedCount = 0;
      for (const file of files) {
        if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
          await importPdfFileIntoScanner(file);
        } else if (file.type.startsWith("image/")) {
          const objUrl = createManagedObjectUrl(file);
          await addDocScanFromDataUrl(objUrl, file.name, { sourceBlob: file });
          addedCount++;
        }
      }
      if (addedCount > 0) {
        setStatusNotice(`Added ${addedCount} scanned document page(s). Drag corners or apply filters to clean.`);
      }
    } catch (err) {
      console.error("Document import error:", err);
      setStatusNotice("Could not import one or more files. Please choose standard JPG, PNG, or unlocked PDF files.");
    } finally {
      setIsImportingFiles(false);
    }
  };

  // Keep latest file uploader in ref for background Auto-Watch Folder & Ctrl+V paste
  const uploadDocFilesRef = useRef(handleUploadDocFiles);
  uploadDocFilesRef.current = handleUploadDocFiles;

  const stopWatchPrinterFolder = useCallback(() => {
    if (watchPollTimerRef.current !== null) {
      window.clearInterval(watchPollTimerRef.current);
      watchPollTimerRef.current = null;
    }
    watchedDirHandleRef.current = null;
    watchedSeenFilesRef.current.clear();
    setWatchedFolderName(null);
  }, []);

  const startWatchPrinterFolder = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    const picker = (window as unknown as {
      showDirectoryPicker?: () => Promise<{
        name: string;
        values: () => AsyncIterable<{ kind: string; name: string; getFile: () => Promise<File> }>;
      }>;
    }).showDirectoryPicker;

    if (typeof picker !== "function") {
      return {
        ok: false,
        message:
          "Live folder watching requires Chrome or Edge desktop. Use the USB/WIA Scanner Bridge or Pick Already Scanned Files instead.",
      };
    }

    try {
      const dirHandle = await picker();
      stopWatchPrinterFolder();

      const seen = new Set<string>();
      for await (const entry of dirHandle.values()) {
        if (entry.kind === "file") {
          seen.add(entry.name);
        }
      }

      watchedDirHandleRef.current = dirHandle;
      watchedSeenFilesRef.current = seen;
      setWatchedFolderName(dirHandle.name);

      watchPollTimerRef.current = window.setInterval(async () => {
        if (isPollingFolderRef.current || !watchedDirHandleRef.current) return;
        isPollingFolderRef.current = true;
        try {
          const newFiles: File[] = [];
          for await (const entry of watchedDirHandleRef.current.values()) {
            if (entry.kind !== "file") continue;
            if (watchedSeenFilesRef.current.has(entry.name)) continue;
            const lower = entry.name.toLowerCase();
            if (!/\.(jpe?g|png|webp|bmp|pdf)$/i.test(lower)) continue;
            const file = await entry.getFile();
            if (file.size > 512) {
              watchedSeenFilesRef.current.add(entry.name);
              newFiles.push(file);
            }
          }
          if (newFiles.length > 0) {
            await uploadDocFilesRef.current(newFiles);
            setStatusNotice(
              `Auto-imported ${newFiles.length} new scan(s) from "${watchedDirHandleRef.current.name}".`
            );
          }
        } catch {
          // ignore transient file lock while printer is still writing scan
        } finally {
          isPollingFolderRef.current = false;
        }
      }, 1600);

      setStatusNotice(
        `Watching "${dirHandle.name}" — press SCAN on your printer and new pages will load automatically.`
      );
      return {
        ok: true,
        message: `Live watching "${dirHandle.name}". Press Scan on your printer now — new pages will appear automatically.`,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { ok: false, message: "Folder selection cancelled." };
      }
      if (err instanceof DOMException && err.name === "SecurityError") {
        return {
          ok: false,
          message:
            "Folder picker is blocked inside an embedded preview frame. Open the app in a direct browser tab for Auto-Watch, or use USB/WIA Scanner Bridge.",
        };
      }
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Could not access scanner folder.",
      };
    }
  }, [stopWatchPrinterFolder]);

  // Cleanup folder watcher on unmount
  useEffect(() => {
    return () => {
      if (watchPollTimerRef.current !== null) {
        window.clearInterval(watchPollTimerRef.current);
      }
    };
  }, []);

  // Support Ctrl+V pasting scanned images from Windows Scan / HP Smart / Snipping Tool
  useEffect(() => {
    if (studioMode !== "doc-scanner") return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        uploadDocFilesRef.current(imageFiles);
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [studioMode]);

  const activeDocPage = docPages[activeDocIdx] || null;
  const activeDocDims = useMemo(
    () => (activeDocPage ? resolveDocPageDimsMm(activeDocPage) : { wMm: 210, hMm: 297, tag: "A4" }),
    [activeDocPage]
  );

  const updateActiveDocPage = (patch: Partial<ScannedDocPage>) => {
    commitDocPagesEdit((prev) => prev.map((p, idx) => (idx === activeDocIdx ? { ...p, ...patch } : p)));
  };

  const deleteActiveDocPage = useCallback(() => {
    if (docPages.length === 0) return;
    const victim = docPages[activeDocIdx];
    const nextLen = docPages.length - 1;
    commitDocPagesEdit((prev) => prev.filter((_, i) => i !== activeDocIdx));
    setActiveDocIdx((i) => Math.max(0, Math.min(nextLen - 1, i)));
    if (nextLen === 0) {
      clearWorkspaceDraft("scanner");
    }
    if (victim?.dataUrl?.startsWith("blob:")) {
      // Keep object URL alive while undo stack might restore it; browser clears on tab close
    }
  }, [docPages, activeDocIdx, commitDocPagesEdit]);

  // Operator Keyboard Shortcuts (Ctrl+P Print Preview, Ctrl+Z/Y Undo/Redo, Arrows, Delete)
  useStudioShortcuts({
    enabled: !cameraTarget && !printerScanTarget,
    onPrint: () => {
      if (studioMode === "doc-scanner" && docPages.length > 0) {
        setDocViewMode((v) => (v === "print-preview" ? "editor" : "print-preview"));
      } else if (studioMode === "id-card" && hasAnyIdSheetContent) {
        handlePrintA4Sheet();
      }
    },
    onUndo: studioMode === "doc-scanner" ? handleDocUndo : handleIdUndo,
    onRedo: studioMode === "doc-scanner" ? handleDocRedo : handleIdRedo,
    onPrevPage:
      studioMode === "doc-scanner" && docPages.length > 1
        ? () => {
            if (docViewMode === "print-preview") {
              setPrintSheetIdx((i) => Math.max(0, i - 1));
            } else {
              setActiveDocIdx((i) => Math.max(0, i - 1));
            }
          }
        : undefined,
    onNextPage:
      studioMode === "doc-scanner" && docPages.length > 1
        ? () => {
            if (docViewMode === "print-preview") {
              setPrintSheetIdx((i) => Math.min(printSheetGroups.length - 1, i + 1));
            } else {
              setActiveDocIdx((i) => Math.min(docPages.length - 1, i + 1));
            }
          }
        : undefined,
    onDelete:
      studioMode === "doc-scanner" && docViewMode === "editor" && docPages.length > 0
        ? deleteActiveDocPage
        : undefined,
  });

  // Register both Document Scanner & ID Card Maker Undo/Redo with the universal top navbar
  useRegisterStudioHistory(
    studioMode === "doc-scanner"
      ? {
          canUndo: docUndoStack.length > 0,
          canRedo: docRedoStack.length > 0,
          undo: handleDocUndo,
          redo: handleDocRedo,
          label: "Document Edit",
        }
      : {
          canUndo: idUndoStack.length > 0,
          canRedo: idRedoStack.length > 0,
          undo: handleIdUndo,
          redo: handleIdRedo,
          label: "ID Card Edit",
        }
  );

  const [mobileToolsOpen, setMobileToolsOpen] = useState<boolean>(false);

  const applyActiveSettingsToAllPages = () => {
    if (!activeDocPage || docPages.length <= 1) return;
    commitDocPagesEdit((prev) =>
      prev.map((pg) => ({
        ...pg,
        filter: activeDocPage.filter,
        brightness: activeDocPage.brightness,
        contrast: activeDocPage.contrast,
        pageSizeId: activeDocPage.pageSizeId,
        orientation: activeDocPage.orientation,
        customMm: { ...activeDocPage.customMm },
      }))
    );
    setStatusNotice(`Applied ${activeDocDims.tag} size & "${FILTER_PRESETS.find((f) => f.id === activeDocPage.filter)?.label}" filter to all ${docPages.length} pages.`);
  };

  const duplicateActiveDocPage = () => {
    if (!activeDocPage) return;
    const copy: ScannedDocPage = {
      ...activeDocPage,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: `${activeDocPage.name} (Copy)`,
      corners: activeDocPage.corners.map((p) => ({ ...p })) as QuadCorners,
      customMm: { ...activeDocPage.customMm },
    };
    commitDocPagesEdit((prev) => {
      const next = [...prev];
      next.splice(activeDocIdx + 1, 0, copy);
      return next;
    });
    setActiveDocIdx(activeDocIdx + 1);
  };

  // Live preview of flattened active scanned document page in Editor view (high-DPI for clear reading)
  useEffect(() => {
    if (studioMode !== "doc-scanner" || docViewMode !== "editor" || !activeDocPage) {
      if (!activeDocPage) setDocPreviewUrl(null);
      return;
    }
    const timer = window.setTimeout(() => {
      const { canvas } = renderFlattenedDocPage(activeDocPage, 220);
      setDocPreviewUrl(canvas.toDataURL("image/png"));
    }, 45);
    return () => window.clearTimeout(timer);
  }, [studioMode, docViewMode, activeDocPage]);

  // Build logical print sheets (supports Match Size, Force A4/Legal/Letter/A5, and 2-Up Paper Saver!)
  const printSelectedPages = useMemo(() => {
    if (docPages.length === 0) return [];
    if (printRangeMode === "current" && activeDocPage) return [activeDocPage];
    return docPages;
  }, [docPages, printRangeMode, activeDocPage]);

  const printSheetGroups = useMemo(() => {
    const groups: ScannedDocPage[][] = [];
    const perSheet = printPagesPerSheet;
    for (let i = 0; i < printSelectedPages.length; i += perSheet) {
      groups.push(printSelectedPages.slice(i, i + perSheet));
    }
    return groups;
  }, [printSelectedPages, printPagesPerSheet]);

  const safePrintSheetIdx = Math.min(printSheetIdx, Math.max(0, printSheetGroups.length - 1));

  useEffect(() => {
    if (printSheetIdx > Math.max(0, printSheetGroups.length - 1)) {
      setPrintSheetIdx(Math.max(0, printSheetGroups.length - 1));
    }
  }, [printSheetIdx, printSheetGroups.length]);

  const resolvePrintSheetDimsMm = useCallback(
    (group: ScannedDocPage[]): { wMm: number; hMm: number; label: string } => {
      const first = group[0];
      if (!first) return { wMm: 210, hMm: 297, label: "A4 Portrait" };

      if (printPagesPerSheet === 2) {
        const target =
          printPaperTarget === "match"
            ? PRINT_PAPER_TARGETS[1]
            : PRINT_PAPER_TARGETS.find((p) => p.id === printPaperTarget) || PRINT_PAPER_TARGETS[1];
        // 2-Up looks cleanest side-by-side on Landscape paper
        const longS = Math.max(target.wMm, target.hMm);
        const shortS = Math.min(target.wMm, target.hMm);
        return { wMm: longS, hMm: shortS, label: `${target.id.toUpperCase()} Landscape (2-Up)` };
      }

      if (printPaperTarget === "match") {
        const dims = resolveDocPageDimsMm(first);
        return {
          wMm: dims.wMm,
          hMm: dims.hMm,
          label: `${dims.tag} (${dims.wMm.toFixed(0)}×${dims.hMm.toFixed(0)} mm)`,
        };
      }

      const target = PRINT_PAPER_TARGETS.find((p) => p.id === printPaperTarget) || PRINT_PAPER_TARGETS[1];
      const pageDims = resolveDocPageDimsMm(first);
      const isPageLandscape = pageDims.wMm > pageDims.hMm * 1.05;
      const shortS = Math.min(target.wMm, target.hMm);
      const longS = Math.max(target.wMm, target.hMm);
      return {
        wMm: isPageLandscape ? longS : shortS,
        hMm: isPageLandscape ? shortS : longS,
        label: `${target.id.toUpperCase()} ${isPageLandscape ? "Landscape" : "Portrait"}`,
      };
    },
    [printPagesPerSheet, printPaperTarget]
  );

  const renderDocPrintSheetCanvas = useCallback(
    (
      group: ScannedDocPage[],
      dpi: number,
      targetCanvas?: HTMLCanvasElement
    ): { canvas: HTMLCanvasElement; wMm: number; hMm: number; label: string } => {
      const sheet = resolvePrintSheetDimsMm(group);
      const pxPerMm = dpi / 25.4;
      const rawW = Math.round(sheet.wMm * pxPerMm);
      const rawH = Math.round(sheet.hMm * pxPerMm);
      const maxDim = dpi >= 220 ? 2600 : 1400;
      const scale = Math.min(1, maxDim / Math.max(rawW, rawH, 1));
      const canvasW = Math.max(240, Math.round(rawW * scale));
      const canvasH = Math.max(240, Math.round(rawH * scale));
      const effPxPerMm = canvasW / sheet.wMm;

      const canvas = targetCanvas || document.createElement("canvas");
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvasW, canvasH);

      const marginPx = Math.round(docPdfMarginMm * effPxPerMm);
      const shiftXPx = Math.round(printerCalib.offsetXmm * effPxPerMm);
      const shiftYPx = Math.round(printerCalib.offsetYmm * effPxPerMm);
      const toneFilter = printForceBw ? "grayscale(100%) contrast(112%)" : "none";
      const calibScale = Math.max(0.95, Math.min(1.05, (printerCalib.scalePct || 100) / 100));

      ctx.save();
      if (Math.abs(calibScale - 1) > 0.0005) {
        ctx.translate(canvasW / 2, canvasH / 2);
        ctx.scale(calibScale, calibScale);
        ctx.translate(-canvasW / 2, -canvasH / 2);
      }

      if (group.length === 1 && printPagesPerSheet === 1) {
        const { canvas: flat } = renderFlattenedDocPage(group[0], dpi);
        ctx.save();
        ctx.filter = toneFilter;
        const boxW = Math.max(10, canvasW - marginPx * 2);
        const boxH = Math.max(10, canvasH - marginPx * 2);
        if (docScaleMode === "fill") {
          ctx.drawImage(flat, marginPx + shiftXPx, marginPx + shiftYPx, boxW, boxH);
        } else {
          drawImageContain(ctx, flat, marginPx + shiftXPx, marginPx + shiftYPx, boxW, boxH);
        }
        ctx.filter = "none";
        ctx.restore();
      } else {
        // 2-Up side-by-side sheet
        const centerGapPx = Math.round(6 * effPxPerMm);
        const slotW = Math.max(10, (canvasW - marginPx * 2 - centerGapPx) / 2);
        const slotH = Math.max(10, canvasH - marginPx * 2);

        group.slice(0, 2).forEach((pg, slotIdx) => {
          const { canvas: flat } = renderFlattenedDocPage(pg, dpi);
          const x = marginPx + slotIdx * (slotW + centerGapPx) + shiftXPx;
          ctx.save();
          ctx.filter = toneFilter;
          drawImageContain(ctx, flat, x, marginPx + shiftYPx, slotW, slotH);
          ctx.filter = "none";
          ctx.restore();
        });

        // Subtle center fold guide line for 2-up printouts
        ctx.save();
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = Math.max(1, Math.round(effPxPerMm * 0.25));
        ctx.setLineDash([Math.round(4 * effPxPerMm), Math.round(4 * effPxPerMm)]);
        ctx.beginPath();
        ctx.moveTo(canvasW / 2 + shiftXPx, marginPx + shiftYPx);
        ctx.lineTo(canvasW / 2 + shiftXPx, canvasH - marginPx + shiftYPx);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
      return { canvas, wMm: sheet.wMm, hMm: sheet.hMm, label: sheet.label };
    },
    [
      resolvePrintSheetDimsMm,
      docPdfMarginMm,
      printForceBw,
      printPagesPerSheet,
      docScaleMode,
      printerCalib.offsetXmm,
      printerCalib.offsetYmm,
      printerCalib.scalePct,
    ]
  );

  // Render live WYSIWYG Print Preview sheet canvas whenever in Print Preview mode
  useEffect(() => {
    if (studioMode !== "doc-scanner" || docViewMode !== "print-preview") return;
    const group = printSheetGroups[safePrintSheetIdx];
    const canvas = docPrintCanvasRef.current;
    if (!group || !canvas) return;
    const timer = window.setTimeout(() => {
      renderDocPrintSheetCanvas(group, 260, canvas);
    }, 35);
    return () => window.clearTimeout(timer);
  }, [studioMode, docViewMode, printSheetGroups, safePrintSheetIdx, renderDocPrintSheetCanvas]);

  const handlePrintScannedDocuments = async () => {
    if (printSheetGroups.length === 0) return;
    setIsExporting(true);
    setStatusNotice(null);
    try {
      const targetDpi = printSheetGroups.length > 12 ? 210 : 260;
      const renderedSheets: Array<{ dataUrl: string; widthMm: number; heightMm: number }> = [];
      for (let copy = 0; copy < Math.max(1, Math.min(10, printCopies)); copy++) {
        for (const group of printSheetGroups) {
          const { canvas, wMm, hMm } = renderDocPrintSheetCanvas(group, targetDpi);
          renderedSheets.push({
            dataUrl: canvas.toDataURL("image/png"),
            widthMm: wMm,
            heightMm: hMm,
          });
        }
      }
      const firstW = Number(renderedSheets[0]?.widthMm) || 210;
      const firstH = Number(renderedSheets[0]?.heightMm) || 297;
      const paperId = printPaperTarget === "match" ? "a4" : printPaperTarget;
      const paperShortName = paperId.toUpperCase();
      const filename = `Scanned_Documents_${renderedSheets.length}_Sheets_Print.pdf`;

      await printStudio.openPrintStudio({
        pages: renderedSheets,
        paperId,
        paperShortName,
        paperWidthMm: firstW,
        paperHeightMm: firstH,
        orientation: firstW > firstH ? "landscape" : "portrait",
        totalPhotosCount: renderedSheets.length,
        photoSizeLabel: printPagesPerSheet === 2 ? "2-Up Document" : "Scanned Document",
        title: `Print Scanned Documents (${renderedSheets.length} Sheets)`,
        initialColorMode: printForceBw ? "grayscale" : "color",
        onError: (msg) => setStatusNotice(msg),
        onAfterPrint: (pages) => {
          void buildSheetPdfBlob(pages)
            .then((blob) =>
              saveReprintJob({
                category: "scanned-pdf",
                title: `Scanned Document Print (${pages.length} ${
                  pages.length === 1 ? "sheet" : "sheets"
                })`,
                subtitle:
                  printPagesPerSheet === 2 ? "2-Up Print Layout" : "Multi-Document Scan",
                filename,
                mimeType: "application/pdf",
                blob,
              })
            )
            .catch(() => {
              // Reprint filing is non-fatal; printing continues normally.
            });
        },
      });
    } finally {
      setIsExporting(false);
    }
  };

  // ========== HYBRID OCR HANDLERS (OFFLINE TESSERACT + AI HD GEMINI VISION) ==========
  const handleCancelOcr = () => {
    if (ocrAbortControllerRef.current) {
      ocrAbortControllerRef.current.abort();
      setOcrProgressLabel("Stopping OCR...");
    }
  };

  const handleRunOcr = async (mode: "offline" | "ai-hd", scope: "active" | "all") => {
    if (docPages.length === 0 || isRunningOcr) return;
    const targetIndices = scope === "all" ? docPages.map((_, i) => i) : [activeDocIdx];
    const controller = new AbortController();
    ocrAbortControllerRef.current = controller;

    setIsRunningOcr(true);
    setRightPaneTab("ocr");
    setOcrProgressPct(8);
    setOcrProgressLabel(
      mode === "offline" ? "Starting Offline Hindi+English OCR..." : "Connecting to AI HD OCR..."
    );
    setStatusNotice(null);

    const updatedTexts = new Map<string, string>();
    try {
      for (let step = 0; step < targetIndices.length; step++) {
        if (controller.signal.aborted) {
          throw new DOMException("OCR cancelled by user.", "AbortError");
        }
        const idx = targetIndices[step];
        const pg = docPages[idx];
        if (!pg) continue;

        const basePct = Math.round((step / targetIndices.length) * 100);
        setOcrProgressLabel(`Page ${idx + 1}/${docPages.length}: Flattening scan...`);
        const { canvas: flat } = await renderFlattenedDocPageAsync(pg, 200);
        if (controller.signal.aborted) {
          throw new DOMException("OCR cancelled by user.", "AbortError");
        }
        const flatDataUrl = flat.toDataURL("image/jpeg", 0.9);

        const ocrOpts = {
          signal: controller.signal,
          onProgress: (pct: number, msg: string) => {
            const overall = Math.min(99, Math.round(basePct + pct / targetIndices.length));
            setOcrProgressPct(overall);
            setOcrProgressLabel(`Page ${idx + 1}/${docPages.length}: ${msg}`);
          },
        };

        const res =
          mode === "offline"
            ? await runOfflineOcr(flatDataUrl, ocrLanguage, ocrOpts)
            : await runAiHdOcr(flatDataUrl, ocrLanguage, ocrOpts);

        updatedTexts.set(pg.id, res.text);
      }

      commitDocPagesEdit(
        (prev) =>
          prev.map((pg) =>
            updatedTexts.has(pg.id) ? { ...pg, ocrText: updatedTexts.get(pg.id) } : pg
          ),
        false
      );
      setOcrProgressPct(100);
      setOcrProgressLabel("OCR complete");
      setStatusNotice(
        `Extracted editable ${ocrLanguage === "eng+hin" ? "Hindi + English" : ocrLanguage === "hin" ? "Hindi" : "English"} text for ${updatedTexts.size} page(s) using ${
          mode === "offline" ? "Offline OCR" : "AI HD OCR"
        }. Export as Editable Word (.docx) or Searchable PDF!`
      );
    } catch (err) {
      // Save any already-completed pages if user cancelled mid-batch!
      if (updatedTexts.size > 0) {
        commitDocPagesEdit(
          (prev) =>
            prev.map((pg) =>
              updatedTexts.has(pg.id) ? { ...pg, ocrText: updatedTexts.get(pg.id) } : pg
            ),
          false
        );
      }
      if (err instanceof DOMException && err.name === "AbortError") {
        setStatusNotice(
          updatedTexts.size > 0
            ? `OCR stopped. Saved extracted text for ${updatedTexts.size} completed page(s).`
            : "OCR stopped by user."
        );
      } else {
        setStatusNotice(
          err instanceof Error
            ? err.message
            : "OCR could not complete. Try switching between Offline OCR and AI HD OCR."
        );
      }
    } finally {
      ocrAbortControllerRef.current = null;
      setIsRunningOcr(false);
    }
  };

  const handleExportEditableOcrDocx = async () => {
    const pagesWithText = docPages.filter((p) => (p.ocrText || "").trim().length > 0);
    if (pagesWithText.length === 0) {
      setStatusNotice("Run Offline OCR or AI HD OCR first to extract editable Hindi/English text.");
      return;
    }
    setIsExporting(true);
    try {
      const blob = await buildEditableOcrDocxBlob(
        docPages.map((pg, idx) => {
          const dims = resolveDocPageDimsMm(pg);
          return {
            title: pg.name || `Page ${idx + 1}`,
            text: pg.ocrText || "",
            pageWidthMm: dims.wMm,
            pageHeightMm: dims.hMm,
          };
        })
      );
      downloadBlob(blob, `Editable_OCR_Document_${docPages.length}_Pages.docx`);
      setStatusNotice(
        `Downloaded Editable Word (.docx) with real selectable text (${formatBytes(blob.size)}).`
      );
    } catch {
      setStatusNotice("Could not generate Editable Word (.docx). Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportSearchablePdf = async () => {
    if (docPages.length === 0) return;
    setIsExporting(true);
    setStatusNotice(null);
    try {
      const exportDpi = docPages.length > 15 ? 200 : 240;
      const inputs = [];
      for (const pg of docPages) {
        const { canvas: flat, wMm, hMm } = await renderFlattenedDocPageAsync(pg, exportDpi);
        const dataUrl = flat.toDataURL("image/jpeg", 0.9);
        const base64 = dataUrl.split(",")[1];
        const jpegBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        inputs.push({
          jpegBytes,
          widthMm: wMm,
          heightMm: hMm,
          marginMm: docPdfMarginMm,
          ocrText: pg.ocrText,
        });
      }
      const bytes = await buildSearchablePdfBytes(inputs);
      setLastDocPdfBytes(bytes);
      const filename = `Searchable_Scanned_PDF_${docPages.length}_Pages.pdf`;
      downloadPdfBytes(bytes, filename);
      void saveReprintJob({
        category: "scanned-pdf",
        title: `Searchable Scanned PDF (${docPages.length} pages)`,
        subtitle: "Hindi + English OCR Text Layer",
        filename,
        mimeType: "application/pdf",
        blob: new Blob([bytes as BlobPart], { type: "application/pdf" }),
      });
      setStatusNotice(
        `Exported Searchable Multi-Page PDF (${formatBytes(bytes.byteLength)}) with Hindi + English selectable text layer.`
      );
    } catch {
      setStatusNotice("Failed to export Searchable PDF. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportScannedDocPdf = async () => {
    if (docPages.length === 0) return;
    setIsExporting(true);
    setStatusNotice(null);
    try {
      // If any page has OCR text and user is exporting normal multi-page PDF, embed invisible searchable layer automatically!
      const hasAnyOcr = docPages.some((p) => (p.ocrText || "").trim().length > 0);
      if (hasAnyOcr && !(docViewMode === "print-preview" && (printPagesPerSheet === 2 || printPaperTarget !== "match"))) {
        await handleExportSearchablePdf();
        return;
      }

      const pdf = await PDFDocument.create();
      const ptPerMm = 72 / 25.4;
      const exportGroups =
        docViewMode === "print-preview" && printPagesPerSheet === 2
          ? printSheetGroups
          : docPages.map((pg) => [pg]);

      const exportDpi = exportGroups.length > 15 ? 200 : 240;

      for (const group of exportGroups) {
        if (docViewMode === "print-preview" && (printPagesPerSheet === 2 || printPaperTarget !== "match")) {
          const { canvas, wMm, hMm } = renderDocPrintSheetCanvas(group, exportDpi);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
          const base64 = dataUrl.split(",")[1];
          const jpgBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          const embedded = await pdf.embedJpg(jpgBytes);
          const pageW = wMm * ptPerMm;
          const pageH = hMm * ptPerMm;
          const pdfPage = pdf.addPage([pageW, pageH]);
          pdfPage.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
        } else {
          const pg = group[0];
          const { canvas: flat, wMm, hMm } = await renderFlattenedDocPageAsync(pg, exportDpi);
          const dataUrl = flat.toDataURL("image/jpeg", 0.9);
          const base64 = dataUrl.split(",")[1];
          const jpgBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          const embedded = await pdf.embedJpg(jpgBytes);

          const pageW = wMm * ptPerMm;
          const pageH = hMm * ptPerMm;
          const marginPt = Math.min(Math.min(pageW, pageH) * 0.2, docPdfMarginMm * ptPerMm);
          const availW = Math.max(20, pageW - marginPt * 2);
          const availH = Math.max(20, pageH - marginPt * 2);
          const pdfPage = pdf.addPage([pageW, pageH]);

          if (docScaleMode === "fill") {
            pdfPage.drawImage(embedded, { x: marginPt, y: marginPt, width: availW, height: availH });
          } else {
            const scale = Math.min(availW / flat.width, availH / flat.height);
            const dw = flat.width * scale;
            const dh = flat.height * scale;
            pdfPage.drawImage(embedded, {
              x: (pageW - dw) / 2,
              y: (pageH - dh) / 2,
              width: dw,
              height: dh,
            });
          }
        }
      }

      const bytes = await pdf.save({ useObjectStreams: true });
      setLastDocPdfBytes(bytes);
      const filename = `Scanned_Documents_${exportGroups.length}_Pages.pdf`;
      downloadPdfBytes(bytes, filename);
      void saveReprintJob({
        category: "scanned-pdf",
        title: `Scanned Document PDF (${exportGroups.length} ${exportGroups.length === 1 ? "page" : "pages"})`,
        subtitle: printPagesPerSheet === 2 ? "2-Up Print Layout" : "Multi-Document Scan",
        filename,
        mimeType: "application/pdf",
        blob: new Blob([bytes as BlobPart], { type: "application/pdf" }),
      });
      setStatusNotice(`Exported ${exportGroups.length}-page Multi-Document PDF (${formatBytes(bytes.byteLength)}).`);
    } catch (err) {
      console.error("PDF export failed:", err);
      setStatusNotice("Failed to export PDF. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportScannedDocx = async () => {
    if (docPages.length === 0) return;
    setIsExporting(true);
    setStatusNotice(null);
    try {
      const exportDpi = docPages.length > 15 ? 190 : 220;
      const docxPages: DocxPageInput[] = [];

      for (let i = 0; i < docPages.length; i++) {
        const pg = docPages[i];
        const { canvas: flat, wMm, hMm } = await renderFlattenedDocPageAsync(pg, exportDpi);
        const dataUrl = flat.toDataURL("image/jpeg", 0.9);
        const base64 = dataUrl.split(",")[1];
        const jpegBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        docxPages.push({
          jpegBytes,
          imgWidthPx: flat.width,
          imgHeightPx: flat.height,
          pageWidthMm: wMm,
          pageHeightMm: hMm,
          marginMm: docPdfMarginMm,
          label: pg.name || `Page ${i + 1}`,
        });
      }

      const docxBlob = await buildScannedDocxBlob(docxPages);
      downloadBlob(docxBlob, `Scanned_Documents_${docPages.length}_Pages.docx`);
      setStatusNotice(`Exported ${docPages.length}-page Word Document (.docx · ${formatBytes(docxBlob.size)}).`);
    } catch (err) {
      console.error("DOCX export failed:", err);
      setStatusNotice("Word (.docx) export failed. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportScannedImages = async () => {
    if (docPages.length === 0) return;
    setIsExporting(true);
    setStatusNotice(null);
    try {
      if (docPages.length === 1) {
        const { canvas: flat } = await renderFlattenedDocPageAsync(docPages[0], 260);
        flat.toBlob((blob) => {
          if (blob) {
            downloadBlob(blob, `Scanned_Page_1.png`);
            setStatusNotice(`Downloaded crisp PNG scan (${formatBytes(blob.size)}).`);
          }
        }, "image/png");
        return;
      }

      const zip = new JSZip();
      for (let i = 0; i < docPages.length; i++) {
        const { canvas: flat } = await renderFlattenedDocPageAsync(docPages[i], 240);
        const dataUrl = flat.toDataURL("image/jpeg", 0.94);
        const base64 = dataUrl.split(",")[1];
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        zip.file(`Page_${String(i + 1).padStart(2, "0")}.jpg`, bytes);
      }
      const zipBlob = await zip.generateAsync({ type: "blob" });
      downloadBlob(zipBlob, `Scanned_Documents_${docPages.length}_Pages.zip`);
      setStatusNotice(`Downloaded ZIP with all ${docPages.length} scanned pages (${formatBytes(zipBlob.size)}).`);
    } catch (err) {
      console.error("Image/ZIP export failed:", err);
      setStatusNotice("Image export failed. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  const buildScannedPdfFileForHandoff = async (): Promise<File> => {
    if (lastDocPdfBytes) {
      return new File([lastDocPdfBytes as BlobPart], `Scanned_Documents_${docPages.length}_Pages.pdf`, {
        type: "application/pdf",
      });
    }
    const pdf = await PDFDocument.create();
    const ptPerMm = 72 / 25.4;
    for (const pg of docPages) {
      const { canvas: flat, wMm, hMm } = await renderFlattenedDocPageAsync(pg, 220);
      const dataUrl = flat.toDataURL("image/jpeg", 0.9);
      const base64 = dataUrl.split(",")[1];
      const jpgBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const embedded = await pdf.embedJpg(jpgBytes);
      const pageW = wMm * ptPerMm;
      const pageH = hMm * ptPerMm;
      const marginPt = Math.min(Math.min(pageW, pageH) * 0.2, docPdfMarginMm * ptPerMm);
      const availW = Math.max(20, pageW - marginPt * 2);
      const availH = Math.max(20, pageH - marginPt * 2);
      const pdfPage = pdf.addPage([pageW, pageH]);
      if (docScaleMode === "fill") {
        pdfPage.drawImage(embedded, {
          x: marginPt,
          y: marginPt,
          width: availW,
          height: availH,
        });
      } else {
        const scale = Math.min(availW / flat.width, availH / flat.height);
        const dw = flat.width * scale;
        const dh = flat.height * scale;
        pdfPage.drawImage(embedded, {
          x: (pageW - dw) / 2,
          y: (pageH - dh) / 2,
          width: dw,
          height: dh,
        });
      }
    }
    const bytes = await pdf.save({ useObjectStreams: true });
    setLastDocPdfBytes(bytes);
    return new File([bytes as BlobPart], `Scanned_Documents_${docPages.length}_Pages.pdf`, {
      type: "application/pdf",
    });
  };

  const handleOpenScannedInPdfStudio = async () => {
    if (!onSendToPdfStudio || docPages.length === 0) return;
    setIsExporting(true);
    try {
      const file = await buildScannedPdfFileForHandoff();
      onSendToPdfStudio(file);
    } finally {
      setIsExporting(false);
    }
  };

  const handleCompressScannedPdf = async () => {
    if (!onSendToPdfCompress || docPages.length === 0) return;
    setIsExporting(true);
    try {
      const file = await buildScannedPdfFileForHandoff();
      onSendToPdfCompress(file);
    } finally {
      setIsExporting(false);
    }
  };

  const openIdCardClarityZoom = (side: "front" | "back" | "both") => {
    if (!frontCard && !backCard) return;
    const pxPerMm = 300 / 25.4;
    const wPx = Math.round(activeCardDims.wMm * pxPerMm);
    const hPx = Math.round(activeCardDims.hMm * pxPerMm);
    const urls: { front?: string; back?: string } = {};
    if (frontCard) {
      urls.front = warpAndEnhanceDocument(frontCard.img, frontCard.corners, wPx, hPx, {
        rotation: frontCard.rotation,
        filter: frontCard.filter,
        brightness: frontCard.brightness,
        contrast: frontCard.contrast,
      }).toDataURL("image/png");
    }
    if (backCard) {
      urls.back = warpAndEnhanceDocument(backCard.img, backCard.corners, wPx, hPx, {
        rotation: backCard.rotation,
        filter: backCard.filter,
        brightness: backCard.brightness,
        contrast: backCard.contrast,
      }).toDataURL("image/png");
    }
    setIdCardInspectorUrls(urls);
    setIdCardInspectorZoom(side === "both" ? 1.25 : 1.75);
    setIdCardInspectorSide(side === "both" ? "both" : side === "front" && urls.front ? "front" : urls.back ? "back" : "both");
  };

  const cyclePrintZoom = (dir: -1 | 1) => {
    const steps: PreviewZoomMode[] = ["fit", 75, 100, 125, 150, 200];
    const idx = steps.indexOf(printZoom);
    setPrintZoom(steps[Math.max(0, Math.min(steps.length - 1, idx + dir))]);
  };

  const activeSideData = editingSide === "front" ? frontCard : backCard;
  const activePrintGroup = printSheetGroups[safePrintSheetIdx] || [];
  const activePrintSheetMeta = resolvePrintSheetDimsMm(activePrintGroup);

  return (
    <div className="flex flex-col gap-1.5 md:gap-2.5 lg:gap-3 w-full flex-1 min-h-0 overflow-hidden">
      {/* SUB-MODE SWITCHER BAR */}
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-amber-700 text-white">
            {studioMode === "doc-scanner" ? <ScanLine className="w-4 h-4" /> : <CreditCard className="w-4 h-4" />}
          </div>
          <div>
            <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100 leading-tight">
              Document Scanner &amp; Smart ID Card Printer
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Multi-Document Scanner (A4 · Legal · A5 · Receipt · Custom) · Multi-PDF / Word (.docx) / Direct Print
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg">
          <button
            type="button"
            onClick={() => setStudioMode("doc-scanner")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              studioMode === "doc-scanner"
                ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
            }`}
          >
            <ScanLine className="w-3.5 h-3.5" />
            <span>Document Scanner{docPages.length > 0 ? ` (${docPages.length})` : ""}</span>
          </button>
          <button
            type="button"
            onClick={() => setStudioMode("id-card")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              studioMode === "id-card"
                ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>ID Card A4 Sheet (CR80)</span>
          </button>
        </div>
      </div>

      {statusNotice && (
        <div className="px-4 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between shrink-0">
          <span className="flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{statusNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-[11px] font-semibold hover:underline cursor-pointer shrink-0 ml-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ==================== MODE A: SMART ID CARD PRINT SHEET ==================== */}
      {studioMode === "id-card" ? (
        <div className="flex flex-col md:flex-row gap-1.5 md:gap-2.5 lg:gap-3 flex-1 min-h-0 overflow-hidden">
          {/* LEFT WORKBENCH CONTROLS (Collapsible bottom panel on mobile once card is loaded) */}
          <div
            className={`${
              !hasAnyIdSheetContent || mobileToolsOpen ? "flex" : "hidden md:flex"
            } order-2 md:order-1 ${
              hasAnyIdSheetContent ? "max-h-[42dvh] md:max-h-none" : "flex-1 md:flex-none"
            } md:w-[275px] lg:w-[330px] xl:w-[380px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
          >
            {hasAnyIdSheetContent && (
              <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
                <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
                  ID Card &amp; Print Controls
                </span>
                <button
                  type="button"
                  onClick={() => setMobileToolsOpen(false)}
                  className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-zinc-800 text-[10px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-0.5 cursor-pointer"
                >
                  <ChevronDown className="w-3 h-3" />
                  <span>Hide</span>
                </button>
              </div>
            )}
            <div className="p-3 sm:p-3.5 space-y-4 flex-1 overflow-y-auto">
              {/* 1. Upload Front & Back Slots */}
              <div className="space-y-2">
                <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 block">
                  1. Upload Front &amp; Back Photos
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(["front", "back"] as const).map((side) => {
                    const card = side === "front" ? frontCard : backCard;
                    const isSelected = editingSide === side;
                    return (
                      <div
                        key={side}
                        onClick={() => setEditingSide(side)}
                        className={`p-2.5 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                          isSelected
                            ? "border-amber-600 bg-amber-50/50 dark:bg-amber-950/25"
                            : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900 dark:text-zinc-100 capitalize">
                            {side} Side
                          </span>
                          {card && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openIdCardClarityZoom(side);
                                }}
                                aria-label={`Zoom ${side} ID card`}
                                title={`Zoom ${side} side for clarity check`}
                                className="text-amber-600 dark:text-amber-400 hover:opacity-80 cursor-pointer"
                              >
                                <ZoomIn className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (side === "front") setFrontCard(null);
                                  else setBackCard(null);
                                }}
                                aria-label={`Remove ${side} photo`}
                                className="text-red-500 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <label
                            onClick={(e) => e.stopPropagation()}
                            className="flex-1 py-1.5 px-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Upload className="w-3 h-3 text-amber-600" />
                            <span>{card ? "Replace" : "Upload"}</span>
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => {
                                handleUploadCardFile(side, e.target.files?.[0] || null);
                                e.target.value = "";
                              }}
                              className="hidden"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCameraTarget(side);
                            }}
                            title={`Capture ${side} via Camera`}
                            className="p-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <Camera className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPrinterScanTarget(side);
                            }}
                            title={`Scan ${side} from Physical Printer Scanner`}
                            className="p-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-emerald-300 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 2. Interactive 4-Corner Auto-Crop & Perspective Flatten */}
              {activeSideData ? (
                <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-zinc-800">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 capitalize">
                      2. {editingSide} Corner Straighten &amp; Scan
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveCard({
                            corners: detectDocumentQuad(activeSideData.img, activeSideData.rotation),
                          })
                        }
                        className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-zinc-700 text-[10px] font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center gap-1 cursor-pointer"
                        title="Auto-detect card borders"
                      >
                        <Wand2 className="w-3 h-3 text-amber-600" /> Auto Crop
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const nextRot = (activeSideData.rotation + 90) % 360;
                          updateActiveCard({
                            rotation: nextRot,
                            corners: detectDocumentQuad(activeSideData.img, nextRot),
                          });
                        }}
                        className="p-1 rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                        title="Rotate 90°"
                      >
                        <RotateCw className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveCard({
                            corners: DEFAULT_FULL_QUAD,
                            brightness: 0,
                            contrast: 0,
                            filter: "original",
                          })
                        }
                        className="p-1 rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                        title="Reset corners & filter"
                      >
                        <RefreshCcw className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <InteractiveQuadEditor
                    imageSrc={activeSideData.dataUrl}
                    rotation={activeSideData.rotation}
                    corners={activeSideData.corners}
                    onChange={(corners) => updateActiveCard({ corners })}
                  />

                  <div className="grid grid-cols-5 gap-1">
                    {FILTER_PRESETS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => updateActiveCard({ filter: f.id })}
                        className={`py-1.5 px-1 rounded-lg border text-[10px] font-semibold cursor-pointer transition-colors truncate ${
                          activeSideData.filter === f.id
                            ? "bg-amber-600 border-amber-600 text-white"
                            : "border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="flex justify-between text-slate-500">
                        <span className="font-sans">Brightness</span>
                        <span>{activeSideData.brightness > 0 ? `+${activeSideData.brightness}` : activeSideData.brightness}</span>
                      </div>
                      <input
                        type="range"
                        min={-35}
                        max={35}
                        value={activeSideData.brightness}
                        onChange={(e) => updateActiveCard({ brightness: Number(e.target.value) })}
                        className="w-full accent-amber-600"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-500">
                        <span className="font-sans">Contrast</span>
                        <span>{activeSideData.contrast > 0 ? `+${activeSideData.contrast}` : activeSideData.contrast}</span>
                      </div>
                      <input
                        type="range"
                        min={-30}
                        max={50}
                        value={activeSideData.contrast}
                        onChange={(e) => updateActiveCard({ contrast: Number(e.target.value) })}
                        className="w-full accent-amber-600"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-dashed border-slate-200 dark:border-zinc-800 text-center text-xs text-slate-500 dark:text-zinc-400">
                  Upload or capture the <strong className="capitalize">{editingSide}</strong> photo above to align corners and apply scan filters.
                </div>
              )}

              {/* 3. A4 Sheet Layout & CR80 Size Options */}
              <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-zinc-800 text-xs">
                <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-amber-600" />
                  3. A4 Sheet Layout &amp; Card Size
                </span>

                {/* 1-Click Indian Card Smart Presets */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-zinc-400">
                    <span className="font-semibold">Indian Card Presets (1-Click Size &amp; Filter)</span>
                    <span className="font-mono">{activeCardDims.wMm}×{activeCardDims.hMm}mm</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
                    {INDIAN_ID_CARD_TEMPLATES.map((tpl) => {
                      const isActive = batchCardType === tpl.cardType;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => handleApplyIndianCardTemplate(tpl)}
                          data-tip={tpl.printTip}
                          className={`py-1.5 px-2 rounded-lg border text-[10.5px] font-semibold truncate cursor-pointer transition-colors ${
                            isActive
                              ? "border-amber-600 bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300"
                              : "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-amber-400"
                          }`}
                        >
                          {tpl.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <select
                  value={sizePresetId}
                  onChange={(e) => setSizePresetId(e.target.value as "cr80" | "laminate" | "custom")}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold"
                >
                  {CARD_SIZE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>

                {sizePresetId === "custom" && (
                  <div className="grid grid-cols-2 gap-2 font-mono">
                    <input
                      type="number"
                      step={0.1}
                      value={customCardMm.w}
                      onChange={(e) => setCustomCardMm((c) => ({ ...c, w: Number(e.target.value) }))}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                      placeholder="Width mm"
                    />
                    <input
                      type="number"
                      step={0.1}
                      value={customCardMm.h}
                      onChange={(e) => setCustomCardMm((c) => ({ ...c, h: Number(e.target.value) }))}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                      placeholder="Height mm"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: "side-by-side", label: "Side by Side" },
                      { id: "stacked", label: "Stacked Fold" },
                      { id: "bulk", label: "Bulk Same Card" },
                      { id: "multi-batch", label: `Multi-Customer (${customerBatch.length}/4)` },
                    ] as const
                  ).map((lay) => (
                    <button
                      key={lay.id}
                      type="button"
                      onClick={() => setSheetLayout(lay.id)}
                      className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                        sheetLayout === lay.id
                          ? "bg-amber-600 border-amber-600 text-white"
                          : "border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300"
                      }`}
                    >
                      {lay.label}
                    </button>
                  ))}
                </div>

                {/* Multi-Customer PVC / ID Batch Queue Panel */}
                <div className="p-2.5 rounded-xl bg-slate-50/90 dark:bg-zinc-950/70 border border-slate-200/80 dark:border-zinc-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-amber-600" />
                      <span>Multi-Customer PVC Batch (Up to 4)</span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {customerBatch.length}/4 queued
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={batchCustomerName}
                      onChange={(e) => setBatchCustomerName(e.target.value)}
                      placeholder="Customer name (optional)"
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px]"
                    />
                    <select
                      value={batchCardType}
                      onChange={(e) => setBatchCardType(e.target.value as CardTypeTag)}
                      aria-label="Customer ID card type"
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-semibold"
                    >
                      <option value="Aadhaar">Aadhaar PVC</option>
                      <option value="PAN">PAN Card</option>
                      <option value="Voter ID">Voter ID</option>
                      <option value="Driving License">Driving License</option>
                      <option value="Ayushman">Ayushman Card</option>
                      <option value="e-Shram">e-Shram Card</option>
                      <option value="Ration Card">Ration Card</option>
                      <option value="DL / Other">Other ID</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={(!frontCard && !backCard) || customerBatch.length >= 4}
                    onClick={handleAddCurrentCardToBatch}
                    className="w-full py-1.5 px-2.5 rounded-lg bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Save Current Card to Batch &amp; Scan Next Customer</span>
                  </button>

                  {customerBatch.length > 0 && (
                    <div className="space-y-1 max-h-28 overflow-y-auto pt-1">
                      {customerBatch.map((pair, idx) => (
                        <div
                          key={pair.id}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 text-[11px]"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono font-bold text-amber-600">#{idx + 1}</span>
                            <span className="font-semibold text-slate-800 dark:text-zinc-100 truncate">
                              {pair.customerName}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 shrink-0">
                              {pair.cardType}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveBatchPair(pair.id)}
                            className="text-red-500 hover:text-red-600 cursor-pointer shrink-0"
                            title="Remove customer from batch"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {sheetLayout === "bulk" && (
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-600 dark:text-zinc-400">Card Pairs on A4 (Front + Back):</span>
                    <div className="flex gap-1 font-mono">
                      {[2, 3, 4].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setBulkPairs(n)}
                          className={`w-7 h-7 rounded-md border font-bold cursor-pointer ${
                            bulkPairs === n
                              ? "bg-amber-600 border-amber-600 text-white"
                              : "border-slate-200 dark:border-zinc-700"
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCutMarks}
                      onChange={(e) => setShowCutMarks(e.target.checked)}
                      className="accent-amber-600"
                    />
                    <span>Crop Marks</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={roundedBorder}
                      onChange={(e) => setRoundedBorder(e.target.checked)}
                      className="accent-amber-600"
                    />
                    <span>PVC Corners</span>
                  </label>
                  <div className="inline-flex rounded-md border border-slate-200 dark:border-zinc-700 overflow-hidden text-[10px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setIdPrintTone("color")}
                      className={`px-2 py-0.5 cursor-pointer ${
                        idPrintTone === "color" ? "bg-amber-700 text-white" : "text-slate-500"
                      }`}
                    >
                      Color
                    </button>
                    <button
                      type="button"
                      onClick={() => setIdPrintTone("bw")}
                      className={`px-2 py-0.5 cursor-pointer ${
                        idPrintTone === "bw" ? "bg-slate-800 dark:bg-zinc-200 text-white dark:text-zinc-900" : "text-slate-500"
                      }`}
                    >
                      B&amp;W
                    </button>
                  </div>
                  <div className="flex items-center gap-1 font-mono tabular-nums">
                    <span className="font-sans text-slate-500">Gap:</span>
                    <input
                      type="number"
                      min={2}
                      max={20}
                      value={gapMm}
                      onChange={(e) => setGapMm(Math.max(2, Math.min(20, Number(e.target.value) || 8)))}
                      className="w-11 px-1 py-0.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-center"
                    />
                    <span>mm</span>
                  </div>
                </div>
              </div>
            </div>

            {/* PINNED EXPORT ACTIONS */}
            <div className="p-3 border-t border-slate-100 dark:border-zinc-800 space-y-2 bg-slate-50/70 dark:bg-zinc-950/60">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isExporting || !hasAnyIdSheetContent}
                  onClick={handlePrintA4Sheet}
                  className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print A4</span>
                </button>
                <button
                  type="button"
                  disabled={isExporting || !hasAnyIdSheetContent}
                  onClick={handleDownloadIdSheetPdf}
                  className="py-2.5 px-3 rounded-xl bg-amber-700 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <FileText className="w-4 h-4" />
                  <span>{isExporting ? "Saving..." : "A4 PDF"}</span>
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                <button
                  type="button"
                  disabled={isExporting || !hasAnyIdSheetContent}
                  onClick={handleDownloadIdSheetDocx}
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  .docx
                </button>
                <button
                  type="button"
                  disabled={!hasAnyIdSheetContent}
                  onClick={handleDownloadIdSheetPng}
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  A4 PNG
                </button>
                <button
                  type="button"
                  disabled={!hasAnyIdSheetContent}
                  onClick={handleShareIdSheetPng}
                  data-tip="Share A4 Sheet to WhatsApp / Apps"
                  data-tip-pos="top"
                  data-tip-align="right"
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-40 flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Share2 className="w-3 h-3 shrink-0" />
                  <span>Share</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <button
                  type="button"
                  disabled={!frontCard}
                  onClick={() => handleDownloadIndividualCard("front")}
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  Front PNG
                </button>
                <button
                  type="button"
                  disabled={!backCard}
                  onClick={() => handleDownloadIndividualCard("back")}
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  Back PNG
                </button>
              </div>
              {onSendToPdfStudio && hasAnyIdSheetContent && (
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={handleSendIdSheetToPdfStudio}
                  className="w-full py-1.5 px-3 rounded-lg border border-amber-300/70 dark:border-amber-800/70 text-amber-700 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileSignature className="w-3.5 h-3.5" />
                  <span>Send A4 Sheet to Secure PDF Studio</span>
                </button>
              )}
            </div>
          </div>

          {/* RIGHT LIVE A4 PRINT SHEET PREVIEW (Pinned on top on mobile once card is loaded) */}
          <div
            className={`${
              hasAnyIdSheetContent ? "flex" : "hidden md:flex"
            } order-1 md:order-2 flex-1 min-w-0 min-h-0 h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
          >
            <div className="px-3 sm:px-4 py-1.5 sm:py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <span className="font-bold text-slate-900 dark:text-zinc-100 truncate">
                Live A4 Print Sheet (210×297mm)
              </span>
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <span className="hidden sm:inline font-mono tabular-nums text-[11px] text-slate-500 dark:text-zinc-400">
                  Card: {activeCardDims.wMm.toFixed(1)} × {activeCardDims.hMm.toFixed(1)} mm · 260 DPI
                </span>
                {(frontCard || backCard) && (
                  <button
                    type="button"
                    onClick={() => openIdCardClarityZoom("both")}
                    title="Zoom Front & Back ID cards (300 DPI)"
                    className="px-2 py-1 rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-950/50"
                  >
                    <ZoomIn className="w-3 h-3" />
                    <span>Zoom F/B</span>
                  </button>
                )}
                <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                  <button
                    type="button"
                    onClick={() =>
                      setIdSheetZoom((z) => {
                        const cur = z === "fit" ? 1.0 : z;
                        return Math.max(0.5, Math.round((cur - 0.25) * 100) / 100);
                      })
                    }
                    className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                    aria-label="Zoom out A4 ID sheet"
                    title="Zoom Out A4 Sheet"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIdSheetZoom("fit")}
                    className="px-1.5 py-0.5 text-[10.5px] font-semibold cursor-pointer"
                    title="Fit A4 Sheet"
                  >
                    {idSheetZoom === "fit" ? "Fit" : `${Math.round(idSheetZoom * 100)}%`}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setIdSheetZoom((z) => {
                        const cur = z === "fit" ? 1.0 : z;
                        return Math.min(3.0, Math.round((cur + 0.25) * 100) / 100);
                      })
                    }
                    className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                    aria-label="Zoom in A4 ID sheet"
                    title="Zoom In A4 Sheet"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIdSheetZoom(2.0)}
                    className={`hidden sm:inline-flex px-1.5 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                      idSheetZoom === 2.0
                        ? "bg-amber-600 text-white"
                        : "text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800"
                    }`}
                    title="Zoom A4 Sheet to 200%"
                  >
                    200%
                  </button>
                </div>
                <PrinterCalibrationControl compact align="right" />
                <button
                  type="button"
                  onClick={() => setMobileToolsOpen((v) => !v)}
                  className={`md:hidden px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                    mobileToolsOpen
                      ? "bg-amber-600 border-amber-600 text-white"
                      : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200"
                  }`}
                >
                  {mobileToolsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
                  <span>{mobileToolsOpen ? "Hide" : "Tools"}</span>
                </button>
              </div>
            </div>

            <div
              className="flex-1 min-h-0 md:min-h-[360px] p-4 sm:p-6 bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] overflow-auto"
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  const delta = e.deltaY < 0 ? 0.2 : -0.2;
                  setIdSheetZoom((z) => {
                    const cur = z === "fit" ? 1.0 : z;
                    return Math.max(0.5, Math.min(3.0, Math.round((cur + delta) * 100) / 100));
                  });
                }
              }}
            >
              <div className="w-max min-w-full min-h-full flex items-center justify-center">
                <div className="bg-white shadow-[0_18px_45px_-12px_rgba(15,23,42,0.28)] border border-slate-200 rounded-sm overflow-hidden">
                  <canvas
                    ref={sheetPreviewCanvasRef}
                    style={
                      idSheetZoom === "fit"
                        ? undefined
                        : {
                            width: `${Math.round(210 * (96 / 25.4) * idSheetZoom)}px`,
                            height: "auto",
                          }
                    }
                    className={
                      idSheetZoom === "fit"
                        ? "max-h-full md:max-h-[calc(100dvh-225px)] min-h-0 md:min-h-[320px] w-auto h-full block"
                        : "block bg-white max-w-none"
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : docViewMode === "print-preview" && docPages.length > 0 ? (
        /* ==================== MODE B.2: FULL-STAGE DOCUMENT PRINT PREVIEW ==================== */
        <div className="flex-1 min-w-0 h-full min-h-0 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex flex-col">
          {/* Print Preview Toolbar */}
          <div className="px-3.5 py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setDocViewMode("editor")}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Scanner</span>
              </button>

              {/* Target Printer Paper */}
              <select
                aria-label="Target printer paper size"
                value={printPaperTarget}
                onChange={(e) => setPrintPaperTarget(e.target.value as PrintPaperTarget)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-[11px] font-semibold text-slate-800 dark:text-zinc-100 cursor-pointer"
              >
                {PRINT_PAPER_TARGETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    Paper: {p.label}
                  </option>
                ))}
              </select>

              {/* 1-Up / 2-Up Paper Saver */}
              <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setPrintPagesPerSheet(1)}
                  className={`px-2 py-1 rounded-md cursor-pointer ${
                    printPagesPerSheet === 1
                      ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                      : "text-slate-500 dark:text-zinc-400"
                  }`}
                >
                  1 Page / Sheet
                </button>
                <button
                  type="button"
                  onClick={() => setPrintPagesPerSheet(2)}
                  className={`px-2 py-1 rounded-md cursor-pointer ${
                    printPagesPerSheet === 2
                      ? "bg-amber-700 text-white shadow-xs"
                      : "text-slate-500 dark:text-zinc-400"
                  }`}
                  title="Print 2 scanned pages side-by-side per sheet to save paper"
                >
                  2-Up Save Paper
                </button>
              </div>

              {/* Range: All vs Current */}
              {docPages.length > 1 && (
                <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setPrintRangeMode("all")}
                    className={`px-2 py-1 rounded-md cursor-pointer ${
                      printRangeMode === "all"
                        ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                        : "text-slate-500 dark:text-zinc-400"
                    }`}
                  >
                    All ({docPages.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintRangeMode("current")}
                    className={`px-2 py-1 rounded-md cursor-pointer ${
                      printRangeMode === "current"
                        ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                        : "text-slate-500 dark:text-zinc-400"
                    }`}
                  >
                    Page {activeDocIdx + 1} Only
                  </button>
                </div>
              )}

              {/* Force B&W Ink Saver */}
              <button
                type="button"
                onClick={() => setPrintForceBw((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                  printForceBw
                    ? "bg-slate-800 dark:bg-zinc-200 border-slate-800 dark:border-zinc-200 text-white dark:text-zinc-900"
                    : "border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300"
                }`}
              >
                {printForceBw ? "B&W Ink Saver ON" : "Color / As Scanned"}
              </button>

              {/* Copies */}
              <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                <span className="font-sans text-slate-500">Copies:</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={printCopies}
                  onChange={(e) => setPrintCopies(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
                  className="w-9 text-center font-bold bg-transparent focus:outline-none text-slate-900 dark:text-zinc-100"
                />
              </div>

              <PrinterCalibrationControl compact align="left" />
            </div>

            {/* Right: Sheet Pager + Zoom */}
            <div className="flex items-center gap-2">
              {printSheetGroups.length > 1 && (
                <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                  <button
                    type="button"
                    disabled={safePrintSheetIdx <= 0}
                    onClick={() => setPrintSheetIdx((i) => Math.max(0, i - 1))}
                    className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                    aria-label="Previous sheet"
                    data-tip="Previous Sheet"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1 font-semibold">
                    Sheet {safePrintSheetIdx + 1} / {printSheetGroups.length}
                  </span>
                  <button
                    type="button"
                    disabled={safePrintSheetIdx >= printSheetGroups.length - 1}
                    onClick={() => setPrintSheetIdx((i) => Math.min(printSheetGroups.length - 1, i + 1))}
                    className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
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
                  disabled={printZoom === "fit"}
                  onClick={() => cyclePrintZoom(-1)}
                  className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                  aria-label="Zoom out"
                  data-tip="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPrintZoom("fit")}
                  data-tip="Fit Sheet in View"
                  className="px-1.5 py-0.5 text-[10.5px] font-semibold cursor-pointer"
                >
                  {printZoom === "fit" ? "Fit" : `${printZoom}%`}
                </button>
                <button
                  type="button"
                  disabled={printZoom === 200}
                  onClick={() => cyclePrintZoom(1)}
                  className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                  aria-label="Zoom in"
                  data-tip="Zoom In"
                  data-tip-align="right"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPrintZoom(200)}
                  className={`hidden sm:inline-flex px-1.5 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                    printZoom === 200
                      ? "bg-amber-600 text-white"
                      : "text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800"
                  }`}
                  title="Zoom Print Preview to 200%"
                >
                  200%
                </button>
              </div>
            </div>
          </div>

          {/* Paper Stage */}
          <div className="flex-1 min-h-0 md:min-h-[380px] overflow-auto bg-slate-200/80 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] p-4 sm:p-6 flex flex-col items-center">
            <div className="w-full max-w-4xl flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-zinc-400">
              <span className="font-sans font-semibold text-slate-700 dark:text-zinc-200">
                {activePrintSheetMeta.label} · {activePrintSheetMeta.wMm.toFixed(0)} × {activePrintSheetMeta.hMm.toFixed(0)} mm
              </span>
              <span>
                Margin: {docPdfMarginMm}mm · {printSheetGroups.length} Sheet(s) × {printCopies} Copy
              </span>
            </div>

            <div className="flex-1 w-full flex items-center justify-center min-h-0">
              <div className="bg-white rounded-sm shadow-[0_24px_64px_-16px_rgba(15,23,42,0.38)] dark:shadow-[0_28px_72px_-16px_rgba(0,0,0,0.95)] ring-1 ring-slate-900/15 dark:ring-white/15 overflow-hidden">
                <canvas
                  ref={docPrintCanvasRef}
                  style={
                    printZoom === "fit"
                      ? undefined
                      : { width: `${Math.round(activePrintSheetMeta.wMm * 3.1 * (printZoom / 100))}px`, height: "auto" }
                  }
                  className={
                    printZoom === "fit"
                      ? "block bg-white max-h-full md:max-h-[calc(100dvh-265px)] max-w-full w-auto h-auto object-contain"
                      : "block bg-white max-w-none"
                  }
                />
              </div>
            </div>
          </div>

          {/* Pinned Print Action Footer */}
          <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] text-slate-500 dark:text-zinc-400">
              Direct Printer Ready: Select your connected Wi-Fi / USB printer and set Scale to <strong className="text-slate-700 dark:text-zinc-200">100% (Actual Size)</strong>.
            </span>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                disabled={isExporting}
                onClick={handleExportScannedDocx}
                className="py-2 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600" />
                <span>Word (.docx)</span>
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={handleExportScannedDocPdf}
                className="py-2 px-3.5 rounded-xl bg-amber-700 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={handlePrintScannedDocuments}
                className="py-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-40"
              >
                <Printer className="w-4 h-4" />
                <span>
                  Print Now ({printSheetGroups.length * printCopies}{" "}
                  {printSheetGroups.length * printCopies === 1 ? "Sheet" : "Sheets"})
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* ==================== MODE B.1: MULTI-DOCUMENT SCANNER WORKBENCH ==================== */
        <div
          className="flex flex-col md:flex-row gap-1.5 md:gap-2.5 lg:gap-3 flex-1 min-h-0 overflow-hidden"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDocDragOver(true);
          }}
          onDragLeave={() => setIsDocDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDocDragOver(false);
            handleUploadDocFiles(e.dataTransfer.files);
          }}
        >
          {/* LEFT PAGE QUEUE, DOCUMENT SIZE & CORNER EDITOR (Collapsible bottom panel on mobile once docs exist) */}
          <div
            className={`${
              docPages.length === 0 || mobileToolsOpen ? "flex" : "hidden md:flex"
            } order-2 md:order-1 ${
              docPages.length > 0 ? "max-h-[42dvh] md:max-h-none" : "flex-1 md:flex-none"
            } md:w-[280px] lg:w-[340px] xl:w-[395px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
          >
            {docPages.length > 0 && (
              <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
                <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
                  Pages, Filter &amp; Export ({docPages.length})
                </span>
                <button
                  type="button"
                  onClick={() => setMobileToolsOpen(false)}
                  className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-zinc-800 text-[10px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-0.5 cursor-pointer"
                >
                  <ChevronDown className="w-3 h-3" />
                  <span>Hide</span>
                </button>
              </div>
            )}
            <div className="p-3 sm:p-3.5 space-y-3 flex-1 overflow-y-auto">
              {/* Header + Add Multi-Docs / PDF / Printer Scanner / Camera */}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-amber-600" />
                  <span>Documents ({docPages.length})</span>
                </span>
                <div className="flex items-center gap-1">
                  <label className="px-2 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap">
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isImportingFiles ? "Loading..." : "Add Docs"}</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      multiple
                      onChange={(e) => {
                        handleUploadDocFiles(e.target.files);
                        e.target.value = "";
                      }}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setPrinterScanTarget("doc")}
                    className="px-2 py-1.5 rounded-lg border border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 cursor-pointer flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap"
                    title="Scan directly from Physical USB / Wi-Fi Printer Scanner"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Scanner</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCameraTarget("doc")}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer flex items-center justify-center text-slate-700 dark:text-zinc-200"
                    title="Scan live document via Camera"
                    aria-label="Scan via Camera"
                  >
                    <Camera className="w-3.5 h-3.5 text-amber-600" />
                  </button>
                </div>
              </div>

              {watchedFolderName && (
                <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 flex items-center justify-between gap-2 text-[11px] text-emerald-800 dark:text-emerald-300">
                  <span className="flex items-center gap-1.5 truncate">
                    <FolderSync className="w-3.5 h-3.5 animate-pulse shrink-0" />
                    <span className="truncate">
                      Auto-Watch: <strong>{watchedFolderName}</strong>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={stopWatchPrinterFolder}
                    className="text-[10.5px] font-bold text-red-600 dark:text-red-400 hover:underline cursor-pointer shrink-0"
                  >
                    Stop
                  </button>
                </div>
              )}

              {/* Visual Thumbnail Filmstrip of All Scanned Pages */}
              {docPages.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {docPages.map((pg, idx) => {
                    const dims = resolveDocPageDimsMm(pg);
                    const isActive = idx === activeDocIdx;
                    return (
                      <button
                        key={pg.id}
                        type="button"
                        onClick={() => setActiveDocIdx(idx)}
                        className={`relative shrink-0 w-14 rounded-lg border p-1 transition-all cursor-pointer text-left ${
                          isActive
                            ? "border-amber-600 bg-amber-50/70 dark:bg-amber-950/30 ring-1 ring-amber-500/40"
                            : "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950 hover:border-slate-300 dark:hover:border-zinc-700"
                        }`}
                      >
                        <div className="w-full h-14 rounded overflow-hidden bg-white border border-slate-200/70 dark:border-zinc-800">
                          <img
                            src={pg.dataUrl}
                            alt={`Page ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="flex items-center justify-between mt-1 text-[9.5px] font-mono tabular-nums leading-none">
                          <span className="font-bold text-slate-800 dark:text-zinc-100">P{idx + 1}</span>
                          <span className="text-slate-500 dark:text-zinc-400 truncate max-w-[30px]">
                            {dims.tag}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {activeDocPage ? (
                <div className="space-y-3">
                  {/* Page Toolbar: Undo/Redo, Reorder, Duplicate, Auto Crop, Full Frame, Rotate, Delete */}
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 truncate">
                      Page {activeDocIdx + 1} Corners
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={docUndoStack.length === 0}
                        onClick={handleDocUndo}
                        className="p-1 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                        title="Undo (Ctrl+Z)"
                      >
                        <Undo2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={docRedoStack.length === 0}
                        onClick={handleDocRedo}
                        className="p-1 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                        title="Redo (Ctrl+Y)"
                      >
                        <Redo2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={activeDocIdx === 0}
                        onClick={() => {
                          commitDocPagesEdit((prev) => {
                            const n = [...prev];
                            [n[activeDocIdx - 1], n[activeDocIdx]] = [n[activeDocIdx], n[activeDocIdx - 1]];
                            return n;
                          });
                          setActiveDocIdx((i) => Math.max(0, i - 1));
                        }}
                        className="p-1 rounded border border-slate-200 dark:border-zinc-700 disabled:opacity-30 cursor-pointer"
                        title="Move page earlier"
                      >
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={activeDocIdx === docPages.length - 1}
                        onClick={() => {
                          commitDocPagesEdit((prev) => {
                            const n = [...prev];
                            [n[activeDocIdx + 1], n[activeDocIdx]] = [n[activeDocIdx], n[activeDocIdx + 1]];
                            return n;
                          });
                          setActiveDocIdx((i) => Math.min(docPages.length - 1, i + 1));
                        }}
                        className="p-1 rounded border border-slate-200 dark:border-zinc-700 disabled:opacity-30 cursor-pointer"
                        title="Move page later"
                      >
                        <ArrowRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={duplicateActiveDocPage}
                        className="p-1 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                        title="Duplicate page"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveDocPage({
                            corners: detectDocumentQuad(activeDocPage.img, activeDocPage.rotation),
                          })
                        }
                        className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 text-[10px] font-semibold cursor-pointer flex items-center gap-0.5 hover:bg-slate-100 dark:hover:bg-zinc-800"
                        title="Auto detect document corners"
                      >
                        <Sparkles className="w-3 h-3 text-amber-600" /> Auto
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveDocPage({
                            corners: [
                              { x: 0, y: 0 },
                              { x: 1, y: 0 },
                              { x: 1, y: 1 },
                              { x: 0, y: 1 },
                            ],
                          })
                        }
                        className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 text-[10px] font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-zinc-800"
                        title="Reset to full frame"
                      >
                        Full
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const nextRot = (activeDocPage.rotation + 90) % 360;
                          updateActiveDocPage({
                            rotation: nextRot,
                            corners: detectDocumentQuad(activeDocPage.img, nextRot),
                          });
                        }}
                        className="p-1 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                        title="Rotate 90°"
                      >
                        <RotateCw className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={deleteActiveDocPage}
                        className="p-1 rounded border border-red-200 dark:border-red-900/50 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        title="Delete page (Delete key)"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Interactive 4-Corner Perspective Crop */}
                  <InteractiveQuadEditor
                    imageSrc={activeDocPage.dataUrl}
                    rotation={activeDocPage.rotation}
                    corners={activeDocPage.corners}
                    onChange={(corners) => updateActiveDocPage({ corners })}
                  />

                  {/* Document Page Size & Orientation (Any Size!) */}
                  <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700 dark:text-zinc-300">
                        Document Size / पेज साइज़
                      </span>
                      <span className="font-mono tabular-nums text-[10.5px] text-amber-700 dark:text-amber-400 font-bold">
                        {activeDocDims.wMm.toFixed(0)} × {activeDocDims.hMm.toFixed(0)} mm
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={activeDocPage.pageSizeId}
                        onChange={(e) => {
                          const nextId = e.target.value as DocPageSizeId;
                          const preset = DOC_PAGE_SIZE_PRESETS.find((p) => p.id === nextId);
                          updateActiveDocPage({
                            pageSizeId: nextId,
                            orientation: preset?.defaultOrient || activeDocPage.orientation,
                          });
                        }}
                        className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[11px] font-semibold text-slate-800 dark:text-zinc-100"
                      >
                        {DOC_PAGE_SIZE_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>

                      <div className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[10.5px] font-semibold">
                        <button
                          type="button"
                          disabled={activeDocPage.pageSizeId === "auto"}
                          onClick={() => updateActiveDocPage({ orientation: "portrait" })}
                          className={`py-1 rounded-md cursor-pointer disabled:opacity-40 ${
                            activeDocPage.orientation === "portrait"
                              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                              : "text-slate-500 dark:text-zinc-400"
                          }`}
                        >
                          Portrait
                        </button>
                        <button
                          type="button"
                          disabled={activeDocPage.pageSizeId === "auto"}
                          onClick={() => updateActiveDocPage({ orientation: "landscape" })}
                          className={`py-1 rounded-md cursor-pointer disabled:opacity-40 ${
                            activeDocPage.orientation === "landscape"
                              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                              : "text-slate-500 dark:text-zinc-400"
                          }`}
                        >
                          Landscape
                        </button>
                      </div>
                    </div>

                    {activeDocPage.pageSizeId === "custom" && (
                      <div className="grid grid-cols-2 gap-1.5 pt-0.5 font-mono text-xs">
                        <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950">
                          <span className="text-[10px] font-sans text-slate-500">W:</span>
                          <input
                            type="number"
                            min={40}
                            max={420}
                            value={activeDocPage.customMm.w}
                            onChange={(e) =>
                              updateActiveDocPage({
                                customMm: { ...activeDocPage.customMm, w: Number(e.target.value) || 210 },
                              })
                            }
                            className="w-full bg-transparent text-xs font-bold focus:outline-none"
                          />
                          <span className="text-[10px] text-slate-400">mm</span>
                        </label>
                        <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950">
                          <span className="text-[10px] font-sans text-slate-500">H:</span>
                          <input
                            type="number"
                            min={40}
                            max={594}
                            value={activeDocPage.customMm.h}
                            onChange={(e) =>
                              updateActiveDocPage({
                                customMm: { ...activeDocPage.customMm, h: Number(e.target.value) || 297 },
                              })
                            }
                            className="w-full bg-transparent text-xs font-bold focus:outline-none"
                          />
                          <span className="text-[10px] text-slate-400">mm</span>
                        </label>
                      </div>
                    )}
                  </div>

                  {/* 5 Scan Filters + Brightness/Contrast */}
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700 dark:text-zinc-300">
                        Scan Enhancement / फ़िल्टर
                      </span>
                      {docPages.length > 1 && (
                        <button
                          type="button"
                          onClick={applyActiveSettingsToAllPages}
                          className="text-[10.5px] font-semibold text-amber-600 hover:text-amber-500 cursor-pointer"
                        >
                          Apply Size &amp; Filter to All ({docPages.length})
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-5 gap-1">
                      {FILTER_PRESETS.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => updateActiveDocPage({ filter: f.id })}
                          className={`py-1.5 px-1 rounded-lg border text-[10px] font-semibold cursor-pointer truncate transition-colors ${
                            activeDocPage.filter === f.id
                              ? "bg-amber-600 border-amber-600 text-white"
                              : "border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-[11px] font-mono tabular-nums">
                      <div>
                        <div className="flex justify-between text-slate-500">
                          <span className="font-sans">Brightness</span>
                          <span>{activeDocPage.brightness > 0 ? `+${activeDocPage.brightness}` : activeDocPage.brightness}</span>
                        </div>
                        <input
                          type="range"
                          min={-35}
                          max={35}
                          value={activeDocPage.brightness}
                          onChange={(e) => updateActiveDocPage({ brightness: Number(e.target.value) })}
                          className="w-full accent-amber-600"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between text-slate-500">
                          <span className="font-sans">Contrast</span>
                          <span>{activeDocPage.contrast > 0 ? `+${activeDocPage.contrast}` : activeDocPage.contrast}</span>
                        </div>
                        <input
                          type="range"
                          min={-30}
                          max={50}
                          value={activeDocPage.contrast}
                          onChange={(e) => updateActiveDocPage({ contrast: Number(e.target.value) })}
                          className="w-full accent-amber-600"
                        />
                      </div>
                    </div>

                    {/* Margin & Fit Controls */}
                    <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                      <div className="flex items-center justify-between px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950">
                        <span className="text-slate-500">Margin</span>
                        <select
                          value={docPdfMarginMm}
                          onChange={(e) => setDocPdfMarginMm(Number(e.target.value))}
                          className="bg-transparent font-mono font-bold text-slate-800 dark:text-zinc-100 focus:outline-none cursor-pointer"
                        >
                          <option value={0}>0 mm</option>
                          <option value={4}>4 mm</option>
                          <option value={6}>6 mm</option>
                          <option value={10}>10 mm</option>
                          <option value={15}>15 mm</option>
                        </select>
                      </div>

                      <div className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[10.5px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setDocScaleMode("fit")}
                          className={`py-0.5 rounded-md cursor-pointer ${
                            docScaleMode === "fit"
                              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                              : "text-slate-500 dark:text-zinc-400"
                          }`}
                        >
                          Fit Ratio
                        </button>
                        <button
                          type="button"
                          onClick={() => setDocScaleMode("fill")}
                          className={`py-0.5 rounded-md cursor-pointer ${
                            docScaleMode === "fill"
                              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                              : "text-slate-500 dark:text-zinc-400"
                          }`}
                        >
                          Stretch Fill
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  className={`p-7 rounded-xl border-2 border-dashed text-center space-y-2.5 transition-colors ${
                    isDocDragOver
                      ? "border-amber-500 bg-amber-50/40 dark:bg-amber-950/20"
                      : "border-slate-200 dark:border-zinc-800 bg-slate-50/40 dark:bg-zinc-950/40"
                  }`}
                >
                  <ScanLine className="w-9 h-9 text-amber-600 mx-auto" />
                  <div className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                    Multi-Document Scanner (Any Size)
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400 leading-relaxed">
                    Drop or upload bills, certificates, legal papers, notebooks, IDs, or PDFs — flatten perspective, clean shadows, print directly, or export as Multi-Page PDF &amp; Word (.docx).
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <label className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Docs / PDF</span>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        multiple
                        onChange={(e) => {
                          handleUploadDocFiles(e.target.files);
                          e.target.value = "";
                        }}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setPrinterScanTarget("doc")}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Printer Scanner</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCameraTarget("doc")}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5 text-amber-600" />
                      <span>Scan Camera</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* PINNED MULTI-FORMAT EXPORT & DIRECT PRINT BAR */}
            <div className="p-3 border-t border-slate-100 dark:border-zinc-800 space-y-2 bg-slate-50/70 dark:bg-zinc-950/60 shrink-0">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isExporting || docPages.length === 0}
                  onClick={handleExportScannedDocPdf}
                  className="py-2.5 px-3 rounded-xl bg-amber-700 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <FileText className="w-4 h-4 shrink-0" />
                  <span>{isExporting ? "Saving..." : `Multi PDF (${docPages.length})`}</span>
                </button>
                <button
                  type="button"
                  disabled={isExporting || docPages.length === 0}
                  onClick={handleExportScannedDocx}
                  className="py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  <span>Word (.docx)</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                <button
                  type="button"
                  disabled={docPages.length === 0}
                  onClick={() => setDocViewMode("print-preview")}
                  className="py-1.5 px-2 rounded-lg border border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5 shrink-0" />
                  <span>Print Preview</span>
                </button>
                <button
                  type="button"
                  disabled={isExporting || docPages.length === 0}
                  onClick={handlePrintScannedDocuments}
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 shrink-0" />
                  <span>Direct Print</span>
                </button>
                <button
                  type="button"
                  disabled={isExporting || docPages.length === 0}
                  onClick={handleExportScannedImages}
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <FolderArchive className="w-3.5 h-3.5 shrink-0" />
                  <span>{docPages.length > 1 ? "All ZIP" : "PNG"}</span>
                </button>
              </div>

              {(onSendToPdfStudio || onSendToPdfCompress) && docPages.length > 0 && (
                <div className="grid grid-cols-2 gap-1.5">
                  {onSendToPdfCompress && (
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={handleCompressScannedPdf}
                      className="py-1.5 px-2 rounded-lg border border-amber-400/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-[11px] font-bold hover:bg-amber-100 dark:hover:bg-amber-950/50 flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                      title="Compress this scanned PDF to exact Govt portal KB limit (100/200/300/500 KB)"
                    >
                      <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Compress to KB</span>
                    </button>
                  )}
                  {onSendToPdfStudio && (
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={handleOpenScannedInPdfStudio}
                      className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    >
                      <FileSignature className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Sign / Lock PDF</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT LIVE FLATTENED SCAN PREVIEW & HYBRID OCR PANEL (Pinned on top on mobile once docs exist) */}
          <div
            className={`${
              docPages.length > 0 ? "flex" : "hidden md:flex"
            } order-1 md:order-2 flex-1 min-w-0 min-h-0 h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
          >
            <div className="px-3 sm:px-4 py-1.5 sm:py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 min-h-[40px] sm:min-h-[44px]">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setMobileToolsOpen((v) => !v)}
                  className={`md:hidden px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                    mobileToolsOpen
                      ? "bg-amber-600 border-amber-600 text-white"
                      : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200"
                  }`}
                >
                  {mobileToolsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
                  <span>{mobileToolsOpen ? "Hide" : "Tools"}</span>
                </button>
                {/* Preview vs Hybrid OCR Switcher */}
                <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setRightPaneTab("preview")}
                    className={`px-2.5 py-1 rounded-md cursor-pointer flex items-center gap-1 ${
                      rightPaneTab === "preview"
                        ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                        : "text-slate-500 dark:text-zinc-400"
                    }`}
                  >
                    <Eye className="w-3 h-3" />
                    <span>Scan Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPaneTab("ocr")}
                    className={`px-2.5 py-1 rounded-md cursor-pointer flex items-center gap-1 ${
                      rightPaneTab === "ocr"
                        ? "bg-amber-700 text-white shadow-xs"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    <Languages className="w-3 h-3" />
                    <span>OCR Text (Hindi/Eng)</span>
                    {activeDocPage?.ocrText?.trim() && (
                      <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                    )}
                  </button>
                </div>

                {docPages.length > 1 && (
                  <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-0.5">
                    <button
                      type="button"
                      disabled={activeDocIdx <= 0}
                      onClick={() => setActiveDocIdx((i) => Math.max(0, i - 1))}
                      className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                      aria-label="Previous scanned page"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-1.5 font-mono text-[10.5px] font-semibold">
                      P{activeDocIdx + 1}/{docPages.length}
                    </span>
                    <button
                      type="button"
                      disabled={activeDocIdx >= docPages.length - 1}
                      onClick={() => setActiveDocIdx((i) => Math.min(docPages.length - 1, i + 1))}
                      className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                      aria-label="Next scanned page"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                {rightPaneTab === "preview" && docPreviewUrl && (
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                    <button
                      type="button"
                      onClick={() =>
                        setDocEditorZoom((z) => {
                          const cur = z === "fit" ? 1.0 : z;
                          return Math.max(0.5, Math.round((cur - 0.25) * 100) / 100);
                        })
                      }
                      aria-label="Zoom out scan preview"
                      title="Zoom Out Scan Preview"
                      className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDocEditorZoom("fit")}
                      className="px-1.5 py-0.5 text-[10.5px] font-semibold cursor-pointer"
                      title="Fit Scan Preview"
                    >
                      {docEditorZoom === "fit" ? "Fit" : `${Math.round(docEditorZoom * 100)}%`}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDocEditorZoom((z) => {
                          const cur = z === "fit" ? 1.0 : z;
                          return Math.min(3.0, Math.round((cur + 0.25) * 100) / 100);
                        })
                      }
                      aria-label="Zoom in scan preview"
                      title="Zoom In Scan Preview"
                      className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDocEditorZoom(2.0)}
                      className={`hidden sm:inline-flex px-1.5 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                        docEditorZoom === 2.0
                          ? "bg-amber-600 text-white"
                          : "text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800"
                      }`}
                      title="Zoom Scan Preview to 200%"
                    >
                      200%
                    </button>
                  </div>
                )}
                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-zinc-400">
                  {activeDocDims.wMm.toFixed(0)} × {activeDocDims.hMm.toFixed(0)} mm
                </span>
                {docPages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDocViewMode("print-preview")}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>Print Preview</span>
                  </button>
                )}
              </div>
            </div>

            {rightPaneTab === "ocr" ? (
              /* HYBRID OCR WORKSPACE: OFFLINE TESSERACT + AI HD GEMINI VISION */
              <div className="flex-1 min-h-0 md:min-h-[360px] flex flex-col p-4 gap-3 bg-slate-50/70 dark:bg-zinc-950/60 overflow-y-auto">
                {activeDocPage ? (
                  <>
                    <div className="p-3 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-zinc-100">
                            Hybrid Document OCR — Page {activeDocIdx + 1} of {docPages.length}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                            Extract Hindi (Devanagari) &amp; English text into Editable Word (.docx) or Searchable PDF.
                          </p>
                        </div>

                        <select
                          value={ocrLanguage}
                          onChange={(e) => setOcrLanguage(e.target.value as OcrLanguage)}
                          aria-label="OCR Language"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-[11px] font-semibold"
                        >
                          <option value="eng+hin">Hindi + English</option>
                          <option value="eng">English Only (Fastest)</option>
                          <option value="hin">Hindi (Devanagari)</option>
                        </select>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isRunningOcr}
                          onClick={() => handleRunOcr("offline", "active")}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                        >
                          {isRunningOcr ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
                          <span>Offline OCR (Free · Page {activeDocIdx + 1})</span>
                        </button>

                        <button
                          type="button"
                          disabled={isRunningOcr}
                          onClick={() => handleRunOcr("ai-hd", "active")}
                          className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                          title="Best for complex Hindi Devanagari, tables, stamps & handwritten forms"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>AI HD OCR (Hindi &amp; Tables)</span>
                        </button>

                        {docPages.length > 1 && (
                          <button
                            type="button"
                            disabled={isRunningOcr}
                            onClick={() => handleRunOcr("offline", "all")}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                          >
                            Scan All {docPages.length} Pages (Offline)
                          </button>
                        )}
                      </div>

                      {isRunningOcr && (
                        <div className="space-y-1.5 pt-1">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-zinc-300">
                            <span className="truncate">{ocrProgressLabel || "Reading text..."}</span>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono font-bold">{ocrProgressPct}%</span>
                              <button
                                type="button"
                                onClick={handleCancelOcr}
                                className="px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                                title="Cancel running OCR immediately"
                              >
                                <Square className="w-2.5 h-2.5 fill-current" />
                                <span>Stop</span>
                              </button>
                            </div>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                            <div
                              className="h-full bg-amber-600 transition-all duration-300"
                              style={{ width: `${ocrProgressPct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex-1 flex flex-col gap-2 min-h-[200px]">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-700 dark:text-zinc-300">
                          Extracted Editable Text (Edit freely before Word / PDF export):
                        </span>
                        <button
                          type="button"
                          disabled={!activeDocPage.ocrText?.trim()}
                          onClick={async () => {
                            if (!activeDocPage.ocrText) return;
                            try {
                              await navigator.clipboard.writeText(activeDocPage.ocrText);
                              setCopiedOcrNotice(true);
                              setTimeout(() => setCopiedOcrNotice(false), 1800);
                            } catch {
                              // ignore clipboard error
                            }
                          }}
                          className="px-2 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          <ClipboardCopy className="w-3 h-3" />
                          <span>{copiedOcrNotice ? "Copied!" : "Copy Text"}</span>
                        </button>
                      </div>

                      <textarea
                        value={activeDocPage.ocrText || ""}
                        onChange={(e) =>
                          commitDocPagesEdit(
                            (prev) =>
                              prev.map((p, idx) =>
                                idx === activeDocIdx ? { ...p, ocrText: e.target.value } : p
                              ),
                            false
                          )
                        }
                        placeholder="Click 'Offline OCR' (works without internet) or 'AI HD OCR' (best for Hindi Devanagari & tables) above to read this scanned page..."
                        className="flex-1 w-full min-h-[190px] p-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs leading-relaxed text-slate-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40 resize-none"
                      />

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={isExporting || !docPages.some((p) => p.ocrText?.trim())}
                          onClick={handleExportEditableOcrDocx}
                          className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                        >
                          <FileSpreadsheet className="w-4 h-4" />
                          <span>Download Editable Word (.docx)</span>
                        </button>
                        <button
                          type="button"
                          disabled={isExporting || docPages.length === 0}
                          onClick={handleExportSearchablePdf}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                        >
                          <Download className="w-4 h-4" />
                          <span>Download Searchable PDF</span>
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
                    Scan or upload a document page on the left to extract Hindi/English text.
                  </div>
                )}
              </div>
            ) : (
              <div
                className="flex-1 min-h-0 md:min-h-[360px] p-5 bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] overflow-auto"
                onWheel={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    const delta = e.deltaY < 0 ? 0.2 : -0.2;
                    setDocEditorZoom((z) => {
                      const cur = z === "fit" ? 1.0 : z;
                      return Math.max(0.5, Math.min(3.0, Math.round((cur + delta) * 100) / 100));
                    });
                  }
                }}
              >
                <div className="w-max min-w-full min-h-full flex items-center justify-center">
                {docPreviewUrl ? (
                  <div
                    className="bg-white shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] border border-slate-200 dark:border-zinc-700 rounded-sm overflow-hidden"
                    style={{ padding: `${Math.min(24, docPdfMarginMm * 2)}px` }}
                  >
                    <img
                      src={docPreviewUrl}
                      alt="Flattened document scan preview"
                      style={
                        docEditorZoom === "fit"
                          ? undefined
                          : {
                              width: `${Math.round(activeDocDims.wMm * (96 / 25.4) * docEditorZoom)}px`,
                              height: "auto",
                            }
                      }
                      className={
                        docEditorZoom === "fit"
                          ? "max-h-full md:max-h-[calc(100dvh-250px)] min-h-0 md:min-h-[280px] max-w-full w-auto block"
                          : "block max-w-none"
                      }
                    />
                  </div>
                ) : (
                  <div className="text-center space-y-2 max-w-sm">
                    <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 flex items-center justify-center mx-auto">
                      <ScanLine className="w-6 h-6 text-amber-600" />
                    </div>
                    <div className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                      Ready to Scan Any Document
                    </div>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                      Add 1 or multiple document photos, PDFs, or physical printer scans on the left. Flatten perspective, extract Hindi/English text via OCR, print directly, or export to PDF &amp; Word (.docx).
                    </p>
                  </div>
                )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* LIVE CAMERA CAPTURE MODAL */}
      {cameraTarget && (
        <CameraCapture
          onCapture={(dataUrl) => {
            const target = cameraTarget;
            setCameraTarget(null);
            if (target === "front" || target === "back") {
              loadSideFromDataUrl(target, dataUrl);
            } else {
              addDocScanFromDataUrl(dataUrl, `Camera_Scan_${docPages.length + 1}.jpg`);
            }
          }}
          onClose={() => setCameraTarget(null)}
        />
      )}

      {/* PHYSICAL PRINTER / FLATBED SCANNER MODAL */}
      {printerScanTarget && (
        <PrinterScannerModal
          targetLabel={
            printerScanTarget === "front"
              ? "ID Card Front Side"
              : printerScanTarget === "back"
              ? "ID Card Back Side"
              : "Multi-Document Scanner"
          }
          allowMultiPage={printerScanTarget === "doc"}
          isWatchingFolder={Boolean(watchedFolderName)}
          watchedFolderName={watchedFolderName}
          onStartWatchFolder={printerScanTarget === "doc" ? startWatchPrinterFolder : undefined}
          onStopWatchFolder={printerScanTarget === "doc" ? stopWatchPrinterFolder : undefined}
          onUploadFallbackFiles={(files) => {
            if (!files || files.length === 0) return;
            if (printerScanTarget === "front" || printerScanTarget === "back") {
              handleUploadCardFile(printerScanTarget, files[0]);
            } else {
              handleUploadDocFiles(files);
            }
          }}
          onScanComplete={async (scan) => {
            if (printerScanTarget === "front" || printerScanTarget === "back") {
              await loadSideFromDataUrl(printerScanTarget, scan.dataUrl);
              setStatusNotice(`Scanned ${printerScanTarget.toUpperCase()} side directly from physical printer scanner.`);
            } else {
              await addDocScanFromDataUrl(scan.dataUrl, scan.filename, {
                skipAutoQuad: scan.isFlatbedDirect,
                defaultFilter: "original",
              });
              setStatusNotice(`Scanned "${scan.filename}" directly from physical printer scanner.`);
            }
          }}
          onClose={() => setPrinterScanTarget(null)}
        />
      )}

      {printStudio.printToast && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold shadow-lg flex items-center gap-2"
        >
          <span>{printStudio.printToast}</span>
          <button
            type="button"
            onClick={() => printStudio.setPrintToast(null)}
            aria-label="Dismiss print notification"
            className="text-emerald-100 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <PrintStudioModal {...printStudio.modalProps} />

      {/* ID CARD FRONT & BACK CLARITY ZOOM MODAL (300 DPI) */}
      {idCardInspectorSide && idCardInspectorUrls && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ID Card Clarity Zoom"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIdCardInspectorSide(null);
          }}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
        >
          <div className="w-full max-w-5xl max-h-[92dvh] flex flex-col rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-zinc-950 shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-100">
                  ID Card Clarity Zoom (300 DPI)
                </span>
                <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-zinc-800 p-0.5 text-[11px] font-semibold">
                  {(
                    [
                      { id: "both", label: "Front + Back", enabled: Boolean(idCardInspectorUrls.front && idCardInspectorUrls.back) },
                      { id: "front", label: "Front", enabled: Boolean(idCardInspectorUrls.front) },
                      { id: "back", label: "Back", enabled: Boolean(idCardInspectorUrls.back) },
                    ] as const
                  )
                    .filter((t) => t.enabled)
                    .map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setIdCardInspectorSide(tab.id)}
                        className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                          idCardInspectorSide === tab.id
                            ? "bg-white dark:bg-zinc-900 text-amber-600 dark:text-amber-400 shadow-xs"
                            : "text-slate-600 dark:text-zinc-400"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {([1, 1.5, 2, 3] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setIdCardInspectorZoom(z)}
                    className={`px-2 py-1 rounded-md text-[11px] font-mono font-bold cursor-pointer ${
                      idCardInspectorZoom === z
                        ? "bg-amber-600 text-white"
                        : "bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
                    }`}
                  >
                    {Math.round(z * 100)}%
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setIdCardInspectorSide(null)}
                  aria-label="Close ID card clarity zoom"
                  className="ml-1 w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-auto p-5 bg-slate-100 dark:bg-zinc-950">
              <div className="w-max min-w-full flex flex-wrap items-start justify-center gap-6">
                {(idCardInspectorSide === "both" || idCardInspectorSide === "front") &&
                  idCardInspectorUrls.front && (
                    <div className="flex flex-col items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-600 dark:text-zinc-400">
                        Front Side · {Math.round(idCardInspectorZoom * 100)}%
                      </span>
                      <img
                        src={idCardInspectorUrls.front}
                        alt="Front ID Card Zoom"
                        style={{ width: `${Math.round(420 * idCardInspectorZoom)}px` }}
                        className="rounded-lg bg-white shadow-xl ring-1 ring-slate-300 dark:ring-zinc-700 block"
                      />
                    </div>
                  )}
                {(idCardInspectorSide === "both" || idCardInspectorSide === "back") &&
                  idCardInspectorUrls.back && (
                    <div className="flex flex-col items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-600 dark:text-zinc-400">
                        Back Side · {Math.round(idCardInspectorZoom * 100)}%
                      </span>
                      <img
                        src={idCardInspectorUrls.back}
                        alt="Back ID Card Zoom"
                        style={{ width: `${Math.round(420 * idCardInspectorZoom)}px` }}
                        className="rounded-lg bg-white shadow-xl ring-1 ring-slate-300 dark:ring-zinc-700 block"
                      />
                    </div>
                  )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

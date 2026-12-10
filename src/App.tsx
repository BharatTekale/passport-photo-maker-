/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, Suspense, lazy } from "react";
import {
  PASSPORT_SIZES,
  SHEET_SIZES,
  PassportSize,
  SheetSize,
  PhotoFilters,
  NameDateStripConfig,
  SheetPhotoItem,
  ActiveOutfit,
} from "./types";
import { FilterControls } from "./components/FilterControls";
import { CameraCapture } from "./components/CameraCapture";
import type {
  FullImageCropStageHandle,
  NormalizedCropRect,
} from "./components/FullImageCropStage";
import type { PdfToolkitTool } from "./components/PdfToolkit";
import type { StudioLaunchTarget } from "./components/StudioHomeHub";
import { ShortcutHelpModal } from "./components/ShortcutHelpModal";
import { CommandPaletteModal } from "./components/CommandPaletteModal";
import { QuickReprintPopover } from "./components/QuickReprintPopover";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { useTheme } from "./hooks/useTheme";
import {
  PWAInstallButton,
  OfflineIndicator,
  PWAUpdatePrompt,
} from "./components/PWAInstallButton";
import {
  applySmartBoundaryMatting,
  refineCutoutAndDecontaminate,
} from "./utils/edgeMatting";
import {
  applyOfflineStudioEnhance,
  OfflineEnhanceMode,
} from "./utils/imageEnhance";
import {
  segmentPortraitNeural,
  writeNeuralMatteToMaskPixels,
  detectPortraitFramingBox,
} from "./utils/neuralSegmentation";
import {
  ImageExifMetadata,
  extractImageMetadataFromBlob,
  extractImageMetadataFromDataUrl,
} from "./utils/exifMetadata";
import { PhotoMetadataPanel } from "./components/PhotoMetadataPanel";
import {
  DraftSummary,
  LocalReprintJob,
  listSavedDraftSummaries,
  listReprintJobs,
  saveWorkspaceDraft,
  loadWorkspaceDraft,
  clearWorkspaceDraft,
  clearAllWorkspaceDrafts,
} from "./utils/draftStorage";
import { urlOrDataToBlob, blobToDataUrl } from "./utils/blobMemoryPool";
import { useStudioShortcuts } from "./utils/useStudioShortcuts";
import {
  useRegisterStudioHistory,
  useStudioHistoryState,
} from "./utils/studioUndoBus";
import {
  FORMAL_OUTFIT_PRESETS,
  getFormalOutfitImage,
  createDefaultActiveOutfit,
  drawFormalOutfitOnCanvas,
} from "./utils/formalOutfits";

// Code-split heavy studio workspaces so initial boot stays fast on 4GB/8GB studio PCs
const PdfStudio = lazy(() =>
  import("./components/PdfStudio").then((m) => ({ default: m.PdfStudio }))
);
const ImageStudio = lazy(() =>
  import("./components/ImageStudio").then((m) => ({ default: m.ImageStudio }))
);
const ImageCompressor = lazy(() =>
  import("./components/ImageCompressor").then((m) => ({ default: m.ImageCompressor }))
);
const IdCardScannerStudio = lazy(() =>
  import("./components/IdCardScannerStudio").then((m) => ({
    default: m.IdCardScannerStudio,
  }))
);
const StudioHomeHub = lazy(() =>
  import("./components/StudioHomeHub").then((m) => ({ default: m.StudioHomeHub }))
);
const PrintLayoutPreview = lazy(() =>
  import("./components/PrintLayoutPreview").then((m) => ({
    default: m.PrintLayoutPreview,
  }))
);
const FullImageCropStage = lazy(() =>
  import("./components/FullImageCropStage").then((m) => ({
    default: m.FullImageCropStage,
  }))
);
import {
  Upload,
  Camera,
  Crop,
  Layers,
  Sliders,
  Printer,
  Sparkles,
  Scissors,
  Check,
  RefreshCcw,
  ArrowRight,
  ArrowLeft,
  Grid,
  Eraser,
  Paintbrush,
  Undo,
  Redo,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  RotateCw,
  Shield,
  Minus,
  Plus,
  FileSignature,
  Sun,
  Moon,
  Columns2,
  Wand2,
  Calendar,
  Undo2,
  ChevronDown,
  X,
  Eye,
  EyeOff,
  Loader2,
  Minimize2,
  Contrast,
  CreditCard,
  LayoutGrid,
  Keyboard,
  History,
  ScanFace,
  Shirt,
  ShieldAlert,
  Lock,
  Unlock,
  Maximize2,
  Search,
  ChevronUp,
  MoreHorizontal,
  Download,
} from "lucide-react";

interface SerializedSheetPhotoDraft {
  id: string;
  label: string;
  copies: number;
  dataBlob: Blob;
  rawBlob?: Blob;
}

interface PassportDraftPayload {
  imageBlob: Blob;
  selectedSizeId: string;
  customSize: { widthMm: number; heightMm: number };
  cropScale: number;
  cropRotate: number;
  cropX: number;
  cropY: number;
  backgroundColor: string;
  nameDateStrip: NameDateStripConfig;
  filters?: PhotoFilters;
  activeOutfit?: ActiveOutfit | null;
  activeSheetPhotoId?: string | null;
  sheetPhotos?: SerializedSheetPhotoDraft[];
}

function StudioWorkspaceSkeleton() {
  return (
    <div className="w-full min-h-[380px] flex flex-col items-center justify-center gap-3 p-8 text-slate-500 dark:text-zinc-400">
      <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
      <p className="text-xs font-semibold tracking-wide">Loading Studio Workspace...</p>
    </div>
  );
}

const QUICK_BG_COLORS = [
  { val: "#ffffff", label: "White", swatch: "#ffffff" },
  { val: "#3b82f6", label: "Blue", swatch: "#3b82f6" },
  { val: "#f1f5f9", label: "Grey", swatch: "#e2e8f0" },
  { val: "transparent", label: "Transp.", swatch: "transparent" },
] as const;

const DROPDOWN_BG_COLORS = [
  { val: "#1d4ed8", label: "Passport Blue" },
  { val: "#38bdf8", label: "Sky Blue" },
  { val: "#dbeafe", label: "Visa Light Blue" },
  { val: "#1e3a8a", label: "Navy Blue" },
  { val: "#f8fafc", label: "Off-White" },
  { val: "#cbd5e1", label: "Studio Grey" },
  { val: "#475569", label: "Dark Slate" },
  { val: "#dc2626", label: "Visa Red" },
  { val: "#991b1b", label: "Maroon Red" },
  { val: "#fce7f3", label: "Soft Pink" },
  { val: "#d1fae5", label: "Mint Green" },
  { val: "#16a34a", label: "Studio Green" },
  { val: "#fef3c7", label: "Warm Cream" },
  { val: "#111827", label: "Pure Black" },
] as const;

function getTodayDDMMYYYY(): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

export default function App() {
  const { theme, toggleTheme } = useTheme();

  // Primary State (supports PWA App Shortcuts via ?tool=passport|id-scan|pdf|compress|image-studio)
  const [activeApp, setActiveApp] = useState<
    "home" | "passport" | "image-studio" | "pdf" | "id-scan" | "compress"
  >(() => {
    if (typeof window === "undefined") return "home";
    const param = new URLSearchParams(window.location.search).get("tool");
    if (
      param === "passport" ||
      param === "image-studio" ||
      param === "pdf" ||
      param === "id-scan" ||
      param === "compress"
    ) {
      return param;
    }
    return "home";
  });
  const [incomingPdfForStudio, setIncomingPdfForStudio] = useState<{ id: number; file: File } | null>(null);
  const [pdfViewRequest, setPdfViewRequest] = useState<{
    id: number;
    tab: "toolkit" | "sign";
    tool?: PdfToolkitTool;
  } | null>(null);
  const [idScanModeRequest, setIdScanModeRequest] = useState<{
    id: number;
    mode: "id-card" | "doc-scanner";
  } | null>(null);

  const handleHomeLaunch = (target: StudioLaunchTarget) => {
    if (target.app === "pdf") {
      setIncomingPdfForStudio(null);
      setPdfViewRequest({
        id: Date.now(),
        tab: target.pdfTab,
        tool: target.pdfTool,
      });
      setActiveApp("pdf");
      return;
    }
    if (target.app === "id-scan") {
      setIdScanModeRequest({
        id: Date.now(),
        mode: target.scanMode,
      });
      setActiveApp("id-scan");
      return;
    }
    setActiveApp(target.app);
  };
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [originalUploadedImage, setOriginalUploadedImage] = useState<string | null>(null);
  const [uploadedMetadata, setUploadedMetadata] = useState<ImageExifMetadata | null>(null);
  const metadataRequestIdRef = useRef<number>(0);
  const [selectedSize, setSelectedSize] = useState<PassportSize>(PASSPORT_SIZES[0]);
  const [customSize, setCustomSize] = useState({ widthMm: 35, heightMm: 45 });
  const [currentStep, setCurrentStep] = useState<"upload" | "crop" | "bg-clothes" | "adjust" | "print">("upload");
  const [isDragOverUpload, setIsDragOverUpload] = useState(false);

  // Camera Capture state
  const [showCamera, setShowCamera] = useState(false);

  // Studio-wide upgrades: Shortcut modal, Command Palette, Tool Switcher, Auto Face-Center, Crash Recovery bar
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showToolSwitcherMenu, setShowToolSwitcherMenu] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [showMobileMoreSheet, setShowMobileMoreSheet] = useState(false);
  const [mobileReprints, setMobileReprints] = useState<LocalReprintJob[]>([]);
  const [showMobileReprintsList, setShowMobileReprintsList] = useState(false);
  const toolSwitcherRef = useRef<HTMLDivElement | null>(null);
  const activeHistory = useStudioHistoryState();

  useEffect(() => {
    setShowMobileMoreSheet(false);
    setShowMobileReprintsList(false);
  }, [activeApp]);

  useEffect(() => {
    if (!showMobileMoreSheet) return;
    let cancelled = false;
    listReprintJobs()
      .then((jobs) => {
        if (!cancelled) setMobileReprints(jobs.slice(0, 5));
      })
      .catch(() => {
        // ignore storage read error
      });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowMobileMoreSheet(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showMobileMoreSheet]);

  // Lightweight Passport parameter history (Crop + BG Color + Color Adjust) so Undo/Redo works across Steps 1, 2 & 3
  interface PassportParamSnapshot {
    cropScale: number;
    cropRotate: number;
    cropX: number;
    cropY: number;
    backgroundColor: string;
    filters: PhotoFilters;
  }
  const paramHistoryRef = useRef<PassportParamSnapshot[]>([]);
  const paramHistoryIdxRef = useRef<number>(-1);
  const isRestoringParamRef = useRef<boolean>(false);
  const [, setParamHistoryTick] = useState(0);
  const [isAutoCenteringFace, setIsAutoCenteringFace] = useState(false);
  const [faceCenterNotice, setFaceCenterNotice] = useState<string | null>(null);
  const [incomingCompressPdf, setIncomingCompressPdf] = useState<{ id: number; file: File } | null>(null);
  const [savedDrafts, setSavedDrafts] = useState<DraftSummary[]>([]);
  const [dismissedRecoveryBar, setDismissedRecoveryBar] = useState(false);
  const [scannerResumeRequest, setScannerResumeRequest] = useState<{
    id: number;
    key: "scanner" | "pvc-batch";
  } | null>(null);

  useStudioShortcuts({
    onToggleHelp: () => setShowShortcutHelp((v) => !v),
  });

  // Global desktop shortcuts: Ctrl+K (Quick Tool Switcher) & Alt+H (Close Tool / All Tools)
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowToolSwitcherMenu(false);
        setShowCommandPalette((v) => !v);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "h") {
        if (activeApp !== "home") {
          e.preventDefault();
          setShowToolSwitcherMenu(false);
          setActiveApp("home");
        }
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [activeApp]);

  // Close desktop tool-switcher menu on outside click or Escape
  useEffect(() => {
    if (!showToolSwitcherMenu) return;
    const onDocPointerDown = (e: MouseEvent) => {
      if (toolSwitcherRef.current && !toolSwitcherRef.current.contains(e.target as Node)) {
        setShowToolSwitcherMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowToolSwitcherMenu(false);
    };
    document.addEventListener("mousedown", onDocPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [showToolSwitcherMenu]);

  // Check IndexedDB for any auto-saved drafts on startup so accidental refreshes never lose customer work
  useEffect(() => {
    let active = true;
    listSavedDraftSummaries().then((list) => {
      if (active && list.length > 0) {
        setSavedDrafts(list);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Crop & Straighten transform states
  const [cropScale, setCropScale] = useState(100); // 30% to 500%
  const [cropRotate, setCropRotate] = useState(0); // -180 to 180 degrees
  const [cropX, setCropX] = useState(0); // offsets
  const [cropY, setCropY] = useState(0);
  const [showArGuides, setShowArGuides] = useState(true);

  // Full-Image Interactive Mouse Crop mode
  const [cropViewMode, setCropViewMode] = useState<"mouse-crop" | "passport-frame">("mouse-crop");
  const [fullCropLockAspect, setFullCropLockAspect] = useState<boolean>(true);
  const [fullCropRotation90, setFullCropRotation90] = useState<0 | 90 | 180 | 270>(0);
  const [lastFullCropRect, setLastFullCropRect] = useState<NormalizedCropRect | null>(null);
  const fullCropStageRef = useRef<FullImageCropStageHandle | null>(null);

  // Before / After split comparison overlay
  const [showBeforeAfter, setShowBeforeAfter] = useState(false);
  const [compareSplitPct, setCompareSplitPct] = useState(50);

  // Background removal / replacement states
  const [isBgRemoved, setIsBgRemoved] = useState(false);
  const [backgroundColor, setBackgroundColor] = useState("#ffffff");
  const [tolerance, setTolerance] = useState(35);
  const [bgMethod, setBgMethod] = useState<"canvas" | "ai" | "none">("none");
  const [selectedBgColorSample, setSelectedBgColorSample] = useState<{ r: number; g: number; b: number } | null>(null);

  // Smart Offline Background Removal Enhancements
  const [bgTool, setBgTool] = useState<"magic-wand" | "global-eraser" | "brush-erase" | "brush-restore" | "brush-protect" | "brush-unprotect">("magic-wand");
  const [brushSize, setBrushSize] = useState(30);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [brushCursor, setBrushCursor] = useState<{ x: number; y: number } | null>(null);
  const [showShieldOverlay, setShowShieldOverlay] = useState(false);
  const [previewMatte, setPreviewMatte] = useState(false);
  const [featherAmount, setFeatherAmount] = useState(1.2);
  const [edgeDefringe, setEdgeDefringe] = useState(1.5);
  const [studioShadow, setStudioShadow] = useState(false);
  const [edgeTrimPx, setEdgeTrimPx] = useState(0);
  const [bgColorDropdownOpen, setBgColorDropdownOpen] = useState(false);
  const bgColorDropdownRef = useRef<HTMLDivElement | null>(null);
  const lastBgActionRef = useRef<"auto" | "magic-wand" | "global-eraser" | "brush" | null>(null);

  useEffect(() => {
    if (!bgColorDropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (bgColorDropdownRef.current && !bgColorDropdownRef.current.contains(e.target as Node)) {
        setBgColorDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [bgColorDropdownOpen]);

  const isBrushing = useRef(false);
  const lastBrushPos = useRef<{ x: number; y: number } | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const shieldCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskTransformRef = useRef<{
    scale: number;
    rotate: number;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const maskUndoStack = useRef<ImageData[]>([]);
  const maskRedoStack = useRef<ImageData[]>([]);
  const lastMagicClickPos = useRef<{ x: number; y: number } | null>(null);
  const [isAutoSegmenting, setIsAutoSegmenting] = useState(false);
  const neuralMatteCacheRef = useRef<{
    key: string;
    fgProb: Float32Array;
    width: number;
    height: number;
  } | null>(null);
  const segmentRequestIdRef = useRef(0);

  // Final compiled image & Multi-Photo Print Sheet queue
  const [finalProcessedImage, setFinalProcessedImage] = useState<string>("");
  const [sheetPhotos, setSheetPhotos] = useState<SheetPhotoItem[]>([]);
  const [activeSheetPhotoId, setActiveSheetPhotoId] = useState<string | null>(null);
  const addNextPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      aiAbortRef.current?.abort();
    };
  }, []);

  // Fine-tuning Filters & Offline Auto-Enhance (Deblur / HD Clarity) states
  const [autoEnhance, setAutoEnhance] = useState(false);
  const [enhanceMode, setEnhanceMode] = useState<OfflineEnhanceMode>("hd");
  const [enhanceStrength, setEnhanceStrength] = useState(75);
  const [filters, setFilters] = useState<PhotoFilters>({
    brightness: 100,
    contrast: 100,
    saturation: 100,
    warmth: 0,
    sharpen: false,
    greyscale: false,
  });

  // Name & Date of Photo (DOP) Strip (Indian Govt Exams: SSC, UPSC, NEET, IBPS)
  const [nameDateStrip, setNameDateStrip] = useState<NameDateStripConfig>({
    enabled: false,
    name: "",
    date: getTodayDDMMYYYY(),
    showDatePrefix: true,
  });

  // Offline Vector Formal Suit / Blazer Overlay
  const [activeOutfit, setActiveOutfit] = useState<ActiveOutfit | null>(null);
  const outfitImgRef = useRef<HTMLImageElement | null>(null);
  const [outfitRenderTick, setOutfitRenderTick] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    if (!activeOutfit) {
      outfitImgRef.current = null;
      setOutfitRenderTick((t) => t + 1);
      return;
    }
    getFormalOutfitImage(activeOutfit.templateId).then((img) => {
      if (!cancelled) {
        outfitImgRef.current = img;
        setOutfitRenderTick((t) => t + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeOutfit?.templateId]);

  // Print Configuration states
  const [sheetSize, setSheetSize] = useState<SheetSize>(SHEET_SIZES[1]); // Default A6 paper
  const [customSheetSize, setCustomSheetSize] = useState({ widthMm: 105, heightMm: 148 });
  const [borderWidthPx, setBorderWidthPx] = useState(1);
  const [borderColor, setBorderColor] = useState("#000000");
  const [gapMm, setGapMm] = useState(3);
  const [showCuttingLines, setShowCuttingLines] = useState(true);

  // AI Loaders / Errors
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiActionLabel, setAiActionLabel] = useState("AI Processing...");
  const [aiError, setAiError] = useState<string | null>(null);

  // Canvas Refs
  const editorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const originalImgRef = useRef<HTMLImageElement | null>(null);
  const originalUploadedImgRef = useRef<HTMLImageElement | null>(null);
  const lastSizeKeyRef = useRef<string>(`${PASSPORT_SIZES[0].id}:${PASSPORT_SIZES[0].widthMm}x${PASSPORT_SIZES[0].heightMm}`);
  const undoRedoRef = useRef<{ undo: () => void; redo: () => void }>({ undo: () => {}, redo: () => {} });
  const wheelStateRef = useRef({ currentStep, showBeforeAfter, cropViewMode });
  wheelStateRef.current = { currentStep, showBeforeAfter, cropViewMode };

  // Recalculate or redraw active crop canvas
  useEffect(() => {
    if (imageBase64) {
      renderEditorCanvas();
    }
  }, [
    imageBase64,
    selectedSize,
    customSize,
    cropScale,
    cropRotate,
    cropX,
    cropY,
    selectedBgColorSample,
    tolerance,
    backgroundColor,
    isBgRemoved,
    bgMethod,
    bgTool,
    currentStep,
    showShieldOverlay,
    previewMatte,
    showBeforeAfter,
    filters,
    autoEnhance,
    enhanceMode,
    enhanceStrength,
    featherAmount,
    edgeDefringe,
    studioShadow,
    edgeTrimPx,
    nameDateStrip,
    activeOutfit,
    outfitRenderTick,
  ]);

  // Automatically refresh high-resolution print snapshot if Photo Size or visual settings change while on Step 4
  useEffect(() => {
    if (currentStep !== "print" || !imageBase64) return;
    const timer = window.setTimeout(() => {
      const freshUrl = getEditorCanvasDataUrl();
      if (freshUrl) {
        setFinalProcessedImage(freshUrl);
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [
    currentStep,
    imageBase64,
    selectedSize.id,
    selectedSize.widthMm,
    selectedSize.heightMm,
    customSize.widthMm,
    customSize.heightMm,
    cropScale,
    cropRotate,
    cropX,
    cropY,
    backgroundColor,
    isBgRemoved,
    bgMethod,
    filters,
    autoEnhance,
    enhanceMode,
    enhanceStrength,
    featherAmount,
    edgeDefringe,
    studioShadow,
    edgeTrimPx,
    nameDateStrip,
    activeOutfit,
    outfitRenderTick,
  ]);

  // Non-passive wheel zoom listener on canvas (eliminates passive event preventDefault console warning)
  useEffect(() => {
    const canvas = editorCanvasRef.current;
    if (!canvas) return;
    const onNativeWheel = (e: WheelEvent) => {
      if (
        wheelStateRef.current.currentStep !== "crop" ||
        wheelStateRef.current.cropViewMode !== "passport-frame" ||
        wheelStateRef.current.showBeforeAfter
      ) {
        return;
      }
      e.preventDefault();
      const delta = e.deltaY < 0 ? 5 : -5;
      setCropScale((prev) => Math.max(30, Math.min(500, prev + delta)));
    };
    canvas.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onNativeWheel);
  }, [imageBase64, currentStep]);

  // Seamlessly re-run offline cutout when Passport Size aspect ratio changes while BG is removed
  useEffect(() => {
    const wMm = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
    const hMm = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;
    const nextKey = `${selectedSize.id}:${wMm}x${hMm}`;
    if (nextKey === lastSizeKeyRef.current) return;
    lastSizeKeyRef.current = nextKey;

    if (imageBase64 && isBgRemoved && bgMethod === "canvas" && lastBgActionRef.current === "auto") {
      const timer = setTimeout(() => {
        runAutoSegmentSubject();
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [selectedSize.id, selectedSize.widthMm, selectedSize.heightMm, customSize.widthMm, customSize.heightMm]);

  // Handle local file selection (reset input value so re-uploading the same file always triggers onChange)
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      loadImageFile(file);
    }
    e.target.value = "";
  };

  const getNextSheetPhotoLabel = (existing: SheetPhotoItem[]) => {
    const used = new Set(existing.map((p) => p.label.trim().toLowerCase()));
    for (let i = 0; i < 200; i++) {
      const candidate = i < 26 ? `Photo ${String.fromCharCode(65 + i)}` : `Photo ${i + 1}`;
      if (!used.has(candidate.toLowerCase())) return candidate;
    }
    return `Photo ${existing.length + 1}`;
  };

  const initializeSingleSheetPhoto = (rawSourceUrl: string) => {
    const newId = `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const defaultCopies = sheetSize.id === "a4" ? 36 : sheetSize.id === "custom" ? 12 : 8;
    setSheetPhotos([
      {
        id: newId,
        label: "Photo A",
        dataUrl: "",
        rawSourceUrl,
        copies: defaultCopies,
      },
    ]);
    setActiveSheetPhotoId(newId);
  };

  const loadImageFile = (file: File, mode: "replace-all" | "append-next" = "replace-all") => {
    // Strictly read-only EXIF & container metadata extraction on the untouched original File
    const reqId = ++metadataRequestIdRef.current;
    extractImageMetadataFromBlob(file)
      .then((meta) => {
        if (metadataRequestIdRef.current === reqId) {
          setUploadedMetadata(meta);
        }
      })
      .catch(() => {
        if (metadataRequestIdRef.current === reqId) {
          setUploadedMetadata(null);
        }
      });

    const reader = new FileReader();
    reader.onload = (event) => {
      if (event.target?.result) {
        const resultStr = event.target.result as string;
        if (mode === "append-next") {
          const newId = `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const sheetCapacityGuess = sheetSize.id === "a4" ? 36 : sheetSize.id === "custom" ? 12 : 8;
          setSheetPhotos((prev) => {
            const wasSingleDefault = prev.length === 1 && prev[0].copies >= sheetCapacityGuess;
            const nextCopies = wasSingleDefault
              ? Math.max(2, Math.floor(sheetCapacityGuess / 2))
              : sheetSize.id === "a4"
              ? 4
              : 2;
            const updatedPrev = wasSingleDefault
              ? [{ ...prev[0], copies: Math.max(2, sheetCapacityGuess - nextCopies) }]
              : prev;
            return [
              ...updatedPrev,
              {
                id: newId,
                label: getNextSheetPhotoLabel(updatedPrev),
                dataUrl: "",
                rawSourceUrl: resultStr,
                copies: nextCopies,
              },
            ];
          });
          setActiveSheetPhotoId(newId);
        } else {
          initializeSingleSheetPhoto(resultStr);
        }
        setImageBase64(resultStr);
        setOriginalUploadedImage(resultStr);
        resetEditorStates();
        setCurrentStep("crop");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveCurrentAndAddNext = () => {
    const latestSnapshot = finalProcessedImage || getEditorCanvasDataUrl();
    if (latestSnapshot) {
      setSheetPhotos((prev) => {
        if (prev.length === 0) {
          const firstId = activeSheetPhotoId || `photo-${Date.now()}`;
          return [
            {
              id: firstId,
              label: "Photo A",
              dataUrl: latestSnapshot,
              rawSourceUrl: originalUploadedImage || imageBase64 || latestSnapshot,
              copies: sheetSize.id === "a4" ? 36 : 8,
            },
          ];
        }
        return prev.map((item) =>
          item.id === activeSheetPhotoId
            ? {
                ...item,
                dataUrl: latestSnapshot,
                rawSourceUrl: item.rawSourceUrl || originalUploadedImage || imageBase64 || latestSnapshot,
              }
            : item
        );
      });
    }
    addNextPhotoInputRef.current?.click();
  };

  const handleAddNextPhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      loadImageFile(file, "append-next");
    }
    e.target.value = "";
  };

  const handleEditSheetPhoto = (photoId: string) => {
    if (photoId === activeSheetPhotoId) {
      setCurrentStep("crop");
      return;
    }

    // Snapshot the currently active studio photo before switching so edits are preserved
    const latestSnapshot = finalProcessedImage || getEditorCanvasDataUrl();
    if (latestSnapshot && activeSheetPhotoId) {
      setSheetPhotos((prev) =>
        prev.map((item) =>
          item.id === activeSheetPhotoId
            ? {
                ...item,
                dataUrl: latestSnapshot,
                rawSourceUrl: item.rawSourceUrl || originalUploadedImage || imageBase64 || latestSnapshot,
              }
            : item
        )
      );
    }

    const target = sheetPhotos.find((p) => p.id === photoId);
    if (!target) return;
    const sourceToLoad = target.rawSourceUrl || target.dataUrl;
    if (!sourceToLoad) return;

    setActiveSheetPhotoId(photoId);
    setImageBase64(sourceToLoad);
    setOriginalUploadedImage(sourceToLoad);
    extractMetadataForDataUrl(
      sourceToLoad,
      `${target.label.toLowerCase().replace(/\s+/g, "-")}.png`,
      "Loaded from Multi-Photo Print Sheet queue for Studio Crop & Background editing."
    );
    resetEditorStates();
    setCurrentStep("crop");
  };

  const handleRemoveSheetPhoto = (photoId: string) => {
    if (sheetPhotos.length <= 1) return;
    const remaining = sheetPhotos.filter((p) => p.id !== photoId);
    setSheetPhotos(remaining);

    if (photoId === activeSheetPhotoId && remaining.length > 0) {
      const nextActive = remaining[0];
      const sourceToLoad = nextActive.rawSourceUrl || nextActive.dataUrl;
      setActiveSheetPhotoId(nextActive.id);
      if (sourceToLoad) {
        setImageBase64(sourceToLoad);
        setOriginalUploadedImage(sourceToLoad);
        resetEditorStates();
        if (nextActive.dataUrl) {
          setFinalProcessedImage(nextActive.dataUrl);
        }
      }
    }
  };

  // Reset transforms & masks after AI generates an already-framed photo (preserves user's bgColor, filters, and Name/DOP strip)
  const resetCropAndMaskAfterAi = () => {
    setCropScale(100);
    setCropRotate(0);
    setCropX(0);
    setCropY(0);
    setSelectedBgColorSample(null);
    lastMagicClickPos.current = null;
    neuralMatteCacheRef.current = null;
    maskTransformRef.current = null;
    segmentRequestIdRef.current++;
    maskUndoStack.current = [];
    maskRedoStack.current = [];
    setCanUndo(false);
    setCanRedo(false);
    setBrushCursor(null);
    if (maskCanvasRef.current) {
      const mCtx = maskCanvasRef.current.getContext("2d");
      if (mCtx) {
        mCtx.fillStyle = "#ffffff";
        mCtx.fillRect(0, 0, maskCanvasRef.current.width, maskCanvasRef.current.height);
      }
    }
    if (shieldCanvasRef.current) {
      const sCtx = shieldCanvasRef.current.getContext("2d");
      if (sCtx) {
        sCtx.clearRect(0, 0, shieldCanvasRef.current.width, shieldCanvasRef.current.height);
      }
    }
    setShowShieldOverlay(false);
    setPreviewMatte(false);
  };

  // Reset all states back to default upon new upload
  const resetEditorStates = () => {
    resetCropAndMaskAfterAi();
    lastBgActionRef.current = null;
    setLastFullCropRect(null);
    setFullCropRotation90(0);
    setCropViewMode("mouse-crop");
    setIsBgRemoved(false);
    setBgMethod("none");
    setBgTool("magic-wand");
    setBackgroundColor("#ffffff");
    setBgColorDropdownOpen(false);
    setTolerance(35);
    setFeatherAmount(1.2);
    setEdgeTrimPx(0);
    setEdgeDefringe(1.5);
    setStudioShadow(false);
    setAutoEnhance(false);
    setEnhanceMode("hd");
    setEnhanceStrength(75);
    setShowBeforeAfter(false);
    setCompareSplitPct(50);
    setAiError(null);
    setFilters({
      brightness: 100,
      contrast: 100,
      saturation: 100,
      warmth: 0,
      sharpen: false,
      greyscale: false,
    });
    setNameDateStrip({
      enabled: false,
      name: "",
      date: getTodayDDMMYYYY(),
      showDatePrefix: true,
    });
    setActiveOutfit(null);
  };

  const resetAll = () => {
    metadataRequestIdRef.current++;
    setImageBase64(null);
    setOriginalUploadedImage(null);
    setUploadedMetadata(null);
    setSheetPhotos([]);
    setActiveSheetPhotoId(null);
    resetEditorStates();
    setCurrentStep("upload");
    void clearWorkspaceDraft("passport");
  };

  // Auto-save active Passport photo & full Multi-Photo Print Sheet to IndexedDB (debounced 1.5s)
  useEffect(() => {
    if (!imageBase64) return;
    const timer = window.setTimeout(async () => {
      try {
        const blob = await urlOrDataToBlob(imageBase64);
        const serializedSheet: SerializedSheetPhotoDraft[] = [];
        for (const item of sheetPhotos.slice(0, 12)) {
          try {
            const dataBlob = await urlOrDataToBlob(item.dataUrl);
            const rawBlob = item.rawSourceUrl
              ? await urlOrDataToBlob(item.rawSourceUrl)
              : undefined;
            serializedSheet.push({
              id: item.id,
              label: item.label,
              copies: item.copies,
              dataBlob,
              rawBlob,
            });
          } catch {
            // skip unreadable item
          }
        }
        const payload: PassportDraftPayload = {
          imageBlob: blob,
          selectedSizeId: selectedSize.id,
          customSize,
          cropScale,
          cropRotate,
          cropX,
          cropY,
          backgroundColor,
          nameDateStrip,
          filters,
          activeOutfit,
          activeSheetPhotoId,
          sheetPhotos: serializedSheet.length > 0 ? serializedSheet : undefined,
        };
        const photoCount = serializedSheet.length || 1;
        await saveWorkspaceDraft(
          "passport",
          photoCount > 1
            ? `Passport Sheet (${photoCount} photos)`
            : `Passport (${selectedSize.name.split(" ")[0]})`,
          photoCount,
          payload
        );
      } catch {
        // Non-fatal if browser storage quota is exceeded
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [
    imageBase64,
    selectedSize.id,
    selectedSize.name,
    customSize,
    cropScale,
    cropRotate,
    cropX,
    cropY,
    backgroundColor,
    nameDateStrip,
    filters,
    activeOutfit,
    sheetPhotos,
    activeSheetPhotoId,
  ]);

  const extractMetadataForDataUrl = (
    dataUrl: string,
    fileName: string,
    sourceHint?: string
  ) => {
    const reqId = ++metadataRequestIdRef.current;
    extractImageMetadataFromDataUrl(dataUrl, { fileName, sourceHint })
      .then((meta) => {
        if (metadataRequestIdRef.current === reqId) {
          setUploadedMetadata(meta);
        }
      })
      .catch(() => {
        if (metadataRequestIdRef.current === reqId) {
          setUploadedMetadata(null);
        }
      });
  };

  const handleApplyOptimalPrintSize = (target: {
    preset?: PassportSize | null;
    widthMm: number;
    heightMm: number;
  }) => {
    if (target.preset) {
      setSelectedSize(target.preset);
    } else {
      const customOpt = PASSPORT_SIZES.find((p) => p.id === "custom");
      if (customOpt) {
        setSelectedSize(customOpt);
        setCustomSize({
          widthMm: Math.max(10, Math.min(300, Math.round(target.widthMm))),
          heightMm: Math.max(10, Math.min(300, Math.round(target.heightMm))),
        });
      }
    }
  };

  const handleApplyFullImageCrop = (
    croppedDataUrl: string,
    rect: NormalizedCropRect
  ) => {
    setLastFullCropRect(rect);
    setImageBase64(croppedDataUrl);
    resetCropAndMaskAfterAi();
    setIsBgRemoved(false);
    setBgMethod("none");
    setAiError(null);
    setFaceCenterNotice(null);
    extractMetadataForDataUrl(
      croppedDataUrl,
      "cropped-passport.png",
      "Cropped from full original image via interactive Mouse Crop."
    );
    setCropViewMode("passport-frame");
  };

  const revertToOriginalImage = () => {
    if (!originalUploadedImage) return;
    setImageBase64(originalUploadedImage);
    resetCropAndMaskAfterAi();
    setLastFullCropRect(null);
    setFullCropRotation90(0);
    setIsBgRemoved(false);
    setBgMethod("none");
    setAiError(null);
  };

  // Draggable Pan/Offset simulation on Canvas via Wheel or dragging
  const isDragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });

  const getColorDistance = (r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number => {
    const rMean = (r1 + r2) / 2;
    const r = r1 - r2;
    const g = g1 - g2;
    const b = b1 - b2;
    const weightedDist = Math.sqrt((2 + rMean / 256) * r * r + 4 * g * g + (2 + (255 - rMean) / 256) * b * b);
    return weightedDist * 0.6;
  };

  // Automatically strip thin scanned/printed outer frame lines (top, left, right) and disconnected floating specks
  const cleanMaskBorderAndFloatingLines = (
    maskPixels: Uint8ClampedArray,
    renderWidth: number,
    renderHeight: number,
    edgeBandPx = 26
  ) => {
    const totalPixels = renderWidth * renderHeight;

    // Pass 1: Strip outer border strips along Top, Left, and Right edges that sit outside transparent background
    const maxBand = Math.min(edgeBandPx, Math.floor(Math.min(renderWidth, renderHeight) * 0.14));
    const maxProbe = maxBand + 12;
    const toErase = new Uint8Array(totalPixels);

    // Top edge band
    for (let y = 0; y < maxBand; y++) {
      for (let x = 0; x < renderWidth; x++) {
        const idx = y * renderWidth + x;
        if (maskPixels[idx * 4 + 3] <= 20) continue;
        let consecTransparent = 0;
        const limitY = Math.min(renderHeight - 1, y + maxProbe);
        for (let py = y + 1; py <= limitY; py++) {
          if (maskPixels[(py * renderWidth + x) * 4 + 3] < 40) {
            consecTransparent++;
            if (consecTransparent >= 3) {
              toErase[idx] = 1;
              break;
            }
          } else {
            consecTransparent = 0;
          }
        }
      }
    }

    // Left edge band
    for (let y = 0; y < renderHeight; y++) {
      for (let x = 0; x < maxBand; x++) {
        const idx = y * renderWidth + x;
        if (toErase[idx] || maskPixels[idx * 4 + 3] <= 20) continue;
        let consecTransparent = 0;
        const limitX = Math.min(renderWidth - 1, x + maxProbe);
        for (let px = x + 1; px <= limitX; px++) {
          if (maskPixels[(y * renderWidth + px) * 4 + 3] < 40) {
            consecTransparent++;
            if (consecTransparent >= 3) {
              toErase[idx] = 1;
              break;
            }
          } else {
            consecTransparent = 0;
          }
        }
      }
    }

    // Right edge band
    const rightStart = Math.max(0, renderWidth - maxBand);
    for (let y = 0; y < renderHeight; y++) {
      for (let x = rightStart; x < renderWidth; x++) {
        const idx = y * renderWidth + x;
        if (toErase[idx] || maskPixels[idx * 4 + 3] <= 20) continue;
        let consecTransparent = 0;
        const limitX = Math.max(0, x - maxProbe);
        for (let px = x - 1; px >= limitX; px--) {
          if (maskPixels[(y * renderWidth + px) * 4 + 3] < 40) {
            consecTransparent++;
            if (consecTransparent >= 3) {
              toErase[idx] = 1;
              break;
            }
          } else {
            consecTransparent = 0;
          }
        }
      }
    }

    for (let i = 0; i < totalPixels; i++) {
      if (toErase[i]) {
        const p = i * 4;
        maskPixels[p] = 0;
        maskPixels[p + 1] = 0;
        maskPixels[p + 2] = 0;
        maskPixels[p + 3] = 0;
      }
    }

    // Pass 2: Connected-component cleanup — keep main subject connected to central face/torso core, drop floating strips & specks
    const keep = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);
    let qHead = 0;
    let qTail = 0;

    const coreX0 = Math.floor(renderWidth * 0.3);
    const coreX1 = Math.floor(renderWidth * 0.7);
    const coreY0 = Math.floor(renderHeight * 0.3);
    const coreY1 = Math.floor(renderHeight * 0.9);

    for (let y = coreY0; y < coreY1; y++) {
      const rowOffset = y * renderWidth;
      for (let x = coreX0; x < coreX1; x++) {
        const idx = rowOffset + x;
        if (!keep[idx] && maskPixels[idx * 4 + 3] > 40) {
          keep[idx] = 1;
          queue[qTail++] = idx;
        }
      }
    }

    while (qHead < qTail) {
      const curr = queue[qHead++];
      const cx = curr % renderWidth;
      const cy = (curr - cx) / renderWidth;

      if (cx + 1 < renderWidth) {
        const n = curr + 1;
        if (!keep[n] && maskPixels[n * 4 + 3] > 20) {
          keep[n] = 1;
          queue[qTail++] = n;
        }
      }
      if (cx - 1 >= 0) {
        const n = curr - 1;
        if (!keep[n] && maskPixels[n * 4 + 3] > 20) {
          keep[n] = 1;
          queue[qTail++] = n;
        }
      }
      if (cy + 1 < renderHeight) {
        const n = curr + renderWidth;
        if (!keep[n] && maskPixels[n * 4 + 3] > 20) {
          keep[n] = 1;
          queue[qTail++] = n;
        }
      }
      if (cy - 1 >= 0) {
        const n = curr - renderWidth;
        if (!keep[n] && maskPixels[n * 4 + 3] > 20) {
          keep[n] = 1;
          queue[qTail++] = n;
        }
      }
    }

    // Only purge disconnected pixels when main subject component is substantial (>8% of canvas)
    if (qTail > totalPixels * 0.08) {
      for (let i = 0; i < totalPixels; i++) {
        if (!keep[i] && maskPixels[i * 4 + 3] > 0) {
          const p = i * 4;
          maskPixels[p] = 0;
          maskPixels[p + 1] = 0;
          maskPixels[p + 2] = 0;
          maskPixels[p + 3] = 0;
        }
      }
    }
  };

  const runCleanScanBorders = () => {
    const canvas = editorCanvasRef.current;
    if (!canvas) return;
    syncMaskToCurrentTransform(canvas.width, canvas.height);
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas) return;
    const mCtx = maskCanvas.getContext("2d");
    if (!mCtx) return;

    saveMaskState();
    const maskImgData = mCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height);
    cleanMaskBorderAndFloatingLines(maskImgData.data, maskCanvas.width, maskCanvas.height, 34);
    mCtx.putImageData(maskImgData, 0, 0);
    setIsBgRemoved(true);
    setBgMethod("canvas");
    renderEditorCanvas();
  };

  // Connected BFS Flood Fill for magic background removal
  const runFloodFill = (
    tempCtx: CanvasRenderingContext2D,
    startX: number,
    startY: number,
    targetR: number,
    targetG: number,
    targetB: number,
    tolerance: number,
    renderWidth: number,
    renderHeight: number
  ) => {
    initMaskCanvas(renderWidth, renderHeight);
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas) return;
    const mCtx = maskCanvas.getContext("2d");
    if (!mCtx) return;

    const imgData = tempCtx.getImageData(0, 0, renderWidth, renderHeight);
    const pixels = imgData.data;

    // Get shield/protection pixels
    let shieldPixels: Uint8ClampedArray | null = null;
    if (shieldCanvasRef.current) {
      const sCtx = shieldCanvasRef.current.getContext("2d");
      if (sCtx) {
        shieldPixels = sCtx.getImageData(0, 0, renderWidth, renderHeight).data;
      }
    }

    const queueX: number[] = [startX];
    const queueY: number[] = [startY];
    let head = 0;

    const visited = new Uint8Array(renderWidth * renderHeight);
    visited[startY * renderWidth + startX] = 1;

    const maskImgData = mCtx.getImageData(0, 0, renderWidth, renderHeight);
    const maskPixels = maskImgData.data;

    while (head < queueX.length) {
      const cx = queueX[head];
      const cy = queueY[head];
      head++;

      const index = cy * renderWidth + cx;
      const idx = index * 4;

      // Skip erasing if this pixel is protected
      const isProtected = shieldPixels && shieldPixels[idx + 3] > 10;
      if (isProtected) {
        continue;
      }

      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const dist = getColorDistance(r, g, b, targetR, targetG, targetB);

      // Soft thresholding / alpha blending for smoother edge transition:
      // If color distance is within 80% of tolerance, erase fully (alpha = 0).
      // If it is in the upper 20% band of tolerance, scale alpha gracefully to create feathering.
      let maskAlpha = 0;
      if (dist > tolerance * 0.8) {
        const ratio = (dist - tolerance * 0.8) / (tolerance * 0.2 || 1);
        maskAlpha = Math.floor(ratio * 255);
      }

      // Set mask pixel to transparent (alpha = 0) or semi-transparent
      maskPixels[idx] = 0;
      maskPixels[idx + 1] = 0;
      maskPixels[idx + 2] = 0;
      maskPixels[idx + 3] = Math.min(maskPixels[idx + 3], maskAlpha);

      // Check 4-neighbors
      const neighbors = [
        [cx + 1, cy],
        [cx - 1, cy],
        [cx, cy + 1],
        [cx, cy - 1]
      ];

      for (const [nx, ny] of neighbors) {
        if (nx >= 0 && nx < renderWidth && ny >= 0 && ny < renderHeight) {
          const nIndex = ny * renderWidth + nx;
          if (!visited[nIndex]) {
            visited[nIndex] = 1;

            const pIdx = nIndex * 4;
            const r2 = pixels[pIdx];
            const g2 = pixels[pIdx + 1];
            const b2 = pixels[pIdx + 2];

            // 1. Calculate color distance to clicked background color
            const neighborDist = getColorDistance(r2, g2, b2, targetR, targetG, targetB);

            // 2. Sophisticated Edge Detection: calculate local color gradient between current pixel (cx, cy) and neighbor (nx, ny)
            const localGrad = getColorDistance(r, g, b, r2, g2, b2);

            // If there is a sharp local color transition/edge, do not cross it to prevent bleeding into the subject!
            const edgeThreshold = Math.max(16, tolerance * 0.45);
            if (localGrad > edgeThreshold) {
              continue;
            }

            if (neighborDist <= tolerance) {
              queueX.push(nx);
              queueY.push(ny);
            }
          }
        }
      }
    }

    cleanMaskBorderAndFloatingLines(maskPixels, renderWidth, renderHeight, 26);
    applySmartBoundaryMatting(
      pixels,
      maskPixels,
      shieldPixels,
      [{ r: targetR, g: targetG, b: targetB }],
      renderWidth,
      renderHeight,
      tolerance
    );
    mCtx.putImageData(maskImgData, 0, 0);
  };

  // Global color matcher for background removal
  const runGlobalColorMatch = (
    tempCtx: CanvasRenderingContext2D,
    targetR: number,
    targetG: number,
    targetB: number,
    tolerance: number,
    renderWidth: number,
    renderHeight: number
  ) => {
    initMaskCanvas(renderWidth, renderHeight);
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas) return;
    const mCtx = maskCanvas.getContext("2d");
    if (!mCtx) return;

    const imgData = tempCtx.getImageData(0, 0, renderWidth, renderHeight);
    const pixels = imgData.data;

    // Get shield/protection pixels
    let shieldPixels: Uint8ClampedArray | null = null;
    if (shieldCanvasRef.current) {
      const sCtx = shieldCanvasRef.current.getContext("2d");
      if (sCtx) {
        shieldPixels = sCtx.getImageData(0, 0, renderWidth, renderHeight).data;
      }
    }

    const maskImgData = mCtx.getImageData(0, 0, renderWidth, renderHeight);
    const maskPixels = maskImgData.data;

    for (let i = 0; i < pixels.length; i += 4) {
      // Skip erasing if this pixel is protected
      const isProtected = shieldPixels && shieldPixels[i + 3] > 10;
      if (isProtected) {
        continue;
      }

      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];

      const dist = getColorDistance(r, g, b, targetR, targetG, targetB);

      if (dist <= tolerance) {
        // Soft thresholding / alpha blending for smoother edge transition:
        // If color distance is within 80% of tolerance, erase fully (alpha = 0).
        // If it is in the upper 20% band of tolerance, scale alpha gracefully to create feathering.
        let maskAlpha = 0;
        if (dist > tolerance * 0.8) {
          const ratio = (dist - tolerance * 0.8) / (tolerance * 0.2 || 1);
          maskAlpha = Math.floor(ratio * 255);
        }

        maskPixels[i] = 0;
        maskPixels[i + 1] = 0;
        maskPixels[i + 2] = 0;
        maskPixels[i + 3] = Math.min(maskPixels[i + 3], maskAlpha);
      }
    }

    mCtx.putImageData(maskImgData, 0, 0);
  };

  const initShieldCanvas = (width: number, height: number) => {
    if (!shieldCanvasRef.current) {
      shieldCanvasRef.current = document.createElement("canvas");
    }
    const shieldCanvas = shieldCanvasRef.current;
    if (shieldCanvas.width !== width || shieldCanvas.height !== height) {
      shieldCanvas.width = width;
      shieldCanvas.height = height;
      const sCtx = shieldCanvas.getContext("2d");
      if (sCtx) {
        sCtx.clearRect(0, 0, width, height);
      }
    }
  };

  const runAutoProtectSubject = () => {
    const canvas = editorCanvasRef.current;
    if (!canvas) return;

    initShieldCanvas(canvas.width, canvas.height);
    const shieldCanvas = shieldCanvasRef.current;
    if (!shieldCanvas) return;
    const sCtx = shieldCanvas.getContext("2d");
    if (!sCtx) return;

    const w = canvas.width;
    const h = canvas.height;

    // Clear existing shield
    sCtx.clearRect(0, 0, w, h);

    // Draw solid body & shoulders silhouette
    sCtx.save();
    sCtx.fillStyle = "rgba(16, 185, 129, 1)";
    sCtx.strokeStyle = "rgba(16, 185, 129, 1)";
    sCtx.lineJoin = "round";
    sCtx.lineCap = "round";

    // 1. Oval head shape
    sCtx.beginPath();
    const headX = w / 2;
    const headY = h * 0.38;
    const headRadiusX = w * 0.25;
    const headRadiusY = h * 0.28;
    sCtx.ellipse(headX, headY, headRadiusX, headRadiusY, 0, 0, 2 * Math.PI);
    sCtx.fill();

    // 2. Neck and upper torso shape
    sCtx.beginPath();
    const neckTopY = h * 0.52;
    const neckBottomY = h * 0.65;
    const neckWidth = w * 0.16;

    sCtx.moveTo(w / 2 - neckWidth / 2, neckTopY);
    sCtx.lineTo(w / 2 + neckWidth / 2, neckTopY);
    sCtx.lineTo(w / 2 + neckWidth / 2, neckBottomY);
    sCtx.lineTo(w * 0.9, h);
    sCtx.lineTo(w * 0.1, h);
    sCtx.lineTo(w / 2 - neckWidth / 2, neckBottomY);
    sCtx.closePath();
    sCtx.fill();

    // 3. Curved smooth shoulders expansion
    sCtx.beginPath();
    sCtx.moveTo(w / 2, h * 0.55);
    sCtx.quadraticCurveTo(w * 0.2, h * 0.7, 0, h);
    sCtx.lineTo(w, h);
    sCtx.quadraticCurveTo(w * 0.8, h * 0.7, w / 2, h * 0.55);
    sCtx.closePath();
    sCtx.fill();

    sCtx.restore();
    renderEditorCanvas();
  };

  // Legacy color-based border flood-fill fallback (used only if local neural WASM/WebGL fails)
  const runFallbackFloodFillSegment = (
    pixels: Uint8ClampedArray,
    maskPixels: Uint8ClampedArray,
    shieldPixels: Uint8ClampedArray | null,
    renderWidth: number,
    renderHeight: number
  ) => {
    const subjectColors: { r: number; g: number; b: number }[] = [];
    const sampleSpacing = 12;
    const faceLeft = Math.floor(renderWidth * 0.35);
    const faceRight = Math.floor(renderWidth * 0.65);
    const faceTop = Math.floor(renderHeight * 0.28);
    const faceBottom = Math.floor(renderHeight * 0.55);

    for (let sy = faceTop; sy < faceBottom; sy += sampleSpacing) {
      for (let sx = faceLeft; sx < faceRight; sx += sampleSpacing) {
        const idx = (sy * renderWidth + sx) * 4;
        if (idx < pixels.length) {
          subjectColors.push({
            r: pixels[idx],
            g: pixels[idx + 1],
            b: pixels[idx + 2],
          });
        }
      }
    }

    const initialSeeds = [
      { x: 5, y: 5 },
      { x: renderWidth - 6, y: 5 },
      { x: Math.floor(renderWidth / 2), y: 5 },
      { x: 5, y: Math.floor(renderHeight * 0.15) },
      { x: renderWidth - 6, y: Math.floor(renderHeight * 0.15) },
      { x: 5, y: Math.floor(renderHeight * 0.3) },
      { x: renderWidth - 6, y: Math.floor(renderHeight * 0.3) },
      { x: 24, y: 24 },
      { x: renderWidth - 25, y: 24 },
      { x: Math.floor(renderWidth / 2), y: 24 },
      { x: 24, y: Math.floor(renderHeight * 0.22) },
      { x: renderWidth - 25, y: Math.floor(renderHeight * 0.22) },
    ];

    const seeds: { x: number; y: number }[] = [];
    const seedColors: { r: number; g: number; b: number }[] = [];

    for (const seed of initialSeeds) {
      if (seed.x >= 0 && seed.x < renderWidth && seed.y >= 0 && seed.y < renderHeight) {
        const idx = (seed.y * renderWidth + seed.x) * 4;
        if (idx >= pixels.length) continue;
        const sr = pixels[idx];
        const sg = pixels[idx + 1];
        const sb = pixels[idx + 2];

        let minDistanceToSubject = Infinity;
        for (const sc of subjectColors) {
          const dist = getColorDistance(sr, sg, sb, sc.r, sc.g, sc.b);
          if (dist < minDistanceToSubject) {
            minDistanceToSubject = dist;
          }
        }
        if (minDistanceToSubject < 36) continue;
        seeds.push(seed);
      }
    }

    if (seeds.length === 0) {
      seeds.push({ x: 5, y: 5 });
      seeds.push({ x: renderWidth - 6, y: 5 });
    }

    const visited = new Uint8Array(renderWidth * renderHeight);
    const queueX: number[] = [];
    const queueY: number[] = [];

    for (const seed of seeds) {
      const index = seed.y * renderWidth + seed.x;
      if (!visited[index]) {
        visited[index] = 1;
        queueX.push(seed.x);
        queueY.push(seed.y);
        const idx = index * 4;
        seedColors.push({
          r: pixels[idx],
          g: pixels[idx + 1],
          b: pixels[idx + 2],
        });
      }
    }

    if (seedColors.length === 0) return;

    if (!selectedBgColorSample) {
      setSelectedBgColorSample(seedColors[0]);
    }

    const baseTolerance = Math.max(15, tolerance);

    let head = 0;
    while (head < queueX.length) {
      const cx = queueX[head];
      const cy = queueY[head];
      head++;

      const index = cy * renderWidth + cx;
      const idx = index * 4;

      if (shieldPixels && shieldPixels[idx + 3] > 10) continue;

      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];

      const dx = (cx - renderWidth / 2) / (renderWidth * 0.35);
      const dy = (cy - renderHeight * 0.45) / (renderHeight * 0.35);
      const distFromCenter = Math.sqrt(dx * dx + dy * dy);

      let isSubjectColor = false;
      if (distFromCenter < 1.1) {
        for (const sc of subjectColors) {
          if (getColorDistance(r, g, b, sc.r, sc.g, sc.b) < 22) {
            isSubjectColor = true;
            break;
          }
        }
      }
      if (isSubjectColor) continue;

      let minDist = Infinity;
      for (const color of seedColors) {
        const d = getColorDistance(r, g, b, color.r, color.g, color.b);
        if (d < minDist) minDist = d;
      }

      let currentTolerance = baseTolerance;
      if (distFromCenter < 1.0) {
        currentTolerance = baseTolerance * (0.3 + 0.7 * distFromCenter);
      }

      if (minDist <= currentTolerance) {
        let maskAlpha = 0;
        if (minDist > currentTolerance * 0.8) {
          const ratio = (minDist - currentTolerance * 0.8) / (currentTolerance * 0.2 || 1);
          maskAlpha = Math.floor(ratio * 255);
        }

        maskPixels[idx] = 0;
        maskPixels[idx + 1] = 0;
        maskPixels[idx + 2] = 0;
        maskPixels[idx + 3] = Math.min(maskPixels[idx + 3], maskAlpha);

        const neighbors = [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
        ];

        for (const [nx, ny] of neighbors) {
          if (nx >= 0 && nx < renderWidth && ny >= 0 && ny < renderHeight) {
            const nIndex = ny * renderWidth + nx;
            if (!visited[nIndex]) {
              visited[nIndex] = 1;
              const pIdx = nIndex * 4;
              const r2 = pixels[pIdx];
              const g2 = pixels[pIdx + 1];
              const b2 = pixels[pIdx + 2];

              const localGrad = getColorDistance(r, g, b, r2, g2, b2);
              const edgeThreshold =
                distFromCenter < 1.0
                  ? Math.max(10, currentTolerance * 0.35)
                  : Math.max(16, currentTolerance * 0.45);

              if (localGrad > edgeThreshold) continue;

              let nMinDist = Infinity;
              for (const color of seedColors) {
                const d = getColorDistance(r2, g2, b2, color.r, color.g, color.b);
                if (d < nMinDist) nMinDist = d;
              }
              if (nMinDist <= currentTolerance) {
                queueX.push(nx);
                queueY.push(ny);
              }
            }
          }
        }
      }
    }

    cleanMaskBorderAndFloatingLines(maskPixels, renderWidth, renderHeight, 26);
    applySmartBoundaryMatting(
      pixels,
      maskPixels,
      shieldPixels,
      seedColors,
      renderWidth,
      renderHeight,
      baseTolerance
    );
  };

  // Offline Neural Multiclass Portrait Background Segmentation (handles complex multi-color outdoor/indoor backgrounds)
  const runAutoSegmentSubject = async (forceRecompute = false) => {
    const canvas = editorCanvasRef.current;
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return;
    const img = originalImgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return;

    const renderWidth = canvas.width;
    const renderHeight = canvas.height;

    const matteKey = `${imageBase64?.length ?? 0}:${imageBase64?.slice(-32) ?? ""}:${renderWidth}x${renderHeight}:${cropScale}:${cropRotate}:${cropX}:${cropY}`;

    // Prepare temp canvas with exact current cropped/straightened photo
    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = renderWidth;
    tempCanvas.height = renderHeight;
    const tempCtx = tempCanvas.getContext("2d");
    if (!tempCtx) return;

    tempCtx.imageSmoothingEnabled = true;
    tempCtx.imageSmoothingQuality = "high";
    tempCtx.save();
    tempCtx.translate(renderWidth / 2, renderHeight / 2);
    tempCtx.rotate((cropRotate * Math.PI) / 180);
    const scaleFactor = cropScale / 100;
    tempCtx.scale(scaleFactor, scaleFactor);
    tempCtx.translate(cropX, cropY);

    const baseWidth = renderWidth;
    const baseHeight = (img.height / img.width) * baseWidth;
    tempCtx.drawImage(img, -baseWidth / 2, -baseHeight / 2, baseWidth, baseHeight);
    tempCtx.restore();

    // Ensure mask canvas is allocated
    initMaskCanvas(renderWidth, renderHeight);
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas) return;
    const mCtx = maskCanvas.getContext("2d");
    if (!mCtx) return;

    const imgData = tempCtx.getImageData(0, 0, renderWidth, renderHeight);
    const pixels = imgData.data;

    let shieldPixels: Uint8ClampedArray | null = null;
    if (shieldCanvasRef.current && shieldCanvasRef.current.width === renderWidth && shieldCanvasRef.current.height === renderHeight) {
      const sCtx = shieldCanvasRef.current.getContext("2d");
      if (sCtx) {
        shieldPixels = sCtx.getImageData(0, 0, renderWidth, renderHeight).data;
      }
    }

    const requestId = ++segmentRequestIdRef.current;

    const applyMatteToCanvas = (fgProb: Float32Array) => {
      const latestMask = maskCanvasRef.current;
      if (!latestMask || latestMask.width !== renderWidth || latestMask.height !== renderHeight) return;
      const latestCtx = latestMask.getContext("2d");
      if (!latestCtx) return;

      const outMaskData = latestCtx.createImageData(renderWidth, renderHeight);
      writeNeuralMatteToMaskPixels(
        fgProb,
        outMaskData.data,
        shieldPixels,
        renderWidth,
        renderHeight,
        tolerance
      );
      cleanMaskBorderAndFloatingLines(outMaskData.data, renderWidth, renderHeight, 14);
      latestCtx.putImageData(outMaskData, 0, 0);
      maskTransformRef.current = {
        scale: cropScale,
        rotate: cropRotate,
        x: cropX,
        y: cropY,
        width: renderWidth,
        height: renderHeight,
      };

      lastBgActionRef.current = "auto";
      lastMagicClickPos.current = null;
      setIsBgRemoved(true);
      setBgMethod("canvas");
      renderEditorCanvas();
    };

    // Fast path (<5ms): reuse cached neural matte when only Tolerance slider moved
    const cached = neuralMatteCacheRef.current;
    if (!forceRecompute && cached && cached.key === matteKey && cached.width === renderWidth && cached.height === renderHeight) {
      applyMatteToCanvas(cached.fgProb);
      return;
    }

    setIsAutoSegmenting(true);
    try {
      const neuralResult = await segmentPortraitNeural(tempCanvas, pixels);
      if (segmentRequestIdRef.current !== requestId) return;

      neuralMatteCacheRef.current = {
        key: matteKey,
        fgProb: neuralResult.fgProb,
        width: renderWidth,
        height: renderHeight,
      };
      applyMatteToCanvas(neuralResult.fgProb);
    } catch (neuralErr) {
      if (segmentRequestIdRef.current !== requestId) return;
      console.warn("Local neural portrait segmentation failed, falling back to border flood-fill:", neuralErr);

      mCtx.fillStyle = "#ffffff";
      mCtx.fillRect(0, 0, renderWidth, renderHeight);
      const maskImgData = mCtx.getImageData(0, 0, renderWidth, renderHeight);
      runFallbackFloodFillSegment(pixels, maskImgData.data, shieldPixels, renderWidth, renderHeight);
      mCtx.putImageData(maskImgData, 0, 0);
      maskTransformRef.current = {
        scale: cropScale,
        rotate: cropRotate,
        x: cropX,
        y: cropY,
        width: renderWidth,
        height: renderHeight,
      };

      lastBgActionRef.current = "auto";
      lastMagicClickPos.current = null;
      setIsBgRemoved(true);
      setBgMethod("canvas");
      renderEditorCanvas();
    } finally {
      if (segmentRequestIdRef.current === requestId) {
        setIsAutoSegmenting(false);
      }
    }
  };

  // Automatically trigger Neural Auto-Segment Subject upon entering background step
  // (or re-align the cutout if the user returned to Step 1 and changed zoom/pan/rotation)
  useEffect(() => {
    if (currentStep !== "bg-clothes" || !imageBase64) return;
    if (!isBgRemoved) {
      const timer = setTimeout(() => {
        runAutoSegmentSubject();
      }, 220);
      return () => clearTimeout(timer);
    }
    if (bgMethod === "canvas") {
      const canvas = editorCanvasRef.current;
      if (!canvas) return;
      if (lastBgActionRef.current === "auto") {
        const expectedKey = `${imageBase64.length}:${imageBase64.slice(-32)}:${canvas.width}x${canvas.height}:${cropScale}:${cropRotate}:${cropX}:${cropY}`;
        if (neuralMatteCacheRef.current?.key !== expectedKey) {
          const timer = setTimeout(() => {
            runAutoSegmentSubject();
          }, 120);
          return () => clearTimeout(timer);
        }
      } else if (maskCanvasRef.current && !isMaskTransformAligned(canvas.width, canvas.height)) {
        syncMaskToCurrentTransform(canvas.width, canvas.height);
        renderEditorCanvas();
      }
    }
  }, [currentStep, imageBase64]);

  const handleBrushStroke = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = editorCanvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const x = Math.round((e.clientX - rect.left) * scaleX);
    const y = Math.round((e.clientY - rect.top) * scaleY);

    if (bgTool === "brush-protect" || bgTool === "brush-unprotect") {
      initShieldCanvas(canvas.width, canvas.height);
      const shieldCanvas = shieldCanvasRef.current;
      if (!shieldCanvas) return;
      const sCtx = shieldCanvas.getContext("2d");
      if (!sCtx) return;

      sCtx.save();
      sCtx.lineJoin = "round";
      sCtx.lineCap = "round";
      sCtx.lineWidth = brushSize;

      if (bgTool === "brush-protect") {
        sCtx.globalCompositeOperation = "source-over";
        sCtx.strokeStyle = "rgba(16, 185, 129, 1)";
        sCtx.fillStyle = "rgba(16, 185, 129, 1)";
      } else if (bgTool === "brush-unprotect") {
        sCtx.globalCompositeOperation = "destination-out";
        sCtx.strokeStyle = "rgba(0,0,0,1)";
      }

      sCtx.beginPath();
      if (lastBrushPos.current) {
        sCtx.moveTo(lastBrushPos.current.x, lastBrushPos.current.y);
      } else {
        sCtx.moveTo(x, y);
      }
      sCtx.lineTo(x, y);
      sCtx.stroke();
      sCtx.restore();
    } else {
      initMaskCanvas(canvas.width, canvas.height);
      const maskCanvas = maskCanvasRef.current;
      if (!maskCanvas) return;

      const mCtx = maskCanvas.getContext("2d");
      if (!mCtx) return;

      mCtx.save();
      mCtx.lineJoin = "round";
      mCtx.lineCap = "round";
      mCtx.lineWidth = brushSize;

      if (bgTool === "brush-erase") {
        mCtx.globalCompositeOperation = "destination-out";
        mCtx.strokeStyle = "rgba(0,0,0,1)";
      } else if (bgTool === "brush-restore") {
        mCtx.globalCompositeOperation = "source-over";
        mCtx.strokeStyle = "#ffffff";
      }

      mCtx.beginPath();
      if (lastBrushPos.current) {
        mCtx.moveTo(lastBrushPos.current.x, lastBrushPos.current.y);
      } else {
        mCtx.moveTo(x, y);
      }
      mCtx.lineTo(x, y);
      mCtx.stroke();
      mCtx.restore();
      lastBgActionRef.current = "brush";
    }

    lastBrushPos.current = { x, y };
    renderEditorCanvas();
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (showBeforeAfter) return;
    if (currentStep === "crop") {
      isDragging.current = true;
      const scaleFactor = cropScale / 100;
      dragStart.current = { x: e.clientX - cropX * scaleFactor, y: e.clientY - cropY * scaleFactor };
    } else if (currentStep === "bg-clothes" && bgMethod === "canvas") {
      const canvas = editorCanvasRef.current;
      if (canvas) {
        syncMaskToCurrentTransform(canvas.width, canvas.height);
      }
      if (bgTool === "magic-wand" || bgTool === "global-eraser") {
        saveMaskState();
        sampleBackgroundColorAtCoordinates(e);
      } else if (
        bgTool === "brush-erase" ||
        bgTool === "brush-restore" ||
        bgTool === "brush-protect" ||
        bgTool === "brush-unprotect"
      ) {
        saveMaskState();
        isBrushing.current = true;
        lastBrushPos.current = null;
        handleBrushStroke(e);
      }
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (showBeforeAfter) return;
    if (isDragging.current && currentStep === "crop") {
      const scaleFactor = cropScale / 100;
      const nextX = Math.max(-500, Math.min(500, Math.round((e.clientX - dragStart.current.x) / scaleFactor)));
      const nextY = Math.max(-500, Math.min(500, Math.round((e.clientY - dragStart.current.y) / scaleFactor)));
      setCropX(nextX);
      setCropY(nextY);
    } else if (currentStep === "bg-clothes" && bgMethod === "canvas") {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      setBrushCursor({ x, y });

      if (isBrushing.current) {
        if (
          bgTool === "brush-erase" ||
          bgTool === "brush-restore" ||
          bgTool === "brush-protect" ||
          bgTool === "brush-unprotect"
        ) {
          handleBrushStroke(e);
        }
      }
    }
  };

  const handleCanvasMouseUp = () => {
    isDragging.current = false;
    isBrushing.current = false;
    lastBrushPos.current = null;
    setBrushCursor(null);
  };

  const pinchStateRef = useRef<{ startDist: number; startScale: number } | null>(null);

  const handleCanvasTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (showBeforeAfter) return;
    // Two-finger pinch-to-zoom on mobile/tablet during Crop step
    if (e.touches.length === 2 && currentStep === "crop") {
      isDragging.current = false;
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStateRef.current = {
        startDist: Math.max(10, Math.hypot(dx, dy)),
        startScale: cropScale,
      };
      return;
    }
    if (e.touches.length !== 1) return;
    pinchStateRef.current = null;
    const touch = e.touches[0];
    if (currentStep === "crop") {
      isDragging.current = true;
      const scaleFactor = cropScale / 100;
      dragStart.current = { x: touch.clientX - cropX * scaleFactor, y: touch.clientY - cropY * scaleFactor };
    } else if (currentStep === "bg-clothes" && bgMethod === "canvas") {
      const canvas = editorCanvasRef.current;
      if (canvas) {
        syncMaskToCurrentTransform(canvas.width, canvas.height);
      }
      if (bgTool === "magic-wand" || bgTool === "global-eraser") {
        saveMaskState();
        sampleBackgroundColorAtCoordinates({
          clientX: touch.clientX,
          clientY: touch.clientY,
        } as React.MouseEvent<HTMLCanvasElement>);
      } else if (
        bgTool === "brush-erase" ||
        bgTool === "brush-restore" ||
        bgTool === "brush-protect" ||
        bgTool === "brush-unprotect"
      ) {
        saveMaskState();
        isBrushing.current = true;
        lastBrushPos.current = null;
        handleBrushStroke({ clientX: touch.clientX, clientY: touch.clientY } as React.MouseEvent<HTMLCanvasElement>);
      }
    }
  };

  const handleCanvasTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (showBeforeAfter) return;
    if (e.touches.length === 2 && pinchStateRef.current && currentStep === "crop") {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const curDist = Math.max(10, Math.hypot(dx, dy));
      const ratio = curDist / pinchStateRef.current.startDist;
      const nextScale = Math.max(50, Math.min(300, Math.round(pinchStateRef.current.startScale * ratio)));
      setCropScale(nextScale);
      return;
    }
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (isDragging.current && currentStep === "crop") {
      const scaleFactor = cropScale / 100;
      const nextX = Math.max(-500, Math.min(500, Math.round((touch.clientX - dragStart.current.x) / scaleFactor)));
      const nextY = Math.max(-500, Math.min(500, Math.round((touch.clientY - dragStart.current.y) / scaleFactor)));
      setCropX(nextX);
      setCropY(nextY);
    } else if (isBrushing.current && currentStep === "bg-clothes" && bgMethod === "canvas") {
      handleBrushStroke({ clientX: touch.clientX, clientY: touch.clientY } as React.MouseEvent<HTMLCanvasElement>);
    }
  };

  const handleCanvasTouchEnd = () => {
    pinchStateRef.current = null;
    handleCanvasMouseUp();
  };

  // Canvas sampling for manual color-removal key
  const sampleBackgroundColorAtCoordinates = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = editorCanvasRef.current;
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const clickX = Math.max(0, Math.min(canvas.width - 1, Math.round((e.clientX - rect.left) * scaleX)));
    const clickY = Math.max(0, Math.min(canvas.height - 1, Math.round((e.clientY - rect.top) * scaleY)));

    const img = originalImgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return;

    const renderWidth = canvas.width;
    const renderHeight = canvas.height;

    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = renderWidth;
    tempCanvas.height = renderHeight;
    const tempCtx = tempCanvas.getContext("2d");
    if (!tempCtx) return;

    tempCtx.save();
    tempCtx.translate(renderWidth / 2, renderHeight / 2);
    tempCtx.rotate((cropRotate * Math.PI) / 180);
    const scaleFactor = cropScale / 100;
    tempCtx.scale(scaleFactor, scaleFactor);
    tempCtx.translate(cropX, cropY);

    const baseWidth = renderWidth;
    const baseHeight = (img.height / img.width) * baseWidth;
    tempCtx.drawImage(img, -baseWidth / 2, -baseHeight / 2, baseWidth, baseHeight);
    tempCtx.restore();

    try {
      const pixel = tempCtx.getImageData(clickX, clickY, 1, 1).data;
      const colorSample = { r: pixel[0], g: pixel[1], b: pixel[2] };
      setSelectedBgColorSample(colorSample);
      setIsBgRemoved(true);
      setBgMethod("canvas");
      lastMagicClickPos.current = { x: clickX, y: clickY };

      syncMaskToCurrentTransform(renderWidth, renderHeight);
      if (bgTool === "magic-wand") {
        lastBgActionRef.current = "magic-wand";
        runFloodFill(
          tempCtx,
          clickX,
          clickY,
          colorSample.r,
          colorSample.g,
          colorSample.b,
          tolerance,
          renderWidth,
          renderHeight
        );
      } else if (bgTool === "global-eraser") {
        lastBgActionRef.current = "global-eraser";
        runGlobalColorMatch(
          tempCtx,
          colorSample.r,
          colorSample.g,
          colorSample.b,
          tolerance,
          renderWidth,
          renderHeight
        );
      }
      maskTransformRef.current = {
        scale: cropScale,
        rotate: cropRotate,
        x: cropX,
        y: cropY,
        width: renderWidth,
        height: renderHeight,
      };

      renderEditorCanvas();
    } catch (err) {
      console.error("Failed to read pixel color", err);
    }
  };

  const reRunEraseWithNewTolerance = () => {
    const canvas = editorCanvasRef.current;
    if (!canvas || canvas.width <= 0 || canvas.height <= 0 || !lastMagicClickPos.current || !selectedBgColorSample) return;

    const renderWidth = canvas.width;
    const renderHeight = canvas.height;

    const img = originalImgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return;

    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = renderWidth;
    tempCanvas.height = renderHeight;
    const tempCtx = tempCanvas.getContext("2d");
    if (!tempCtx) return;

    tempCtx.save();
    tempCtx.translate(renderWidth / 2, renderHeight / 2);
    tempCtx.rotate((cropRotate * Math.PI) / 180);
    const scaleFactor = cropScale / 100;
    tempCtx.scale(scaleFactor, scaleFactor);
    tempCtx.translate(cropX, cropY);

    const baseWidth = renderWidth;
    const baseHeight = (img.height / img.width) * baseWidth;
    tempCtx.drawImage(img, -baseWidth / 2, -baseHeight / 2, baseWidth, baseHeight);
    tempCtx.restore();

    // Reset mask to solid white at current canvas dimensions before re-erasing
    initMaskCanvas(renderWidth, renderHeight);
    const maskCanvas = maskCanvasRef.current;
    if (maskCanvas) {
      const mCtx = maskCanvas.getContext("2d");
      if (mCtx) {
        mCtx.fillStyle = "#ffffff";
        mCtx.fillRect(0, 0, renderWidth, renderHeight);
      }
    }
    maskTransformRef.current = {
      scale: cropScale,
      rotate: cropRotate,
      x: cropX,
      y: cropY,
      width: renderWidth,
      height: renderHeight,
    };

    if (bgTool === "magic-wand") {
      runFloodFill(
        tempCtx,
        lastMagicClickPos.current.x,
        lastMagicClickPos.current.y,
        selectedBgColorSample.r,
        selectedBgColorSample.g,
        selectedBgColorSample.b,
        tolerance,
        renderWidth,
        renderHeight
      );
    } else if (bgTool === "global-eraser") {
      runGlobalColorMatch(
        tempCtx,
        selectedBgColorSample.r,
        selectedBgColorSample.g,
        selectedBgColorSample.b,
        tolerance,
        renderWidth,
        renderHeight
      );
    }

    renderEditorCanvas();
  };

  useEffect(() => {
    if (!imageBase64 || bgMethod !== "canvas") return;
    if (lastBgActionRef.current === "brush") return;

    const timer = setTimeout(() => {
      if (
        (lastBgActionRef.current === "magic-wand" || lastBgActionRef.current === "global-eraser") &&
        lastMagicClickPos.current &&
        selectedBgColorSample
      ) {
        reRunEraseWithNewTolerance();
      } else {
        runAutoSegmentSubject();
      }
    }, 65);

    return () => clearTimeout(timer);
  }, [tolerance]);

  // Automatically sync and capture the cropped, background-removed, filtered editor canvas 
  // whenever we transition to the "print" step, ensuring the user ALWAYS sees their latest work!
  useEffect(() => {
    if (currentStep === "print" && imageBase64) {
      renderEditorCanvas();
      const dataUrl = getEditorCanvasDataUrl();
      if (dataUrl) {
        setFinalProcessedImage(dataUrl);
        if (activeSheetPhotoId) {
          setSheetPhotos((prev) =>
            prev.map((item) =>
              item.id === activeSheetPhotoId ? { ...item, dataUrl } : item
            )
          );
        }
      }
    }
  }, [
    currentStep,
    selectedSize,
    customSize,
    cropScale,
    cropRotate,
    cropX,
    cropY,
    filters,
    autoEnhance,
    enhanceMode,
    enhanceStrength,
    backgroundColor,
    isBgRemoved,
    bgMethod,
    imageBase64,
    nameDateStrip,
    edgeTrimPx,
    edgeDefringe,
    featherAmount,
    studioShadow,
    activeSheetPhotoId,
  ]);

  const initMaskCanvas = (width: number, height: number) => {
    if (!maskCanvasRef.current) {
      maskCanvasRef.current = document.createElement("canvas");
    }
    const maskCanvas = maskCanvasRef.current;
    if (maskCanvas.width !== width || maskCanvas.height !== height) {
      maskCanvas.width = width;
      maskCanvas.height = height;
      const mCtx = maskCanvas.getContext("2d");
      if (mCtx) {
        mCtx.fillStyle = "#ffffff";
        mCtx.fillRect(0, 0, width, height);
      }
      // Clear stale dimension undo/redo snapshots & resize shield canvas to prevent putImageData corruption
      if (maskUndoStack.current.length > 0 || maskRedoStack.current.length > 0) {
        maskUndoStack.current = [];
        maskRedoStack.current = [];
        setCanUndo(false);
        setCanRedo(false);
      }
      if (shieldCanvasRef.current) {
        shieldCanvasRef.current.width = width;
        shieldCanvasRef.current.height = height;
      }
    }
  };

  const isMaskTransformAligned = (targetW: number, targetH: number): boolean => {
    const mt = maskTransformRef.current;
    if (!mt) return true;
    return (
      mt.scale === cropScale &&
      mt.rotate === cropRotate &&
      mt.x === cropX &&
      mt.y === cropY &&
      mt.width === targetW &&
      mt.height === targetH
    );
  };

  // Exact affine projection T(currentCrop) * T(maskCrop)^-1 so background mask stays 1:1 pixel-locked
  // with the subject whenever the user zooms, rotates, pans, or changes aspect ratio after BG removal
  const createProjectedMaskCanvas = (
    sourceMask: HTMLCanvasElement,
    targetW: number,
    targetH: number
  ): HTMLCanvasElement => {
    const mt = maskTransformRef.current;
    if (!mt) {
      if (sourceMask.width === targetW && sourceMask.height === targetH) return sourceMask;
      const scaled = document.createElement("canvas");
      scaled.width = targetW;
      scaled.height = targetH;
      const sCtx = scaled.getContext("2d");
      if (sCtx) {
        sCtx.imageSmoothingEnabled = true;
        sCtx.imageSmoothingQuality = "high";
        sCtx.drawImage(sourceMask, 0, 0, targetW, targetH);
      }
      return scaled;
    }

    if (
      mt.scale === cropScale &&
      mt.rotate === cropRotate &&
      mt.x === cropX &&
      mt.y === cropY &&
      sourceMask.width === targetW &&
      sourceMask.height === targetH
    ) {
      return sourceMask;
    }

    const projected = document.createElement("canvas");
    projected.width = targetW;
    projected.height = targetH;
    const pCtx = projected.getContext("2d");
    if (!pCtx) return sourceMask;

    const dstRatio = targetW / 560;
    const mW = mt.width > 0 ? mt.width : sourceMask.width;
    const mH = mt.height > 0 ? mt.height : sourceMask.height;
    const mRatio = mW / 560;
    const mScale = Math.max(0.05, mt.scale / 100);
    const cScale = Math.max(0.05, cropScale / 100);
    const invMaskScale = 1 / (mScale * mRatio);

    pCtx.imageSmoothingEnabled = true;
    pCtx.imageSmoothingQuality = "high";
    pCtx.save();
    pCtx.translate(targetW / 2, targetH / 2);
    pCtx.rotate((cropRotate * Math.PI) / 180);
    pCtx.scale(cScale * dstRatio, cScale * dstRatio);
    pCtx.translate(cropX - mt.x, cropY - mt.y);
    pCtx.scale(invMaskScale, invMaskScale);
    pCtx.rotate((-mt.rotate * Math.PI) / 180);
    pCtx.drawImage(sourceMask, -mW / 2, -mH / 2, mW, mH);
    pCtx.restore();
    return projected;
  };

  // Bake projected mask & shield into the current crop coordinate frame before manual brush/wand edits
  const syncMaskToCurrentTransform = (targetW: number, targetH: number) => {
    if (!maskCanvasRef.current || maskCanvasRef.current.width === 0 || maskCanvasRef.current.height === 0) {
      initMaskCanvas(targetW, targetH);
      maskTransformRef.current = {
        scale: cropScale,
        rotate: cropRotate,
        x: cropX,
        y: cropY,
        width: targetW,
        height: targetH,
      };
      return;
    }

    if (isMaskTransformAligned(targetW, targetH) && maskCanvasRef.current.width === targetW && maskCanvasRef.current.height === targetH) {
      if (!maskTransformRef.current) {
        maskTransformRef.current = {
          scale: cropScale,
          rotate: cropRotate,
          x: cropX,
          y: cropY,
          width: targetW,
          height: targetH,
        };
      }
      return;
    }

    const projectedMask = createProjectedMaskCanvas(maskCanvasRef.current, targetW, targetH);
    maskCanvasRef.current = projectedMask;

    if (shieldCanvasRef.current && shieldCanvasRef.current.width > 0 && shieldCanvasRef.current.height > 0) {
      shieldCanvasRef.current = createProjectedMaskCanvas(shieldCanvasRef.current, targetW, targetH);
    }

    maskTransformRef.current = {
      scale: cropScale,
      rotate: cropRotate,
      x: cropX,
      y: cropY,
      width: targetW,
      height: targetH,
    };

    if (maskUndoStack.current.length > 0 || maskRedoStack.current.length > 0) {
      maskUndoStack.current = [];
      maskRedoStack.current = [];
      setCanUndo(false);
      setCanRedo(false);
    }
  };

  const saveMaskState = () => {
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas || maskCanvas.width === 0 || maskCanvas.height === 0) return;
    const mCtx = maskCanvas.getContext("2d");
    if (!mCtx) return;
    const imgData = mCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height);
    const clonedData = new ImageData(
      new Uint8ClampedArray(imgData.data),
      imgData.width,
      imgData.height
    );
    maskUndoStack.current.push(clonedData);
    if (maskUndoStack.current.length > 20) {
      maskUndoStack.current.shift();
    }
    setCanUndo(true);

    // Clear redo stack on any new edit
    maskRedoStack.current = [];
    setCanRedo(false);
  };

  const handleUndoMask = () => {
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas || maskUndoStack.current.length === 0) return;
    const mCtx = maskCanvas.getContext("2d");
    if (!mCtx) return;

    const prevState = maskUndoStack.current.pop();
    if (!prevState || prevState.width !== maskCanvas.width || prevState.height !== maskCanvas.height) {
      setCanUndo(maskUndoStack.current.length > 0);
      return;
    }

    // Get current state to save in redo stack before reverting
    const currentImgData = mCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height);
    const currentCloned = new ImageData(
      new Uint8ClampedArray(currentImgData.data),
      currentImgData.width,
      currentImgData.height
    );
    maskRedoStack.current.push(currentCloned);
    if (maskRedoStack.current.length > 20) {
      maskRedoStack.current.shift();
    }
    setCanRedo(true);

    mCtx.putImageData(prevState, 0, 0);
    renderEditorCanvas();
    setCanUndo(maskUndoStack.current.length > 0);
  };

  const handleRedoMask = () => {
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas || maskRedoStack.current.length === 0) return;
    const mCtx = maskCanvas.getContext("2d");
    if (!mCtx) return;

    const nextState = maskRedoStack.current.pop();
    if (!nextState || nextState.width !== maskCanvas.width || nextState.height !== maskCanvas.height) {
      setCanRedo(maskRedoStack.current.length > 0);
      return;
    }

    // Save current state in undo stack before applying redo
    const currentImgData = mCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height);
    const currentCloned = new ImageData(
      new Uint8ClampedArray(currentImgData.data),
      currentImgData.width,
      currentImgData.height
    );
    maskUndoStack.current.push(currentCloned);
    if (maskUndoStack.current.length > 20) {
      maskUndoStack.current.shift();
    }
    setCanUndo(true);

    mCtx.putImageData(nextState, 0, 0);
    renderEditorCanvas();
    setCanRedo(maskRedoStack.current.length > 0);
  };

  // Shared composite renderer used by both the 560px live editor and true 300 DPI Step 4 export
  const renderCompositeToCanvas = (
    canvas: HTMLCanvasElement,
    renderWidth: number,
    options?: {
      includeProtectionOverlay?: boolean;
      updateBeforeCanvas?: boolean;
      includeMattePreview?: boolean;
    }
  ): boolean => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;

    const img = originalImgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return false;

    // Fixed aspect box for passport size ratio (clamped to prevent 0/NaN canvas crashes)
    const rawW = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
    const rawH = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;
    const widthMm = Math.max(10, Math.min(300, Number(rawW) || 35));
    const heightMm = Math.max(10, Math.min(300, Number(rawH) || 45));

    const safeWidth = Math.max(320, Math.min(1800, Math.round(renderWidth)));
    const renderHeight = Math.max(120, Math.min(2400, Math.round((safeWidth * heightMm) / widthMm)));
    const scaleRatio = safeWidth / 560;

    canvas.width = safeWidth;
    canvas.height = renderHeight;

    // Draw solid color backdrop or clear canvas (covers both canvas & AI BG removal so rotated corners fill cleanly)
    if ((isBgRemoved && (bgMethod === "canvas" || bgMethod === "ai")) || edgeTrimPx > 0) {
      if (backgroundColor === "transparent") {
        ctx.clearRect(0, 0, safeWidth, renderHeight);
      } else {
        ctx.fillStyle = backgroundColor;
        ctx.fillRect(0, 0, safeWidth, renderHeight);
      }
    } else {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, safeWidth, renderHeight);
    }

    // Prepare temp canvas for image cropping & straightening before color replacement
    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = safeWidth;
    tempCanvas.height = renderHeight;
    const tempCtx = tempCanvas.getContext("2d");
    if (!tempCtx) return false;

    // Draw main image on temp canvas with high-quality resampling + scale/rotate/straighten transforms
    tempCtx.imageSmoothingEnabled = true;
    tempCtx.imageSmoothingQuality = "high";
    tempCtx.save();
    tempCtx.translate(safeWidth / 2, renderHeight / 2);
    tempCtx.rotate((cropRotate * Math.PI) / 180);
    const scaleFactor = cropScale / 100;
    tempCtx.scale(scaleFactor, scaleFactor);
    tempCtx.translate(cropX * scaleRatio, cropY * scaleRatio);

    const baseWidth = safeWidth;
    const baseHeight = (img.height / img.width) * baseWidth;
    tempCtx.drawImage(img, -baseWidth / 2, -baseHeight / 2, baseWidth, baseHeight);
    tempCtx.restore();

    // Paint pixel-aligned unedited "Before" canvas whenever Compare mode is active
    if (options?.updateBeforeCanvas && showBeforeAfter && beforeCanvasRef.current) {
      const bCanvas = beforeCanvasRef.current;
      bCanvas.width = safeWidth;
      bCanvas.height = renderHeight;
      const bCtx = bCanvas.getContext("2d");
      if (bCtx) {
        bCtx.fillStyle = "#ffffff";
        bCtx.fillRect(0, 0, safeWidth, renderHeight);
        if (originalUploadedImage && imageBase64 !== originalUploadedImage && originalUploadedImgRef.current?.naturalWidth) {
          const origEl = originalUploadedImgRef.current;
          const srcRatio = origEl.naturalWidth / origEl.naturalHeight;
          const dstRatio = safeWidth / renderHeight;
          let sx = 0, sy = 0, sw = origEl.naturalWidth, sh = origEl.naturalHeight;
          if (srcRatio > dstRatio) {
            sw = origEl.naturalHeight * dstRatio;
            sx = (origEl.naturalWidth - sw) / 2;
          } else {
            sh = origEl.naturalWidth / dstRatio;
            sy = (origEl.naturalHeight - sh) / 2;
          }
          bCtx.drawImage(origEl, sx, sy, sw, sh, 0, 0, safeWidth, renderHeight);
        } else {
          bCtx.drawImage(tempCanvas, 0, 0);
        }
      }
    }

    // Apply persistent brush & magic wand mask with exact affine projection so Crop & Straighten stays 100% aligned
    if (isBgRemoved && bgMethod === "canvas") {
      if (!maskCanvasRef.current || maskCanvasRef.current.width === 0 || maskCanvasRef.current.height === 0) {
        const baseMaskHeight = Math.max(120, Math.min(1800, Math.round((560 * heightMm) / widthMm)));
        initMaskCanvas(560, baseMaskHeight);
      }
      const workingMask = maskCanvasRef.current;
      if (workingMask) {
        const maskForPass = createProjectedMaskCanvas(workingMask, safeWidth, renderHeight);
        refineCutoutAndDecontaminate(
          tempCtx,
          maskForPass,
          safeWidth,
          renderHeight,
          edgeDefringe * scaleRatio,
          featherAmount * scaleRatio
        );
      }
    }

    // Trim outer scan/frame borders on top, left, and right edges if enabled
    const scaledTrimPx = Math.round(edgeTrimPx * scaleRatio);
    if (scaledTrimPx > 0) {
      tempCtx.clearRect(0, 0, safeWidth, scaledTrimPx);
      tempCtx.clearRect(0, 0, scaledTrimPx, renderHeight);
      tempCtx.clearRect(safeWidth - scaledTrimPx, 0, scaledTrimPx, renderHeight);
    }

    const isMattePreview = Boolean(
      options?.includeMattePreview && previewMatte && currentStep === "bg-clothes"
    );

    if (isMattePreview) {
      // High-contrast alpha matte preview: White (#FFFFFF) = Subject, Black (#000000) = Removed BG, Grayscale = Feathered edge
      const subjectAlphaData = tempCtx.getImageData(0, 0, safeWidth, renderHeight);
      const src = subjectAlphaData.data;
      const matteData = ctx.createImageData(safeWidth, renderHeight);
      const dst = matteData.data;
      for (let i = 0; i < src.length; i += 4) {
        const a = src[i + 3];
        dst[i] = a;
        dst[i + 1] = a;
        dst[i + 2] = a;
        dst[i + 3] = 255;
      }
      ctx.putImageData(matteData, 0, 0);
    } else {
      // 100% Offline Studio Auto-Enhance & Multi-Scale Deblur (runs strictly on subject layer, zero AI quota!)
      if (autoEnhance) {
        applyOfflineStudioEnhance(tempCtx, safeWidth, renderHeight, enhanceMode, enhanceStrength);
      }

    // Subject-Only Color Grading & Sharpening (preserves pure Visa Red / Passport Blue / White backdrop accuracy!)
    const hasColorFilter =
      filters.brightness !== 100 ||
      filters.contrast !== 100 ||
      filters.saturation !== 100 ||
      filters.greyscale ||
      filters.warmth !== 0;

    if (hasColorFilter) {
      const gradedCanvas = document.createElement("canvas");
      gradedCanvas.width = safeWidth;
      gradedCanvas.height = renderHeight;
      const gCtx = gradedCanvas.getContext("2d");
      if (gCtx) {
        let filterString = `brightness(${filters.brightness}%) contrast(${filters.contrast}%) saturate(${filters.saturation}%)`;
        if (filters.greyscale) {
          filterString += " grayscale(100%)";
        }
        if (filters.warmth !== 0) {
          filterString += ` sepia(${Math.abs(filters.warmth) * 0.6}%)`;
        }
        gCtx.filter = filterString;
        gCtx.drawImage(tempCanvas, 0, 0);
        gCtx.filter = "none";

        if (filters.warmth !== 0) {
          gCtx.globalCompositeOperation = "source-atop";
          gCtx.fillStyle = filters.warmth > 0 ? "rgba(245, 158, 11, 0.08)" : "rgba(59, 130, 246, 0.08)";
          gCtx.fillRect(0, 0, safeWidth, renderHeight);
        }

        tempCtx.clearRect(0, 0, safeWidth, renderHeight);
        tempCtx.drawImage(gradedCanvas, 0, 0);
      }
    }

    // Real 3x3 unsharp-mask convolution kernel applied strictly on the subject layer (preserving alpha)
    if (filters.sharpen) {
      try {
        const srcData = tempCtx.getImageData(0, 0, safeWidth, renderHeight);
        const src = srcData.data;
        const dstData = tempCtx.createImageData(safeWidth, renderHeight);
        const dst = dstData.data;

        const centerWeight = 2.4;
        const neighborWeight = -0.35;

        for (let i = 0; i < src.length; i++) {
          dst[i] = src[i];
        }

        for (let y = 1; y < renderHeight - 1; y++) {
          const rowOffset = y * safeWidth;
          for (let x = 1; x < safeWidth - 1; x++) {
            const idx = (rowOffset + x) * 4;
            if (src[idx + 3] < 240) continue; // Keep semi-transparent edges crisp & artifact-free
            const up = ((y - 1) * safeWidth + x) * 4;
            const down = ((y + 1) * safeWidth + x) * 4;
            const left = idx - 4;
            const right = idx + 4;

            for (let c = 0; c < 3; c++) {
              const val =
                src[idx + c] * centerWeight +
                (src[up + c] + src[down + c] + src[left + c] + src[right + c]) * neighborWeight;
              dst[idx + c] = val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
            }
            dst[idx + 3] = src[idx + 3];
          }
        }
        tempCtx.putImageData(dstData, 0, 0);
      } catch (err) {
        console.warn("Sharpen filter skipped:", err);
      }
    }

    // Optional subtle Studio Backdrop Shadow for DSLR studio depth (automatically skipped on transparent export)
    if (studioShadow && isBgRemoved && bgMethod === "canvas" && backgroundColor !== "transparent") {
      ctx.save();
      ctx.shadowColor = "rgba(15, 23, 42, 0.24)";
      ctx.shadowBlur = Math.round(14 * scaleRatio);
      ctx.shadowOffsetX = Math.round(3 * scaleRatio);
      ctx.shadowOffsetY = Math.round(4 * scaleRatio);
      ctx.drawImage(tempCanvas, 0, 0);
      ctx.restore();
    }

    // Composite clean, defringed & graded subject onto the pure backdrop
    ctx.drawImage(tempCanvas, 0, 0);

    // Optional offline vector Formal Suit / Blazer overlay (rendered cleanly above shoulders, below DOP strip)
    if (activeOutfit && outfitImgRef.current) {
      drawFormalOutfitOnCanvas(ctx, safeWidth, renderHeight, activeOutfit, outfitImgRef.current);
    }

    // Draw official Govt Exam Name & Date of Photo (DOP) white strip at bottom
    if (nameDateStrip.enabled) {
      const cleanName = nameDateStrip.name.trim().toUpperCase();
      const cleanDateRaw = nameDateStrip.date.trim().toUpperCase();
      const cleanDate = cleanDateRaw
        ? nameDateStrip.showDatePrefix
          ? `DOP: ${cleanDateRaw}`
          : cleanDateRaw
        : "";
      const lines = [cleanName, cleanDate].filter(Boolean);

      if (lines.length > 0) {
        ctx.save();
        const stripHeight = Math.round(renderHeight * (lines.length === 2 ? 0.145 : 0.095));
        const stripY = renderHeight - stripHeight;

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, stripY, safeWidth, stripHeight);

        // Subtle crisp divider line between photo and white label bar
        ctx.strokeStyle = "#d4d4d8";
        ctx.lineWidth = Math.max(1, Math.round(scaleRatio));
        ctx.beginPath();
        ctx.moveTo(0, stripY + 0.5);
        ctx.lineTo(safeWidth, stripY + 0.5);
        ctx.stroke();

        ctx.fillStyle = "#000000";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        const maxTextW = safeWidth - Math.round(18 * scaleRatio);
        if (lines.length === 2) {
          const nameFontPx = Math.max(13, Math.round(stripHeight * 0.34));
          const dateFontPx = Math.max(12, Math.round(stripHeight * 0.30));

          ctx.font = `800 ${nameFontPx}px "Plus Jakarta Sans", Arial, sans-serif`;
          ctx.fillText(lines[0], safeWidth / 2, stripY + stripHeight * 0.33, maxTextW);

          ctx.font = `700 ${dateFontPx}px "JetBrains Mono", Arial, monospace`;
          ctx.fillText(lines[1], safeWidth / 2, stripY + stripHeight * 0.72, maxTextW);
        } else {
          const singleFontPx = Math.max(14, Math.round(stripHeight * 0.46));
          ctx.font = `800 ${singleFontPx}px "Plus Jakarta Sans", Arial, sans-serif`;
          ctx.fillText(lines[0], safeWidth / 2, stripY + stripHeight * 0.52, maxTextW);
        }
          ctx.restore();
        }
      }
    }

    // Draw the green shield/protection mask semi-transparently ONLY during interactive preview
    if (options?.includeProtectionOverlay) {
      const isProtectionToolActive = bgTool === "brush-protect" || bgTool === "brush-unprotect";
      if (currentStep === "bg-clothes" && bgMethod === "canvas" && isProtectionToolActive && showShieldOverlay && shieldCanvasRef.current) {
        const projectedShield = createProjectedMaskCanvas(shieldCanvasRef.current, safeWidth, renderHeight);
        ctx.save();
        ctx.globalAlpha = 0.35;
        ctx.drawImage(projectedShield, 0, 0, safeWidth, renderHeight);
        ctx.restore();
      }
    }

    return true;
  };

  // Perform fast 560px live preview drawing pass
  const renderEditorCanvas = () => {
    const canvas = editorCanvasRef.current;
    if (!canvas) return;
    renderCompositeToCanvas(canvas, 560, {
      includeProtectionOverlay: true,
      updateBeforeCanvas: true,
      includeMattePreview: true,
    });
  };

  // Render crisp 300 DPI print-ready snapshot matching the active physical Photo Size (never stretches on size changes)
  const getEditorCanvasDataUrl = (): string => {
    const rawW = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
    const widthMm = Math.max(10, Math.min(300, Number(rawW) || 35));
    const target300DpiWidth = Math.ceil((widthMm / 25.4) * 300);
    const exportWidth = Math.max(560, Math.min(1800, target300DpiWidth));

    const offscreen = document.createElement("canvas");
    const rendered = renderCompositeToCanvas(offscreen, exportWidth, {
      includeProtectionOverlay: false,
      updateBeforeCanvas: false,
    });
    if (rendered) {
      return offscreen.toDataURL("image/png");
    }
    const fallbackCanvas = editorCanvasRef.current;
    return fallbackCanvas ? fallbackCanvas.toDataURL("image/png") : (imageBase64 || "");
  };

  // Helper to compute exact target aspect ratio for Gemini Image generation
  const getTargetAspectRatio = (): string => {
    const rawW = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
    const rawH = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;
    const w = Math.max(10, Math.min(300, Number(rawW) || 35));
    const h = Math.max(10, Math.min(300, Number(rawH) || 45));
    if (Math.abs(w - h) <= 2) return "1:1";
    return w > h ? "4:3" : "3:4";
  };

  // Render a crisp cropped/straightened photo (without Name/DOP strip or protection overlay) to feed into Gemini AI
  const getCleanImageForAi = (preserveCutout = false): string => {
    const img = originalImgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return imageBase64 || "";

    const rawW = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
    const rawH = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;
    const wMm = Math.max(10, Math.min(300, Number(rawW) || 35));
    const hMm = Math.max(10, Math.min(300, Number(rawH) || 45));
    const outW = 640;
    const outH = Math.max(120, Math.min(2000, Math.round((outW * hMm) / wMm)));

    const off = document.createElement("canvas");
    off.width = outW;
    off.height = outH;
    const oCtx = off.getContext("2d");
    if (!oCtx) return imageBase64 || "";

    oCtx.fillStyle = backgroundColor === "transparent" ? "#ffffff" : backgroundColor;
    oCtx.fillRect(0, 0, outW, outH);

    const subjectCanvas = document.createElement("canvas");
    subjectCanvas.width = outW;
    subjectCanvas.height = outH;
    const sCtx = subjectCanvas.getContext("2d");
    if (!sCtx) return imageBase64 || "";

    const ratioScale = outW / 560;
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = "high";
    sCtx.save();
    sCtx.translate(outW / 2, outH / 2);
    sCtx.rotate((cropRotate * Math.PI) / 180);
    const scaleFactor = cropScale / 100;
    sCtx.scale(scaleFactor, scaleFactor);
    sCtx.translate(cropX * ratioScale, cropY * ratioScale);

    const baseWidth = outW;
    const baseHeight = (img.height / img.width) * baseWidth;
    sCtx.drawImage(img, -baseWidth / 2, -baseHeight / 2, baseWidth, baseHeight);
    sCtx.restore();

    // When enhancing lighting, preserve the user's active manual/auto background cutout (projected to current crop)
    if (preserveCutout && isBgRemoved && bgMethod === "canvas" && maskCanvasRef.current) {
      const projectedMask = createProjectedMaskCanvas(maskCanvasRef.current, outW, outH);
      refineCutoutAndDecontaminate(
        sCtx,
        projectedMask,
        outW,
        outH,
        edgeDefringe * ratioScale,
        featherAmount * ratioScale
      );
    }

    oCtx.drawImage(subjectCanvas, 0, 0);
    return off.toDataURL("image/jpeg", 0.94);
  };

  const parseSafeJson = async (response: Response) => {
    const raw = await response.text();
    try {
      return raw ? JSON.parse(raw) : {};
    } catch {
      return { error: `Server returned an unexpected response (${response.status}). Please try again.` };
    }
  };

  // Trigger server-side AI Background replacement using Gemini 3.1
  const handleAiBackgroundRemove = async () => {
    if (!imageBase64) return;
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setIsAiLoading(true);
    setAiActionLabel("AI Studio Background Removal");
    setAiError(null);

    let colorName = "pure solid studio white (#FFFFFF)";
    if (backgroundColor !== "transparent") {
      const quickMatch = QUICK_BG_COLORS.find((c) => c.val.toLowerCase() === backgroundColor.toLowerCase());
      const extraMatch = DROPDOWN_BG_COLORS.find((c) => c.val.toLowerCase() === backgroundColor.toLowerCase());
      if (backgroundColor.toLowerCase() === "#ffffff") {
        colorName = "pure solid studio white (#FFFFFF)";
      } else if (quickMatch) {
        colorName = `solid studio ${quickMatch.label.toLowerCase()} (${backgroundColor.toUpperCase()})`;
      } else if (extraMatch) {
        colorName = `solid studio ${extraMatch.label.toLowerCase()} (${backgroundColor.toUpperCase()})`;
      } else {
        colorName = `solid flat studio background color (${backgroundColor.toUpperCase()})`;
      }
    }

    try {
      const response = await fetch("/api/gemini/bg-remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          image: getCleanImageForAi(false),
          bgColorName: colorName,
          aspectRatio: getTargetAspectRatio(),
        }),
      });

      const data = await parseSafeJson(response);
      if (response.ok && data.success) {
        setImageBase64(data.image);
        setIsBgRemoved(true);
        setBgMethod("ai");
        resetCropAndMaskAfterAi();
      } else {
        setAiError(data.error || "Server failed to process background removal.");
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      console.error(err);
      setAiError(err.message || "Network error. Please try again.");
    } finally {
      if (aiAbortRef.current === controller) {
        setIsAiLoading(false);
      }
    }
  };

  // Trigger server-side 1-Click AI Studio Lighting & Clarity Enhancement (preserves active cutout!)
  const handleAiStudioEnhance = async () => {
    if (!imageBase64) return;
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setIsAiLoading(true);
    setAiActionLabel("AI Studio Lighting Enhance");
    setAiError(null);

    try {
      const response = await fetch("/api/gemini/enhance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          image: getCleanImageForAi(true),
          aspectRatio: getTargetAspectRatio(),
        }),
      });

      const data = await parseSafeJson(response);
      if (response.ok && data.success) {
        setImageBase64(data.image);
        resetCropAndMaskAfterAi();
        extractMetadataForDataUrl(
          data.image,
          "ai-hd-restored-passport.png",
          "AI HD Face Restore — super-resolution deblur & studio lighting applied."
        );
      } else {
        setAiError(data.error || "Server failed to enhance studio lighting.");
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      console.error(err);
      setAiError(err.message || "Network error. Please try again.");
    } finally {
      if (aiAbortRef.current === controller) {
        setIsAiLoading(false);
      }
    }
  };

  const isPassportEditorActive = activeApp === "passport" && Boolean(imageBase64) && currentStep !== "upload";
  const isCompactStudioActive =
    isPassportEditorActive ||
    activeApp === "image-studio" ||
    activeApp === "pdf" ||
    activeApp === "id-scan" ||
    activeApp === "compress";

  // Reset Passport parameter history whenever a brand new photo is loaded
  useEffect(() => {
    if (!imageBase64) {
      paramHistoryRef.current = [];
      paramHistoryIdxRef.current = -1;
      setParamHistoryTick((t) => t + 1);
      return;
    }
    paramHistoryRef.current = [
      {
        cropScale,
        cropRotate,
        cropX,
        cropY,
        backgroundColor,
        filters: { ...filters },
      },
    ];
    paramHistoryIdxRef.current = 0;
    setParamHistoryTick((t) => t + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageBase64]);

  // Debounced parameter snapshot recording for Step 1 (Crop) & Step 3 (Color Adjust) Undo/Redo
  useEffect(() => {
    if (!isPassportEditorActive) return;
    if (isRestoringParamRef.current) {
      isRestoringParamRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      const snap: PassportParamSnapshot = {
        cropScale,
        cropRotate,
        cropX,
        cropY,
        backgroundColor,
        filters: { ...filters },
      };
      const cur = paramHistoryRef.current[paramHistoryIdxRef.current];
      const isSame =
        cur &&
        cur.cropScale === snap.cropScale &&
        cur.cropRotate === snap.cropRotate &&
        cur.cropX === snap.cropX &&
        cur.cropY === snap.cropY &&
        cur.backgroundColor === snap.backgroundColor &&
        JSON.stringify(cur.filters) === JSON.stringify(snap.filters);
      if (isSame) return;

      const sliced = paramHistoryRef.current.slice(0, paramHistoryIdxRef.current + 1);
      sliced.push(snap);
      if (sliced.length > 30) sliced.shift();
      paramHistoryRef.current = sliced;
      paramHistoryIdxRef.current = sliced.length - 1;
      setParamHistoryTick((t) => t + 1);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [
    isPassportEditorActive,
    cropScale,
    cropRotate,
    cropX,
    cropY,
    backgroundColor,
    filters,
  ]);

  const applyParamSnapshot = (snap: PassportParamSnapshot) => {
    isRestoringParamRef.current = true;
    setCropScale(snap.cropScale);
    setCropRotate(snap.cropRotate);
    setCropX(snap.cropX);
    setCropY(snap.cropY);
    setBackgroundColor(snap.backgroundColor);
    setFilters({ ...snap.filters });
  };

  const canParamUndo = paramHistoryIdxRef.current > 0;
  const canParamRedo =
    paramHistoryIdxRef.current >= 0 &&
    paramHistoryIdxRef.current < paramHistoryRef.current.length - 1;

  const canPassportUndo = (currentStep === "bg-clothes" && canUndo) || canParamUndo;
  const canPassportRedo = (currentStep === "bg-clothes" && canRedo) || canParamRedo;

  const handlePassportUndo = () => {
    if (currentStep === "bg-clothes" && canUndo) {
      handleUndoMask();
      return;
    }
    if (paramHistoryIdxRef.current > 0) {
      paramHistoryIdxRef.current -= 1;
      applyParamSnapshot(paramHistoryRef.current[paramHistoryIdxRef.current]);
      setParamHistoryTick((t) => t + 1);
    }
  };

  const handlePassportRedo = () => {
    if (currentStep === "bg-clothes" && canRedo) {
      handleRedoMask();
      return;
    }
    if (
      paramHistoryIdxRef.current >= 0 &&
      paramHistoryIdxRef.current < paramHistoryRef.current.length - 1
    ) {
      paramHistoryIdxRef.current += 1;
      applyParamSnapshot(paramHistoryRef.current[paramHistoryIdxRef.current]);
      setParamHistoryTick((t) => t + 1);
    }
  };

  // Keep latest undo/redo closures fresh for global keyboard shortcuts
  undoRedoRef.current = { undo: handlePassportUndo, redo: handlePassportRedo };

  // Register Passport Photo Undo/Redo into the universal top-navbar history bus
  useRegisterStudioHistory(
    isPassportEditorActive && currentStep !== "print"
      ? {
          canUndo: canPassportUndo,
          canRedo: canPassportRedo,
          undo: handlePassportUndo,
          redo: handlePassportRedo,
          label: currentStep === "bg-clothes" ? "Mask / Edit" : "Photo Edit",
        }
      : null
  );

  // Studio keyboard shortcuts (Ctrl/Cmd+Z Undo, Ctrl/Cmd+Y or Shift+Z Redo, [ / ] Brush Size)
  useEffect(() => {
    if (!isPassportEditorActive) return;

    const handleStudioKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          undoRedoRef.current.redo();
        } else {
          undoRedoRef.current.undo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        undoRedoRef.current.redo();
        return;
      }

      if (currentStep === "bg-clothes" && e.key === "[") {
        setBrushSize((prev) => Math.max(5, prev - 4));
      } else if (currentStep === "bg-clothes" && e.key === "]") {
        setBrushSize((prev) => Math.min(100, prev + 4));
      } else if (
        currentStep === "bg-clothes" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key.toLowerCase() === "m"
      ) {
        e.preventDefault();
        setPreviewMatte((prev) => !prev);
        setShowBeforeAfter(false);
      }
    };

    window.addEventListener("keydown", handleStudioKeyDown);
    return () => window.removeEventListener("keydown", handleStudioKeyDown);
  }, [isPassportEditorActive, currentStep]);

  const togglePreviewMatte = () => {
    const next = !previewMatte;
    setPreviewMatte(next);
    if (next) setShowBeforeAfter(false);
  };

  const activeToolHint =
    currentStep === "crop"
      ? cropViewMode === "mouse-crop"
        ? "Drag mouse on full photo to draw or resize crop box · Press Enter to apply"
        : "Drag photo to pan · Scroll wheel to zoom"
      : currentStep === "bg-clothes"
      ? previewMatte
        ? isBgRemoved && bgMethod === "canvas"
          ? "Matte View · White = Subject, Black = Removed BG · Press M to exit"
          : "Matte View · Run Auto-Remove BG or Erase Brush to carve edges · Press M to exit"
        : bgTool === "magic-wand"
        ? "Click background to erase connected color · M for Matte"
        : bgTool === "global-eraser"
        ? "Click background to wipe all matching colors · M for Matte"
        : bgTool === "brush-erase"
        ? "Paint on photo to erase manually · [ / ] brush · M for Matte"
        : bgTool === "brush-restore"
        ? "Paint on photo to restore original detail · [ / ] brush · M for Matte"
        : bgTool === "brush-protect"
        ? "Paint on face/hair to lock & protect · [ / ] brush"
        : "Paint on photo to remove protection shield"
      : "Adjust lighting, filters, or add Name & Date strip";

  return (
    <div
      className={`min-h-[100dvh] bg-slate-50 dark:bg-zinc-950 text-gray-900 dark:text-zinc-100 flex flex-col font-sans selection:bg-amber-100 dark:selection:bg-amber-900/40 ${
        isCompactStudioActive ? "h-[100dvh] overflow-hidden" : ""
      }`}
    >
      {/* 1. Adaptive Desktop Header: Full All-Tools Navigation on Home, Focused Single-Row Studio Command Bar when a Tool is Open */}
      {activeApp === "home" ? (
        <header className="bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-b border-slate-200 dark:border-zinc-800 sticky top-0 z-40 shrink-0">
          <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-auto md:h-13 py-2 md:py-0 flex flex-col md:flex-row items-center justify-between gap-2 md:gap-6">
            {/* Zone 1: Brand Wordmark */}
            <div className="flex items-center justify-between w-full md:w-auto gap-3">
              <button
                type="button"
                onClick={() => setActiveApp("home")}
                title="All Tools Home"
                className="flex items-center gap-2 cursor-pointer group rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <div className="bg-gradient-to-tr from-amber-500 to-amber-600 text-white p-1.5 rounded-lg shadow-xs shadow-amber-500/20 group-hover:brightness-105 transition-all">
                  <Printer className="w-4 h-4 stroke-[2.25]" />
                </div>
                <h1 className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap group-hover:text-amber-700 dark:group-hover:text-amber-400 transition-colors">
                  Photo &amp; PDF Studio
                </h1>
              </button>

              {/* Mobile right actions */}
              <div className="flex md:hidden items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowCommandPalette(true)}
                  aria-label="Quick switch tools"
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
                <QuickReprintPopover
                  onWipedAllData={() => {
                    setSavedDrafts([]);
                    setDismissedRecoveryBar(true);
                  }}
                />
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label="Toggle Light or Dark theme"
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 cursor-pointer transition-colors"
                >
                  {theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
                </button>
                <PWAInstallButton />
              </div>
            </div>

            {/* Zone 2: Clean Single-Line All-Tools Navigation Bar (Hidden on mobile where Bottom App Dock takes over) */}
            <nav
              aria-label="Primary studio workspaces"
              className="hidden md:flex items-center gap-1 sm:gap-1.5 w-full md:w-auto overflow-x-auto pb-0.5 md:pb-0"
            >
              {[
                { id: "home" as const, label: "All Tools", icon: LayoutGrid },
                { id: "passport" as const, label: "Passport Photo", icon: Printer },
                { id: "image-studio" as const, label: "AI Studio", icon: Wand2 },
                { id: "pdf" as const, label: "PDF Suite", icon: FileSignature },
                { id: "id-scan" as const, label: "ID & Scan", icon: CreditCard },
                { id: "compress" as const, label: "Compress", icon: Minimize2 },
              ].map((navItem) => {
                const NavIcon = navItem.icon;
                const isActive = activeApp === navItem.id;
                return (
                  <button
                    key={navItem.id}
                    type="button"
                    onClick={() => setActiveApp(navItem.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                      isActive
                        ? "text-amber-700 dark:text-amber-400 bg-amber-50/80 dark:bg-amber-950/35"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/80 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800/70"
                    }`}
                  >
                    <NavIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>{navItem.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: Quick Command, Reprints, Shortcuts, Theme & Install */}
            <div className="hidden md:flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowCommandPalette(true)}
                data-tip="Quick Tool Switcher (Ctrl+K)"
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 text-xs font-medium flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <span className="hidden lg:inline">Quick Jump</span>
                <kbd className="font-mono text-[10px] text-slate-500 dark:text-zinc-400">Ctrl+K</kbd>
              </button>
              <QuickReprintPopover
                onWipedAllData={() => {
                  setSavedDrafts([]);
                  setDismissedRecoveryBar(true);
                }}
              />
              <button
                type="button"
                onClick={() => setShowShortcutHelp(true)}
                data-tip="Keyboard Shortcuts (?)"
                aria-label="Open keyboard shortcuts cheatsheet"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 cursor-pointer transition-colors"
              >
                <Keyboard className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                data-tip={theme === "dark" ? "Light Mode" : "Dark Mode"}
                data-tip-align="right"
                aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 cursor-pointer transition-colors"
              >
                {theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
              </button>
              <PWAInstallButton />
            </div>
          </div>
        </header>
      ) : (
        /* Focused Desktop Studio Title & Command Bar (All-Tools top row hidden while working) */
        <header className="bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-b border-slate-200 dark:border-zinc-800 sticky top-0 z-40 shrink-0">
          {(() => {
            const ACTIVE_TOOL_META: Record<
              Exclude<typeof activeApp, "home">,
              { title: string; subtitle: string; icon: React.ComponentType<{ className?: string }> }
            > = {
              passport: {
                title: "Passport Photo",
                subtitle: "300 DPI Biometric Studio · Auto BG & Print Sheet",
                icon: Printer,
              },
              "image-studio": {
                title: "AI Image Studio",
                subtitle: "Generate & Retouch Studio Graphics",
                icon: Wand2,
              },
              pdf: {
                title: "PDF Suite",
                subtitle: "Edit, Merge, Split, Compress, Lock & Verify e-Aadhaar",
                icon: FileSignature,
              },
              "id-scan": {
                title: "ID & Doc Scanner",
                subtitle: "CR80 PVC Card & Multi-Page A4 Flattener",
                icon: CreditCard,
              },
              compress: {
                title: "Image Compressor",
                subtitle: "Exact MB to KB Optimizer for Govt Portals",
                icon: Minimize2,
              },
            };
            const meta = ACTIVE_TOOL_META[activeApp];
            const ActiveIcon = meta.icon;

            return (
              <div className="max-w-[1440px] mx-auto px-2 sm:px-3.5 h-[44px] flex flex-nowrap items-center justify-between gap-1 lg:gap-2">
                {/* Left: Back to All Tools + Tool Switcher + Universal Top-Navbar Undo/Redo */}
                <div className="flex items-center gap-1 min-w-0 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setShowToolSwitcherMenu(false);
                      setActiveApp("home");
                    }}
                    data-tip="All Tools Home (Alt+H)"
                    data-tip-align="left"
                    aria-label="Close tool and return to All Tools"
                    className="h-7 px-1.5 2xl:px-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-zinc-300 dark:hover:text-white dark:hover:bg-zinc-800 flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                    <span className={isPassportEditorActive ? "hidden 2xl:inline" : "hidden sm:inline"}>
                      All Tools
                    </span>
                  </button>

                  <span className="h-4 w-px bg-slate-200 dark:bg-zinc-800 shrink-0" aria-hidden="true" />

                  <div className="relative" ref={toolSwitcherRef}>
                    <button
                      type="button"
                      onClick={() => setShowToolSwitcherMenu((v) => !v)}
                      aria-expanded={showToolSwitcherMenu}
                      aria-haspopup="menu"
                      data-tip="Switch Studio Tool"
                      data-tip-align="left"
                      className="h-7 px-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    >
                      <span className="p-1 rounded-md bg-amber-700 text-white shrink-0">
                        <ActiveIcon className="w-3 h-3" />
                      </span>
                      <span className={`text-xs font-bold text-slate-900 dark:text-white ${isPassportEditorActive ? "hidden lg:inline" : ""}`}>
                        {meta.title}
                      </span>
                      <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                    </button>

                    {showToolSwitcherMenu && (
                      <div
                        role="menu"
                        className="absolute left-0 top-full mt-1.5 w-60 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl shadow-xl py-1.5 z-50"
                      >
                        <div className="px-3 py-1 text-[10px] font-semibold text-slate-500 dark:text-zinc-400">
                          Switch Workspace
                        </div>
                        {(
                          [
                            { id: "passport", label: "Passport Photo Maker", icon: Printer },
                            { id: "pdf", label: "Complete PDF Suite", icon: FileSignature },
                            { id: "id-scan", label: "ID Card & Doc Scanner", icon: CreditCard },
                            { id: "compress", label: "Image Compressor", icon: Minimize2 },
                            { id: "image-studio", label: "AI Image Studio", icon: Wand2 },
                          ] as const
                        ).map((opt) => {
                          const OptIcon = opt.icon;
                          const isCurrent = activeApp === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setActiveApp(opt.id);
                                setShowToolSwitcherMenu(false);
                              }}
                              className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                isCurrent
                                  ? "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-bold"
                                  : "text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 font-medium"
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <OptIcon className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{opt.label}</span>
                              </span>
                              {isCurrent && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          );
                        })}
                        <div className="my-1 border-t border-slate-100 dark:border-zinc-800" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowToolSwitcherMenu(false);
                            setActiveApp("home");
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2 cursor-pointer transition-colors"
                        >
                          <X className="w-3.5 h-3.5 shrink-0" />
                          <span>Close Tool (All Tools Home)</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Universal Top-Navbar Undo & Redo Buttons (Active Across ALL Studio Tools) */}
                  <span className="h-4 w-px bg-slate-200 dark:bg-zinc-800 shrink-0" aria-hidden="true" />
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => activeHistory?.undo()}
                      disabled={!activeHistory?.canUndo}
                      data-tip={
                        activeHistory?.label
                          ? `Undo ${activeHistory.label} (Ctrl+Z)`
                          : "Undo (Ctrl+Z)"
                      }
                      aria-label="Undo"
                      className={`h-7 w-7 flex items-center justify-center rounded-lg border transition-colors ${
                        activeHistory?.canUndo
                          ? "border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-amber-50 hover:border-amber-400 hover:text-amber-700 dark:bg-zinc-950 dark:hover:bg-amber-950/40 dark:hover:text-amber-300 text-slate-700 dark:text-zinc-200 cursor-pointer"
                          : "border-slate-100 dark:border-zinc-800/60 bg-transparent text-slate-300 dark:text-zinc-700 cursor-not-allowed"
                      }`}
                    >
                      <Undo className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => activeHistory?.redo()}
                      disabled={!activeHistory?.canRedo}
                      data-tip={
                        activeHistory?.label
                          ? `Redo ${activeHistory.label} (Ctrl+Y)`
                          : "Redo (Ctrl+Y)"
                      }
                      aria-label="Redo"
                      className={`h-7 w-7 flex items-center justify-center rounded-lg border transition-colors ${
                        activeHistory?.canRedo
                          ? "border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-amber-50 hover:border-amber-400 hover:text-amber-700 dark:bg-zinc-950 dark:hover:bg-amber-950/40 dark:hover:text-amber-300 text-slate-700 dark:text-zinc-200 cursor-pointer"
                          : "border-slate-100 dark:border-zinc-800/60 bg-transparent text-slate-300 dark:text-zinc-700 cursor-not-allowed"
                      }`}
                    >
                      <Redo className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Center: Desktop Integrated Passport 4-Step Tabs (Hidden on mobile where Bottom App Icon Dock is shown) */}
                {isPassportEditorActive ? (
                  <nav
                    className="hidden md:flex items-center gap-0.5 overflow-x-auto no-scrollbar min-w-0"
                    aria-label="Editor steps"
                  >
                    {[
                      { id: "crop", num: "1", shortLabel: "Crop", medLabel: "Crop", fullLabel: "Crop & Straighten", icon: Crop },
                      { id: "bg-clothes", num: "2", shortLabel: "BG", medLabel: "Background", fullLabel: "Background", icon: Layers },
                      { id: "adjust", num: "3", shortLabel: "Color", medLabel: "Color", fullLabel: "Color Adjust", icon: Sliders },
                      { id: "print", num: "4", shortLabel: "Print", medLabel: "Print Sheet", fullLabel: "Print Sheet", icon: Printer },
                    ].map((step) => {
                      const StepIcon = step.icon;
                      const isCurrent = currentStep === step.id;
                      const isPast =
                        ["crop", "bg-clothes", "adjust", "print"].indexOf(currentStep) >
                        ["crop", "bg-clothes", "adjust", "print"].indexOf(step.id);

                      return (
                        <button
                          key={step.id}
                          type="button"
                          data-tip={`${step.num}. ${step.fullLabel}`}
                          onClick={() => {
                            if (step.id === "print") {
                              renderEditorCanvas();
                              const dataUrl = getEditorCanvasDataUrl();
                              if (dataUrl) setFinalProcessedImage(dataUrl);
                            }
                            setCurrentStep(step.id as any);
                          }}
                          className={`relative flex items-center gap-1 px-2 xl:px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                            isCurrent
                              ? "bg-amber-700 text-white shadow-xs"
                              : isPast
                              ? "text-emerald-700 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800"
                          }`}
                        >
                          <StepIcon className="w-3.5 h-3.5 shrink-0" />
                          <span className="lg:hidden">
                            {step.num}. {step.shortLabel}
                          </span>
                          <span className="hidden lg:inline 2xl:hidden">
                            {step.num}. {step.medLabel}
                          </span>
                          <span className="hidden 2xl:inline">
                            {step.num}. {step.fullLabel}
                          </span>
                        </button>
                      );
                    })}
                  </nav>
                ) : (
                  <p className="hidden lg:block text-xs text-slate-500 dark:text-zinc-400 truncate">
                    {meta.subtitle}
                  </p>
                )}

                {/* Right: Contextual Passport Utilities + Compact Desktop Window Controls + Close Tool (×) */}
                <div className="flex items-center gap-1 lg:gap-1.5 shrink-0">
                  {isPassportEditorActive && (
                    <>
                      <select
                        aria-label="Target Passport Size"
                        value={selectedSize.id}
                        onChange={(e) => {
                          const sz = PASSPORT_SIZES.find((p) => p.id === e.target.value);
                          if (sz) setSelectedSize(sz);
                        }}
                        className="h-7 px-1.5 lg:px-2 border border-slate-200 dark:border-zinc-700 rounded-lg bg-slate-50 dark:bg-zinc-950 text-slate-800 dark:text-zinc-100 text-[11px] font-semibold focus:ring-1 focus:ring-amber-500 focus:outline-none cursor-pointer max-w-[110px] sm:max-w-[130px] lg:max-w-[145px] xl:max-w-[165px] 2xl:max-w-[200px]"
                      >
                        {PASSPORT_SIZES.map((sz) => (
                          <option key={sz.id} value={sz.id}>
                            {sz.name} ({sz.widthMm}×{sz.heightMm}mm)
                          </option>
                        ))}
                      </select>

                      {selectedSize.id === "custom" && (
                        <div className="hidden sm:flex items-center gap-0.5">
                          <input
                            type="number"
                            min={10}
                            max={300}
                            aria-label="Custom width mm"
                            value={customSize.widthMm}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              setCustomSize({
                                ...customSize,
                                widthMm: Number.isFinite(parsed) ? Math.max(10, Math.min(300, parsed)) : 35,
                              });
                            }}
                            className="w-10 h-7 px-1 border border-slate-200 dark:border-zinc-700 rounded-md bg-slate-50 dark:bg-zinc-950 text-[11px] text-center font-mono tabular-nums font-bold outline-none"
                          />
                          <span className="text-[10px] text-slate-400">×</span>
                          <input
                            type="number"
                            min={10}
                            max={300}
                            aria-label="Custom height mm"
                            value={customSize.heightMm}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              setCustomSize({
                                ...customSize,
                                heightMm: Number.isFinite(parsed) ? Math.max(10, Math.min(300, parsed)) : 45,
                              });
                            }}
                            className="w-10 h-7 px-1 border border-slate-200 dark:border-zinc-700 rounded-md bg-slate-50 dark:bg-zinc-950 text-[11px] text-center font-mono tabular-nums font-bold outline-none"
                          />
                        </div>
                      )}

                      {uploadedMetadata && (
                        <div className="hidden lg:block">
                          <PhotoMetadataPanel
                            metadata={uploadedMetadata}
                            intendedWidthMm={
                              selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm
                            }
                            intendedHeightMm={
                              selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm
                            }
                            intendedSizeLabel={`${selectedSize.name} (${
                              selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm
                            }×${
                              selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm
                            } mm)`}
                            cropScalePct={cropScale}
                            variant="popover"
                            onApplyOptimalSize={handleApplyOptimalPrintSize}
                          />
                        </div>
                      )}

                      {sheetPhotos.length > 1 && currentStep !== "print" && (
                        <button
                          type="button"
                          onClick={() => setCurrentStep("print")}
                          data-tip="Return to Multi-Photo Print Sheet"
                          className="h-7 px-2 rounded-lg border border-amber-300/80 dark:border-amber-800/60 bg-amber-50 hover:bg-amber-100/80 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hidden 2xl:flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <Grid className="w-3 h-3" />
                          <span>Sheet ({sheetPhotos.length})</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={resetAll}
                        data-tip="Load New Photo"
                        aria-label="Load a new photo"
                        className="h-7 px-1.5 2xl:px-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:border-amber-500 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                      >
                        <RefreshCcw className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden 2xl:inline">New Photo</span>
                      </button>

                      <span className="hidden sm:inline h-4 w-px bg-slate-200 dark:bg-zinc-800 shrink-0" aria-hidden="true" />
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowCommandPalette(true)}
                    data-tip="Quick Jump (Ctrl+K)"
                    aria-label="Open Quick Tool Switcher"
                    className="hidden sm:flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors"
                  >
                    <Search className="w-3.5 h-3.5" />
                  </button>

                  <div className="hidden xl:flex items-center gap-1.5">
                    <QuickReprintPopover
                      onWipedAllData={() => {
                        setSavedDrafts([]);
                        setDismissedRecoveryBar(true);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowShortcutHelp(true)}
                      data-tip="Keyboard Shortcuts (?)"
                      aria-label="Open keyboard shortcuts cheatsheet"
                      className="h-7 w-7 flex items-center justify-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors"
                    >
                      <Keyboard className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={toggleTheme}
                    data-tip={theme === "dark" ? "Light Mode" : "Dark Mode"}
                    aria-label="Toggle Light or Dark theme"
                    className="h-7 w-7 flex items-center justify-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors"
                  >
                    {theme === "dark" ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowToolSwitcherMenu(false);
                      setActiveApp("home");
                    }}
                    data-tip="Close Tool (Alt+H)"
                    data-tip-align="right"
                    aria-label="Close active tool and return to All Tools"
                    className="h-7 px-1.5 2xl:px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-rose-50 hover:border-rose-300 hover:text-rose-700 dark:bg-zinc-950 dark:hover:bg-rose-950/40 dark:hover:border-rose-800 dark:hover:text-rose-300 text-slate-600 dark:text-zinc-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <X className="w-3.5 h-3.5 shrink-0" />
                    <span className={isPassportEditorActive ? "hidden 2xl:inline" : "hidden sm:inline"}>
                      Close
                    </span>
                  </button>
                </div>
              </div>
            );
          })()}
        </header>
      )}

      <OfflineIndicator />
      <PWAUpdatePrompt />

      {/* Local IndexedDB Crash Recovery Bar (Resume Last Session) */}
      {(() => {
        const visibleRecoveryDrafts = savedDrafts.filter(
          (d) => !(d.key === "passport" && Boolean(imageBase64))
        );
        if (dismissedRecoveryBar || visibleRecoveryDrafts.length === 0) return null;
        return (
        <div className="bg-amber-50/95 dark:bg-amber-950/35 border-b border-amber-200/80 dark:border-amber-900/50 px-3 sm:px-5 py-1.5 shrink-0">
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
                <History className="w-3.5 h-3.5 text-amber-600" />
                <span>Auto-Saved Session Found:</span>
              </span>
              {visibleRecoveryDrafts.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  onClick={async () => {
                    if (d.key === "passport") {
                      const rec = await loadWorkspaceDraft<PassportDraftPayload>("passport");
                      if (rec?.payload?.imageBlob) {
                        const dataUrl = await blobToDataUrl(rec.payload.imageBlob);
                        if (rec.payload.sheetPhotos && rec.payload.sheetPhotos.length > 0) {
                          const restoredPhotos: SheetPhotoItem[] = [];
                          for (const sp of rec.payload.sheetPhotos) {
                            const spDataUrl = await blobToDataUrl(sp.dataBlob);
                            const spRawUrl = sp.rawBlob
                              ? await blobToDataUrl(sp.rawBlob)
                              : spDataUrl;
                            restoredPhotos.push({
                              id: sp.id,
                              label: sp.label,
                              copies: sp.copies,
                              dataUrl: spDataUrl,
                              rawSourceUrl: spRawUrl,
                            });
                          }
                          setSheetPhotos(restoredPhotos);
                          setActiveSheetPhotoId(
                            rec.payload.activeSheetPhotoId || restoredPhotos[0]?.id || null
                          );
                        } else {
                          initializeSingleSheetPhoto(dataUrl);
                        }
                        setImageBase64(dataUrl);
                        setOriginalUploadedImage(dataUrl);
                        const matchSize = PASSPORT_SIZES.find((s) => s.id === rec.payload.selectedSizeId);
                        if (matchSize) setSelectedSize(matchSize);
                        if (rec.payload.customSize) setCustomSize(rec.payload.customSize);
                        setCropScale(rec.payload.cropScale || 100);
                        setCropRotate(rec.payload.cropRotate || 0);
                        setCropX(rec.payload.cropX || 0);
                        setCropY(rec.payload.cropY || 0);
                        if (rec.payload.backgroundColor) setBackgroundColor(rec.payload.backgroundColor);
                        if (rec.payload.nameDateStrip) setNameDateStrip(rec.payload.nameDateStrip);
                        if (rec.payload.filters) setFilters(rec.payload.filters);
                        setActiveOutfit(rec.payload.activeOutfit || null);
                        setCurrentStep(
                          rec.payload.sheetPhotos && rec.payload.sheetPhotos.length > 1
                            ? "print"
                            : "crop"
                        );
                        setActiveApp("passport");
                      }
                    } else if (d.key === "pvc-maker-batch") {
                      setPdfViewRequest({ id: Date.now(), tab: "sign" });
                      setActiveApp("pdf");
                    } else {
                      setScannerResumeRequest({ id: Date.now(), key: d.key });
                      setActiveApp("id-scan");
                    }
                    setDismissedRecoveryBar(true);
                  }}
                  className="px-2.5 py-0.5 rounded-md bg-amber-700 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer transition-colors"
                >
                  Resume {d.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={async () => {
                  await clearAllWorkspaceDrafts();
                  try {
                    window.localStorage.removeItem("photopdf_wifi_scanner_ip");
                  } catch {
                    // ignore storage restrictions
                  }
                  setSavedDrafts([]);
                  setDismissedRecoveryBar(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
                title="Wipe all saved customer drafts and reprints from this browser"
              >
                <ShieldAlert className="w-3 h-3" />
                <span>Wipe Local Data</span>
              </button>
              <button
                type="button"
                onClick={() => setDismissedRecoveryBar(true)}
                className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* 2. Main Content Stage (Passport step tabs are now merged directly into the single top Desktop Command Bar) */}

      {/* 3. Main Content Stage */}
      <main
        className={`flex-1 w-full mx-auto flex flex-col ${
          isCompactStudioActive
            ? "max-w-[1440px] px-1.5 sm:px-4 py-1.5 md:py-2 min-h-0 overflow-hidden"
            : activeApp === "home"
            ? "max-w-[1440px] px-4 sm:px-6 py-3 pb-24 md:pb-3"
            : "max-w-7xl px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-6"
        }`}
      >
        <ErrorBoundary
          key={activeApp}
          compact
          toolName={
            activeApp === "pdf"
              ? "PDF Studio"
              : activeApp === "id-scan"
              ? "ID Card & Document Scanner"
              : activeApp === "compress"
              ? "Image Compressor"
              : activeApp === "image-studio"
              ? "AI Image Studio"
              : activeApp === "passport"
              ? "Passport Studio"
              : "Studio Hub"
          }
          onResetToHome={activeApp !== "home" ? () => setActiveApp("home") : undefined}
        >
        {activeApp === "home" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <StudioHomeHub
              onLaunch={handleHomeLaunch}
              onQuickDropImage={(file) => {
                loadImageFile(file);
                setActiveApp("passport");
              }}
              onQuickDropPdf={(file) => {
                setPdfViewRequest(null);
                setIncomingPdfForStudio({ id: Date.now(), file });
                setActiveApp("pdf");
              }}
            />
          </Suspense>
        ) : activeApp === "pdf" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <PdfStudio
              incomingPdf={incomingPdfForStudio}
              onIncomingPdfConsumed={() => setIncomingPdfForStudio(null)}
              incomingCompressPdf={incomingCompressPdf}
              onIncomingCompressConsumed={() => setIncomingCompressPdf(null)}
              requestedView={pdfViewRequest}
            />
          </Suspense>
        ) : activeApp === "id-scan" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <IdCardScannerStudio
              requestedMode={idScanModeRequest}
              resumeDraftRequest={scannerResumeRequest}
              onSendToPdfStudio={(pdfFile) => {
                setPdfViewRequest(null);
                setIncomingPdfForStudio({ id: Date.now(), file: pdfFile });
                setActiveApp("pdf");
              }}
              onSendToPdfCompress={(pdfFile) => {
                setIncomingPdfForStudio(null);
                setPdfViewRequest({ id: Date.now(), tab: "toolkit", tool: "compress" });
                setIncomingCompressPdf({ id: Date.now(), file: pdfFile });
                setActiveApp("pdf");
              }}
            />
          </Suspense>
        ) : activeApp === "compress" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <ImageCompressor
              currentPassportImage={imageBase64}
              onSendToPassport={(dataUrl) => {
                initializeSingleSheetPhoto(dataUrl);
                setImageBase64(dataUrl);
                setOriginalUploadedImage(dataUrl);
                extractMetadataForDataUrl(
                  dataUrl,
                  "compressed-photo.jpg",
                  "Transferred from Image Compress Studio (compressed web output typically omits camera EXIF)."
                );
                resetEditorStates();
                setCurrentStep("crop");
                setActiveApp("passport");
              }}
              onSendToPdf={(pdfFile) => {
                setPdfViewRequest(null);
                setIncomingPdfForStudio({ id: Date.now(), file: pdfFile });
                setActiveApp("pdf");
              }}
            />
          </Suspense>
        ) : activeApp === "image-studio" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <ImageStudio
              currentPassportImage={imageBase64}
              onSendToPassport={(dataUrl) => {
                initializeSingleSheetPhoto(dataUrl);
                setImageBase64(dataUrl);
                setOriginalUploadedImage(dataUrl);
                extractMetadataForDataUrl(
                  dataUrl,
                  "ai-studio-photo.png",
                  "Generated or edited in AI Image Studio (no camera EXIF embedded)."
                );
                resetEditorStates();
                setCurrentStep("crop");
                setActiveApp("passport");
              }}
            />
          </Suspense>
        ) : currentStep === "upload" || !imageBase64 ? (
          /* ==================================== */
          /* STEP 1: PHOTO UPLOAD AND CAMERA CAPTURE */
          /* ==================================== */
          <div className="flex-1 flex flex-col justify-center py-2">
            <div className="max-w-3xl mx-auto w-full flex flex-col items-center">
              <div className="text-center space-y-2.5 mb-6 px-2">
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                  100% Private &amp; Offline-First · Zero Login · 300 DPI Studio Quality
                </p>
                <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white max-w-2xl mx-auto text-balance leading-[1.15]">
                  Create Studio-Quality Passport Photos Instantly
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 max-w-xl mx-auto leading-relaxed">
                  Auto HD deblur, clean studio backdrop replacement with edge defringe, exact-mm A6/A4 print sheets, and Govt form KB compression.
                </p>
              </div>

              {/* Quick Target Size Selector before Upload */}
              <div className="w-full mb-3 flex flex-wrap items-center justify-center gap-1.5">
                {PASSPORT_SIZES.slice(0, 5).map((sz) => {
                  const isActive = selectedSize.id === sz.id;
                  return (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => setSelectedSize(sz)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                        isActive
                          ? "border-amber-600 bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300"
                          : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-400 hover:border-slate-300 dark:hover:border-zinc-700"
                      }`}
                    >
                      <span>{sz.name}</span>
                      <span className="ml-1.5 font-mono tabular-nums text-[10px] opacity-75">
                        {sz.widthMm}×{sz.heightMm}mm
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Studio Upload Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOverUpload(true);
                }}
                onDragLeave={() => setIsDragOverUpload(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragOverUpload(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file && file.type.startsWith("image/")) {
                    loadImageFile(file);
                  }
                }}
                className={`w-full bg-white dark:bg-zinc-900 border-2 border-dashed rounded-2xl p-6 sm:p-9 text-center flex flex-col items-center justify-center min-h-[240px] sm:min-h-[270px] transition-all group ${
                  isDragOverUpload
                    ? "border-amber-500 bg-amber-50/40 dark:bg-amber-950/15 scale-[1.01]"
                    : "border-slate-300 dark:border-zinc-800 hover:border-amber-500 dark:hover:border-amber-500"
                }`}
              >
                <div className="bg-amber-50 dark:bg-zinc-800/90 border border-amber-200/70 dark:border-zinc-700 p-3.5 rounded-xl mb-3 group-hover:scale-105 transition-transform duration-200">
                  <Upload className="w-7 h-7 sm:w-8 sm:h-8 text-amber-600" />
                </div>

                <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-zinc-100 px-2">
                  Drop your photo here / फोटो अपलोड करें या खींचें
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto mt-1 leading-relaxed">
                  Supports JPEG, PNG, and WEBP. Even blurry or tilted photos can be straightened and sharpened in one click.
                </p>

                <div className="flex flex-col sm:flex-row gap-2.5 mt-5 w-full max-w-md justify-center">
                  <label className="flex-1 py-2.5 sm:py-3 px-5 bg-amber-700 hover:bg-amber-700 text-white font-semibold rounded-xl text-xs shadow-sm cursor-pointer flex items-center justify-center gap-2 transition-colors">
                    <Upload className="w-4 h-4 shrink-0" />
                    <span>Upload from Device</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowCamera(true)}
                    className="flex-1 py-2.5 sm:py-3 px-5 border border-slate-200 dark:border-zinc-700 hover:border-amber-500 hover:bg-slate-50 dark:hover:bg-zinc-800 bg-white dark:bg-zinc-950 text-slate-800 dark:text-zinc-200 font-semibold rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    <Camera className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Take Live Photo</span>
                  </button>
                </div>
              </div>

              {/* 3-Step Compact Studio Workflow Strip */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-6 w-full">
                {[
                  {
                    step: "01",
                    title: "Straighten & HD Deblur",
                    desc: "Biometric face guides plus instant offline clarity recovery for soft photos.",
                  },
                  {
                    step: "02",
                    title: "Studio Backdrop & Defringe",
                    desc: "14 official passport & visa shades with zero white halo around hair.",
                  },
                  {
                    step: "03",
                    title: "300 DPI Sheet & Govt KB",
                    desc: "Exact-mm A6/A4 print PDF with cut marks, or 20–50 KB SSC/UPSC export.",
                  },
                ].map((item) => (
                  <div
                    key={item.step}
                    className="bg-white dark:bg-zinc-900/60 px-4 py-3.5 rounded-xl border border-slate-200/80 dark:border-zinc-800/80 text-left"
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-mono tabular-nums text-[11px] font-bold text-amber-700 dark:text-amber-400">
                        {item.step}
                      </span>
                      <h4 className="font-bold text-xs text-slate-900 dark:text-zinc-100">
                        {item.title}
                      </h4>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          /* ================================================================ */
          /* ZERO-SCROLL FULL-VIEWPORT STUDIO EDITOR (IDENTICAL ACROSS 4 TABS) */
          /* ================================================================ */
          <div className="flex flex-col md:flex-row gap-1.5 md:gap-2.5 lg:gap-3 w-full flex-1 min-h-0 overflow-hidden">
            {/* TOOL SIDEBAR: Left panel on Desktop (md:+); Collapsible Docked Bottom Sheet below live photo on Mobile (< md) */}
            <div
              className={`${
                currentStep === "print"
                  ? "hidden"
                  : mobileToolsOpen
                  ? "flex"
                  : "hidden md:flex"
              } order-2 md:order-1 max-h-[42dvh] md:max-h-none md:w-[262px] lg:w-[308px] xl:w-[348px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
            >
              {/* Mobile Docked Tool Sheet Header (Shows active tool name + quick Hide button so photo stays unobstructed) */}
              <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
                <div className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                  <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
                    {currentStep === "crop"
                      ? "1. Crop & Straighten Tools"
                      : currentStep === "bg-clothes"
                      ? "2. Background & Outfit Tools"
                      : "3. Color, Enhance & DOP Tools"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileToolsOpen(false)}
                  className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-zinc-800 text-[10px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-0.5 cursor-pointer"
                >
                  <ChevronDown className="w-3 h-3" />
                  <span>Hide</span>
                </button>
              </div>

              {/* Compact Controls Body */}
              <div className="p-3 sm:p-3.5 space-y-3 flex-1 overflow-y-auto">
                {/* TAB 1: CROP & STRAIGHTEN */}
                {currentStep === "crop" && (
                  <div className="space-y-3">
                    {/* Dual Crop Mode Switcher: Full-Image Mouse Crop vs Passport Frame */}
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
                      <button
                        type="button"
                        onClick={() => setCropViewMode("mouse-crop")}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          cropViewMode === "mouse-crop"
                            ? "bg-amber-700 text-white shadow-sm"
                            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                        }`}
                      >
                        <Crop className="w-3.5 h-3.5 shrink-0" />
                        <span>Mouse Crop</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCropViewMode("passport-frame")}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          cropViewMode === "passport-frame"
                            ? "bg-amber-700 text-white shadow-sm"
                            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                        }`}
                      >
                        <ScanFace className="w-3.5 h-3.5 shrink-0" />
                        <span>Passport Frame</span>
                      </button>
                    </div>

                    {cropViewMode === "mouse-crop" ? (
                      <div className="space-y-3">
                        <div className="p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/50 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                          <p className="font-bold mb-0.5">Full Image Mouse Crop / माउस से क्रॉप करें</p>
                          <p className="text-[10.5px] opacity-90">
                            पूरी फोटो पर कहीं भी माउस खींचकर नया बॉक्स बनाएं, या कोनों से रीसाइज़ करके <strong>Apply Crop</strong> दबाएं।
                          </p>
                        </div>

                        {/* Aspect Ratio Lock vs Free Crop */}
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
                            Crop Proportion / क्रॉप अनुपात
                          </span>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => setFullCropLockAspect(true)}
                              className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                                fullCropLockAspect
                                  ? "border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
                                  : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-slate-600 dark:text-zinc-400"
                              }`}
                            >
                              <Lock className="w-3 h-3 shrink-0" />
                              <span>
                                {selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm}×
                                {selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm} mm
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setFullCropLockAspect(false)}
                              className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                                !fullCropLockAspect
                                  ? "border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
                                  : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-slate-600 dark:text-zinc-400"
                              }`}
                            >
                              <Unlock className="w-3 h-3 shrink-0" />
                              <span>Free Crop</span>
                            </button>
                          </div>
                        </div>

                        {/* Full Image 90° Rotation */}
                        <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                            <span>Rotate Full Photo / फोटो घुमाएं</span>
                            <span className="font-mono font-bold text-amber-700 dark:text-amber-400">
                              {fullCropRotation90}°
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setFullCropRotation90(
                                  ((((fullCropRotation90 - 90) % 360) + 360) % 360) as 0 | 90 | 180 | 270
                                )
                              }
                              className="py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[10.5px] font-mono font-semibold text-slate-700 dark:text-zinc-300 cursor-pointer"
                            >
                              -90°
                            </button>
                            <button
                              type="button"
                              onClick={() => setFullCropRotation90(0)}
                              className="py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[10.5px] font-mono font-semibold text-slate-700 dark:text-zinc-300 cursor-pointer"
                            >
                              0° Upright
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setFullCropRotation90(
                                  ((fullCropRotation90 + 90) % 360) as 0 | 90 | 180 | 270
                                )
                              }
                              className="py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[10.5px] font-mono font-semibold text-slate-700 dark:text-zinc-300 cursor-pointer"
                            >
                              +90°
                            </button>
                          </div>
                        </div>

                        {/* Guidelines Toggle */}
                        <label className="flex items-center gap-2 px-2.5 py-2 bg-slate-50 dark:bg-zinc-950 rounded-xl border border-slate-200 dark:border-zinc-800 cursor-pointer hover:border-slate-300 dark:hover:border-zinc-700 transition-colors">
                          <input
                            type="checkbox"
                            checked={showArGuides}
                            onChange={(e) => setShowArGuides(e.target.checked)}
                            className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
                          />
                          <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200">
                            Face Grid &amp; Oval inside Box
                          </span>
                        </label>

                        {/* Primary Apply Crop + Reset Selection Actions */}
                        <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                          <button
                            type="button"
                            onClick={() => fullCropStageRef.current?.applyCrop()}
                            className="w-full py-2.5 px-3 rounded-xl bg-amber-700 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition-colors"
                          >
                            <Check className="w-4 h-4" />
                            <span>Apply Crop / क्रॉप लागू करें</span>
                          </button>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => fullCropStageRef.current?.resetSelection()}
                              className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-300 flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <Maximize2 className="w-3 h-3" />
                              <span>Reset Box</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setCropViewMode("passport-frame")}
                              className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-300 cursor-pointer"
                            >
                              Skip to Frame
                            </button>
                          </div>
                          {originalUploadedImage && imageBase64 !== originalUploadedImage && (
                            <button
                              type="button"
                              onClick={revertToOriginalImage}
                              className="w-full py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Undo2 className="w-3.5 h-3.5" />
                              <span>Revert to Full Original Photo</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                            <Crop className="w-3.5 h-3.5 text-amber-600" />
                            Straighten &amp; Resize
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setCropScale(100);
                              setCropRotate(0);
                              setCropX(0);
                              setCropY(0);
                            }}
                            className="text-[11px] font-semibold text-amber-600 hover:text-amber-500 cursor-pointer"
                          >
                            Reset
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setCropViewMode("mouse-crop")}
                          className="w-full py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Crop className="w-3.5 h-3.5 text-amber-600" />
                          <span>Re-Crop on Full Image (Mouse) / माउस क्रॉप</span>
                        </button>

                    {/* 1-Click Biometric Auto Face-Centering */}
                    <div className="space-y-1">
                      <button
                        type="button"
                        disabled={isAutoCenteringFace}
                        onClick={async () => {
                          const img = originalImgRef.current;
                          if (!img || !img.complete || img.naturalWidth === 0) return;
                          setIsAutoCenteringFace(true);
                          setFaceCenterNotice(null);
                          try {
                            const box = await detectPortraitFramingBox(img);
                            if (!box) {
                              setFaceCenterNotice("Face could not be isolated cleanly. Drag photo manually.");
                              return;
                            }
                            const rawW = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
                            const rawH = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;
                            const widthMm = Math.max(10, Number(rawW) || 35);
                            const heightMm = Math.max(10, Number(rawH) || 45);
                            const baseW = 560;
                            const renderH = (baseW * heightMm) / widthMm;
                            const baseH = (img.naturalHeight / img.naturalWidth) * baseW;

                            const desiredHeadFraction = 0.56;
                            const idealScale = Math.max(
                              0.65,
                              Math.min(2.25, (desiredHeadFraction * renderH) / Math.max(40, box.headHeightRatio * baseH))
                            );
                            const nextCropX = Math.round(-(box.faceCenterX - 0.5) * baseW);
                            const nextCropY = Math.round(
                              (-0.38 * renderH) / idealScale - (box.headTop - 0.5) * baseH
                            );

                            setCropRotate(0);
                            setCropScale(Math.round(idealScale * 100));
                            setCropX(Math.max(-350, Math.min(350, nextCropX)));
                            setCropY(Math.max(-350, Math.min(350, nextCropY)));
                            setShowArGuides(true);
                            setFaceCenterNotice("Face centered to ICAO biometric head ratio.");
                          } catch {
                            setFaceCenterNotice("Auto Face-Center unavailable right now. Adjust sliders manually.");
                          } finally {
                            setIsAutoCenteringFace(false);
                          }
                        }}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100/80 dark:bg-amber-950/35 dark:hover:bg-amber-950/60 border border-amber-300/80 dark:border-amber-800/70 text-amber-800 dark:text-amber-300 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {isAutoCenteringFace ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ScanFace className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isAutoCenteringFace ? "Detecting Face..." : "Auto Biometric Face-Center / चेहरा सेंटर करें"}
                        </span>
                      </button>
                      {faceCenterNotice && (
                        <p className="text-[10.5px] text-emerald-700 dark:text-emerald-400 font-medium text-center">
                          {faceCenterNotice}
                        </p>
                      )}
                    </div>

                    {/* Zoom */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                        <span>Zoom / आकार</span>
                        <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
                          {cropScale}%
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCropScale((prev) => Math.max(30, prev - 5))}
                          className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="range"
                          min="30"
                          max="500"
                          value={cropScale}
                          onChange={(e) => setCropScale(parseInt(e.target.value, 10))}
                          className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                        />
                        <button
                          type="button"
                          onClick={() => setCropScale((prev) => Math.min(500, prev + 5))}
                          className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Straighten Angle */}
                    <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                        <span>Straighten Angle / झुकाव</span>
                        <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
                          {cropRotate}°
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCropRotate((prev) => Math.max(-180, prev - 1))}
                          className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="range"
                          min="-180"
                          max="180"
                          value={cropRotate}
                          onChange={(e) => setCropRotate(parseInt(e.target.value, 10))}
                          className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                        />
                        <button
                          type="button"
                          onClick={() => setCropRotate((prev) => Math.min(180, prev + 1))}
                          className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => setCropRotate((prev) => Math.max(-180, prev - 90))}
                          className="py-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[10px] font-mono font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer"
                        >
                          -90°
                        </button>
                        <button
                          type="button"
                          onClick={() => setCropRotate(0)}
                          className="py-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[10px] font-mono font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer"
                        >
                          0° Straight
                        </button>
                        <button
                          type="button"
                          onClick={() => setCropRotate((prev) => Math.min(180, prev + 90))}
                          className="py-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[10px] font-mono font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer"
                        >
                          +90°
                        </button>
                      </div>
                    </div>

                    {/* Position X & Y */}
                    <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                          <span>Shift Left / Right (दाएं-बाएं)</span>
                          <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
                            {cropX}px
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setCropX((prev) => Math.max(-500, prev - 4))}
                            className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="range"
                            min="-500"
                            max="500"
                            value={cropX}
                            onChange={(e) => setCropX(parseInt(e.target.value, 10))}
                            className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                          />
                          <button
                            type="button"
                            onClick={() => setCropX((prev) => Math.min(500, prev + 4))}
                            className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                          <span>Shift Up / Down (ऊपर-नीचे)</span>
                          <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
                            {cropY}px
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setCropY((prev) => Math.max(-500, prev - 4))}
                            className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="range"
                            min="-500"
                            max="500"
                            value={cropY}
                            onChange={(e) => setCropY(parseInt(e.target.value, 10))}
                            className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                          />
                          <button
                            type="button"
                            onClick={() => setCropY((prev) => Math.min(500, prev + 4))}
                            className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Guidelines Toggle */}
                    <label className="flex items-center gap-2 px-2.5 py-2 bg-slate-50 dark:bg-zinc-950 rounded-xl border border-slate-200 dark:border-zinc-800 cursor-pointer hover:border-slate-300 dark:hover:border-zinc-700 transition-colors">
                      <input
                        type="checkbox"
                        checked={showArGuides}
                        onChange={(e) => setShowArGuides(e.target.checked)}
                        className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
                      />
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200">
                        AR Face Guidelines / बायोमेट्रिक ग्रिड
                      </span>
                    </label>

                    {/* 100% Offline Auto Photo Enhance & Deblur (Zero AI) */}
                    <div className="pt-2.5 border-t border-slate-100 dark:border-zinc-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          Auto Photo Enhance (HD)
                        </span>
                        <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400">
                          Offline · Instant
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setAutoEnhance((prev) => !prev)}
                        className={`w-full py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-between cursor-pointer transition-colors border ${
                          autoEnhance
                            ? "bg-emerald-600 hover:bg-emerald-500 border-emerald-600 text-white"
                            : "bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200"
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 shrink-0" />
                          <span>{autoEnhance ? "HD Deblur & Clarity Active" : "1-Click Auto Enhance & Fix Blur"}</span>
                        </span>
                        <span className="font-mono text-[10px] font-bold uppercase tracking-wider">
                          {autoEnhance ? "ON" : "OFF"}
                        </span>
                      </button>

                      {/* 3 Calibrated Offline Quality Modes */}
                      <div className="grid grid-cols-3 gap-1.5">
                        {([
                          { id: "natural", label: "Natural" },
                          { id: "hd", label: "HD Clear" },
                          { id: "deblur", label: "Deblur Max" },
                        ] as const).map((m) => {
                          const isActive = autoEnhance && enhanceMode === m.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                setEnhanceMode(m.id);
                                setAutoEnhance(true);
                              }}
                              className={`py-1.5 px-1.5 rounded-lg border text-[10px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                                isActive
                                  ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                                  : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950 text-slate-600 dark:text-zinc-400 hover:border-slate-300 dark:hover:border-zinc-700"
                              }`}
                            >
                              {m.label}
                            </button>
                          );
                        })}
                      </div>

                      {/* Enhance Strength Slider */}
                      <div className="space-y-0.5">
                        <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                          <span>Clarity &amp; Deblur / स्पष्टता</span>
                          <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                            {enhanceStrength}%
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setAutoEnhance(true);
                              setEnhanceStrength((prev) => Math.max(20, prev - 10));
                            }}
                            className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                          >
                            <Minus className="w-2.5 h-2.5" />
                          </button>
                          <input
                            type="range"
                            min="20"
                            max="100"
                            step="5"
                            value={enhanceStrength}
                            onChange={(e) => {
                              setAutoEnhance(true);
                              setEnhanceStrength(parseInt(e.target.value, 10));
                            }}
                            className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-600"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setAutoEnhance(true);
                              setEnhanceStrength((prev) => Math.min(100, prev + 10));
                            }}
                            className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                          >
                            <Plus className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      </div>

                      {/* 1-Click AI HD Face Super-Resolution for severely blurry/low-res ID-card crops */}
                      <button
                        type="button"
                        disabled={isAiLoading}
                        onClick={handleAiStudioEnhance}
                        className="w-full py-2 px-3 rounded-xl bg-amber-600/10 hover:bg-amber-600/20 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 border border-amber-500/40 text-amber-800 dark:text-amber-300 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                        title="Reconstruct ultra-clear HD face details on severely blurry or low-resolution ID photos"
                      >
                        {isAiLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        ) : (
                          <Wand2 className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>AI HD Face Restore / भारी ब्लर HD क्लियर करें</span>
                      </button>
                      {aiError && (
                        <p className="text-[10px] text-rose-600 dark:text-rose-400 leading-snug">
                          {aiError}
                        </p>
                      )}
                    </div>
                      </>
                    )}
                  </div>
                )}

                {/* TAB 2: SIMPLIFIED & COMPACT BACKGROUND REMOVAL (Zero Scroll + Dropdown Color Palette) */}
                {currentStep === "bg-clothes" && (() => {
                  const isQuickColor = QUICK_BG_COLORS.some(
                    (c) => c.val.toLowerCase() === backgroundColor.toLowerCase()
                  );
                  const activeExtraPreset = DROPDOWN_BG_COLORS.find(
                    (c) => c.val.toLowerCase() === backgroundColor.toLowerCase()
                  );
                  const isExtraOrCustomActive = isBgRemoved && !isQuickColor;

                  const selectBackdropColor = (val: string) => {
                    setBackgroundColor(val);
                    if (!isBgRemoved || !maskCanvasRef.current || bgMethod === "none" || bgMethod === "ai") {
                      runAutoSegmentSubject();
                    } else {
                      setIsBgRemoved(true);
                    }
                  };

                  const resetBgEdits = () => {
                    maskCanvasRef.current = null;
                    shieldCanvasRef.current = null;
                    neuralMatteCacheRef.current = null;
                    segmentRequestIdRef.current++;
                    maskUndoStack.current = [];
                    maskRedoStack.current = [];
                    lastBgActionRef.current = null;
                    lastMagicClickPos.current = null;
                    setIsAutoSegmenting(false);
                    setCanUndo(false);
                    setCanRedo(false);
                    setIsBgRemoved(false);
                    setBgMethod("none");
                    setEdgeTrimPx(0);
                    setEdgeDefringe(1.5);
                    setFeatherAmount(1.2);
                    setStudioShadow(false);
                    setShowShieldOverlay(false);
                    setAiError(null);
                  };

                  return (
                    <div className="space-y-2.5">
                      {/* 1. Backdrop Color Row + Dropdown Palette at End */}
                      <div className="space-y-1.5 relative" ref={bgColorDropdownRef}>
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
                            Backdrop Color / बैकग्राउंड रंग
                          </span>
                          {isBgRemoved && (
                            <button
                              type="button"
                              onClick={resetBgEdits}
                              className="text-[10px] font-semibold text-slate-500 hover:text-amber-600 dark:text-zinc-400 dark:hover:text-amber-400 flex items-center gap-1 cursor-pointer transition-colors"
                              title="Restore original photo background"
                            >
                              <RotateCcw className="w-2.5 h-2.5" /> Reset BG
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-5 gap-1">
                          {QUICK_BG_COLORS.map((col) => {
                            const active =
                              backgroundColor.toLowerCase() === col.val.toLowerCase() && isBgRemoved;
                            return (
                              <button
                                key={col.val}
                                type="button"
                                onClick={() => {
                                  selectBackdropColor(col.val);
                                  setBgColorDropdownOpen(false);
                                }}
                                title={col.label}
                                className={`py-1.5 px-1 rounded-lg border text-[10px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                                  active
                                    ? "border-amber-600 text-amber-700 dark:text-amber-400 bg-amber-50/70 dark:bg-amber-950/30"
                                    : "border-slate-200 dark:border-zinc-800 bg-slate-50/40 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                                }`}
                              >
                                {col.val === "transparent" ? (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                    style={{
                                      backgroundImage:
                                        "linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)",
                                      backgroundSize: "6px 6px",
                                      backgroundPosition: "0 0, 0 3px, 3px -3px, -3px 0",
                                      backgroundColor: "#ffffff",
                                    }}
                                  />
                                ) : (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                    style={{ backgroundColor: col.swatch }}
                                  />
                                )}
                                <span className="truncate">{col.label}</span>
                              </button>
                            );
                          })}

                          {/* Last Slot: Dropdown Color List Button */}
                          <button
                            type="button"
                            onClick={() => setBgColorDropdownOpen((prev) => !prev)}
                            title="More background colors & custom color picker"
                            className={`py-1.5 px-1 rounded-lg border text-[10px] font-semibold flex items-center justify-center gap-0.5 transition-colors cursor-pointer whitespace-nowrap ${
                              isExtraOrCustomActive || bgColorDropdownOpen
                                ? "border-amber-600 text-amber-700 dark:text-amber-400 bg-amber-50/70 dark:bg-amber-950/30"
                                : "border-slate-200 dark:border-zinc-800 bg-slate-50/40 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                            }`}
                          >
                            {isExtraOrCustomActive ? (
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                style={{ backgroundColor }}
                              />
                            ) : (
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                style={{
                                  background:
                                    "conic-gradient(#ef4444, #f59e0b, #10b981, #3b82f6, #8b5cf6, #ef4444)",
                                }}
                              />
                            )}
                            <span className="truncate">
                              {isExtraOrCustomActive
                                ? activeExtraPreset
                                  ? activeExtraPreset.label.split(" ")[0]
                                  : "Custom"
                                : "More"}
                            </span>
                            <ChevronDown
                              className={`w-2.5 h-2.5 shrink-0 transition-transform ${
                                bgColorDropdownOpen ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                        </div>

                        {/* Floating Dropdown Color Palette + Custom Picker */}
                        {bgColorDropdownOpen && (
                          <div className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-2xl p-2.5 space-y-2">
                            <div className="flex items-center justify-between pb-1 border-b border-slate-100 dark:border-zinc-800">
                              <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-200">
                                More Colors / और बैकग्राउंड रंग
                              </span>
                              <button
                                type="button"
                                onClick={() => setBgColorDropdownOpen(false)}
                                className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="grid grid-cols-2 gap-1 max-h-[210px] overflow-y-auto pr-0.5">
                              {DROPDOWN_BG_COLORS.map((col) => {
                                const active =
                                  backgroundColor.toLowerCase() === col.val.toLowerCase() &&
                                  isBgRemoved;
                                return (
                                  <button
                                    key={col.val}
                                    type="button"
                                    onClick={() => {
                                      selectBackdropColor(col.val);
                                      setBgColorDropdownOpen(false);
                                    }}
                                    className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
                                      active
                                        ? "border-amber-600 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 font-semibold"
                                        : "border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                                    }`}
                                  >
                                    <span className="flex items-center gap-1.5 min-w-0">
                                      <span
                                        className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                        style={{ backgroundColor: col.val }}
                                      />
                                      <span className="truncate">{col.label}</span>
                                    </span>
                                    {active && <Check className="w-3 h-3 text-amber-600 shrink-0" />}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Custom Hex Color Picker */}
                            <label className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-zinc-800 cursor-pointer">
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                                Custom Color / मनपसंद रंग:
                              </span>
                              <span className="flex items-center gap-1.5">
                                <span className="font-mono text-[10px] uppercase text-slate-500 dark:text-zinc-400">
                                  {backgroundColor === "transparent" ? "TRANSP" : backgroundColor}
                                </span>
                                <input
                                  type="color"
                                  value={backgroundColor === "transparent" ? "#2563eb" : backgroundColor}
                                  onChange={(e) => selectBackdropColor(e.target.value)}
                                  className="w-7 h-6 rounded border border-slate-300 dark:border-zinc-700 bg-transparent cursor-pointer p-0"
                                />
                              </span>
                            </label>
                          </div>
                        )}
                      </div>

                      {/* 2. 1-Click Auto Remove Row */}
                      <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                        <button
                          type="button"
                          onClick={() => runAutoSegmentSubject(true)}
                          disabled={isAutoSegmenting || isAiLoading}
                          className="py-2 px-2 bg-amber-700 hover:bg-amber-700 text-white rounded-lg text-[11px] font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-60"
                        >
                          {isAutoSegmenting ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                              <span>Removing BG...</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3.5 h-3.5 shrink-0" />
                              <span>Auto-Remove BG</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={handleAiBackgroundRemove}
                          disabled={isAiLoading}
                          className="py-2 px-2 border border-purple-300/70 dark:border-purple-800/70 bg-purple-50/60 hover:bg-purple-100/70 dark:bg-purple-950/30 dark:hover:bg-purple-950/50 text-purple-700 dark:text-purple-300 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <Wand2 className="w-3.5 h-3.5 shrink-0" />
                          <span>AI HD Remove</span>
                        </button>
                      </div>

                      {/* 3. Simplified Core Touch-Up Tools (2x2 Grid) */}
                      <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
                            Manual Touch-Up / मैन्युअल सुधार
                          </span>
                          <button
                            type="button"
                            onClick={togglePreviewMatte}
                            aria-pressed={previewMatte}
                            title="Display subject in high-contrast black & white alpha matte for precise edge touch-ups (Shortcut: M)"
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                              previewMatte
                                ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950 shadow-xs"
                                : "bg-white hover:bg-slate-100 border-slate-200 text-slate-700 dark:bg-zinc-950 dark:hover:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-300"
                            }`}
                          >
                            <Contrast className="w-3 h-3 shrink-0" />
                            <span>Preview Matte</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          {[
                            { id: "magic-wand", label: "Magic Click", icon: Sparkles },
                            { id: "global-eraser", label: "Wipe Color", icon: Grid },
                            { id: "brush-erase", label: "Erase Brush", icon: Eraser },
                            { id: "brush-restore", label: "Restore Brush", icon: Paintbrush },
                          ].map((tool) => {
                            const ToolIcon = tool.icon;
                            const isActive = bgMethod === "canvas" && bgTool === tool.id;
                            return (
                              <button
                                key={tool.id}
                                type="button"
                                onClick={() => {
                                  setBgMethod("canvas");
                                  setIsBgRemoved(true);
                                  setBgTool(tool.id as any);
                                }}
                                className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                                  isActive
                                    ? "bg-amber-600 border-amber-600 text-white"
                                    : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                                }`}
                              >
                                <ToolIcon className="w-3 h-3 shrink-0" />
                                <span className="truncate">{tool.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* 4. Compact 1-Row Face Shield Bar */}
                      <div className="p-2 rounded-xl bg-slate-50/70 dark:bg-zinc-950 border border-slate-200/80 dark:border-zinc-800 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-semibold text-slate-600 dark:text-zinc-400 flex items-center gap-1">
                            <Shield className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            Face Shield (चेहरा सुरक्षित करें)
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setShowShieldOverlay((prev) => !prev);
                              setTimeout(renderEditorCanvas, 10);
                            }}
                            className={`text-[10px] font-semibold flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                              showShieldOverlay
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                                : "text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200"
                            }`}
                          >
                            {showShieldOverlay ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                            <span>{showShieldOverlay ? "Visible" : "Show"}</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-1">
                          <button
                            type="button"
                            onClick={runAutoProtectSubject}
                            className="py-1 px-1.5 rounded-md border border-emerald-300/70 dark:border-emerald-800/70 bg-emerald-50/60 hover:bg-emerald-100/70 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-[10px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
                          >
                            Auto Shield
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBgMethod("canvas");
                              setIsBgRemoved(true);
                              setBgTool("brush-protect");
                            }}
                            className={`py-1 px-1.5 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                              bgMethod === "canvas" && bgTool === "brush-protect"
                                ? "bg-emerald-600 border-emerald-600 text-white"
                                : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:border-slate-300"
                            }`}
                          >
                            Paint
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBgMethod("canvas");
                              setIsBgRemoved(true);
                              setBgTool("brush-unprotect");
                            }}
                            className={`py-1 px-1.5 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                              bgMethod === "canvas" && bgTool === "brush-unprotect"
                                ? "bg-red-600 border-red-600 text-white"
                                : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:border-slate-300"
                            }`}
                          >
                            Unshield
                          </button>
                        </div>
                      </div>

                      {/* 5. Compact Precision Sliders (Tolerance/Brush + Edge Defringe & Shadow + Inward Soft Edge + Border Trim) */}
                      <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                        {bgTool === "magic-wand" || bgTool === "global-eraser" ? (
                          <div className="space-y-0.5">
                            <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                              <span>Color Tolerance / संवेदनशीलता</span>
                              <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                                {tolerance}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setTolerance((prev) => Math.max(5, prev - 1))}
                                className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                              >
                                <Minus className="w-2.5 h-2.5" />
                              </button>
                              <input
                                type="range"
                                min="5"
                                max="120"
                                value={tolerance}
                                onChange={(e) => setTolerance(parseInt(e.target.value, 10))}
                                className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                              />
                              <button
                                type="button"
                                onClick={() => setTolerance((prev) => Math.min(120, prev + 1))}
                                className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                              >
                                <Plus className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                              <span>Brush Size / ब्रश आकार</span>
                              <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                                {brushSize}px
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setBrushSize((prev) => Math.max(5, prev - 5))}
                                className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                              >
                                <Minus className="w-2.5 h-2.5" />
                              </button>
                              <input
                                type="range"
                                min="5"
                                max="100"
                                value={brushSize}
                                onChange={(e) => setBrushSize(parseInt(e.target.value, 10))}
                                className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                              />
                              <button
                                type="button"
                                onClick={() => setBrushSize((prev) => Math.min(100, prev + 5))}
                                className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                              >
                                <Plus className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Edge Defringe (White-Halo & Spill Removal) + Inline Studio Shadow Toggle */}
                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                            <span className="truncate">
                              Edge Defringe{" "}
                              <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                {edgeDefringe.toFixed(1)}px
                              </span>
                            </span>
                            <label
                              className="flex items-center gap-1 text-[10px] font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer select-none whitespace-nowrap"
                              title="Add subtle DSLR studio backdrop depth shadow behind subject"
                            >
                              <input
                                type="checkbox"
                                checked={studioShadow}
                                onChange={(e) => setStudioShadow(e.target.checked)}
                                className="w-3 h-3 rounded accent-amber-600 cursor-pointer"
                              />
                              <span>Studio Shadow</span>
                            </label>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setEdgeDefringe((prev) => parseFloat(Math.max(0, prev - 0.5).toFixed(1)))
                              }
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                            <input
                              type="range"
                              min="0"
                              max="6"
                              step="0.5"
                              value={edgeDefringe}
                              onChange={(e) => setEdgeDefringe(parseFloat(e.target.value))}
                              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-600"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setEdgeDefringe((prev) => parseFloat(Math.min(6, prev + 0.5).toFixed(1)))
                              }
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>

                        {/* Strictly Inward Soft Edge (Zero White Halo!) */}
                        <div className="space-y-0.5">
                          <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                            <span>Soft Edge / किनारा सॉफ्ट</span>
                            <span className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                              {featherAmount.toFixed(1)}px
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setFeatherAmount((prev) => parseFloat(Math.max(0, prev - 0.2).toFixed(1)))
                              }
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                            <input
                              type="range"
                              min="0"
                              max="6"
                              step="0.2"
                              value={featherAmount}
                              onChange={(e) => setFeatherAmount(parseFloat(e.target.value))}
                              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setFeatherAmount((prev) => parseFloat(Math.min(6, prev + 0.2).toFixed(1)))
                              }
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>

                        {/* Scan Border Trim + 1-Click Clean Lines */}
                        <div className="space-y-0.5 pt-1.5 border-t border-slate-100 dark:border-zinc-800">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                              Border Line Trim{" "}
                              <span className="font-mono tabular-nums font-bold text-sky-600 dark:text-sky-400">
                                {edgeTrimPx}px
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={runCleanScanBorders}
                              className="px-2 py-0.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                            >
                              <Scissors className="w-2.5 h-2.5" /> Clean Lines
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEdgeTrimPx((prev) => Math.max(0, prev - 2))}
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                            <input
                              type="range"
                              min="0"
                              max="24"
                              step="1"
                              value={edgeTrimPx}
                              onChange={(e) => setEdgeTrimPx(parseInt(e.target.value, 10))}
                              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-sky-600"
                            />
                            <button
                              type="button"
                              onClick={() => setEdgeTrimPx((prev) => Math.min(24, prev + 2))}
                              className="w-5 h-5 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>
                        {/* Offline Formal Suit / Blazer Overlay (Men & Women) */}
                        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-1.5">
                              <Shirt className="w-3.5 h-3.5 text-amber-600" />
                              <span>Formal Suit / Blazer (Offline)</span>
                            </span>
                            {activeOutfit && (
                              <button
                                type="button"
                                onClick={() => setActiveOutfit(null)}
                                className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {FORMAL_OUTFIT_PRESETS.map((preset) => {
                              const selected = activeOutfit?.templateId === preset.id;
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  onClick={() =>
                                    setActiveOutfit((prev) =>
                                      prev?.templateId === preset.id
                                        ? null
                                        : prev
                                        ? { ...prev, templateId: preset.id }
                                        : createDefaultActiveOutfit(preset.id)
                                    )
                                  }
                                  title={preset.name}
                                  className={`px-1.5 py-1 rounded-md border text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition-colors truncate ${
                                    selected
                                      ? "border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200"
                                      : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300"
                                  }`}
                                >
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-zinc-600 shrink-0"
                                    style={{ backgroundColor: preset.swatch }}
                                  />
                                  <span className="truncate">{preset.shortName}</span>
                                </button>
                              );
                            })}
                          </div>
                          {activeOutfit && (
                            <div className="grid grid-cols-2 gap-2 pt-0.5">
                              <div className="space-y-0.5">
                                <div className="flex justify-between text-[10px] text-slate-500 dark:text-zinc-400">
                                  <span>Height / Neck</span>
                                  <span className="font-mono tabular-nums font-bold">
                                    {activeOutfit.yOffset > 0 ? `+${activeOutfit.yOffset}` : activeOutfit.yOffset}%
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min={-25}
                                  max={20}
                                  step={1}
                                  value={activeOutfit.yOffset}
                                  onChange={(e) =>
                                    setActiveOutfit((prev) =>
                                      prev ? { ...prev, yOffset: Number(e.target.value) } : prev
                                    )
                                  }
                                  className="w-full h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg accent-amber-600 cursor-pointer"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <div className="flex justify-between text-[10px] text-slate-500 dark:text-zinc-400">
                                  <span>Shoulder Width</span>
                                  <span className="font-mono tabular-nums font-bold">
                                    {Math.round(activeOutfit.scale * 100)}%
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min={0.75}
                                  max={1.35}
                                  step={0.02}
                                  value={activeOutfit.scale}
                                  onChange={(e) =>
                                    setActiveOutfit((prev) =>
                                      prev ? { ...prev, scale: Number(e.target.value) } : prev
                                    )
                                  }
                                  className="w-full h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg accent-amber-600 cursor-pointer"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {aiError && (
                        <div className="p-2 pr-6 relative bg-red-50 dark:bg-red-950/25 border border-red-200 dark:border-red-900/40 rounded-lg text-[10px] text-red-600 dark:text-red-400 font-medium leading-snug">
                          {aiError}
                          <button
                            type="button"
                            onClick={() => setAiError(null)}
                            className="absolute top-1.5 right-1.5 p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
                            title="Dismiss"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* TAB 3: COMPACT COLOR ADJUST + DOP STRIP */}
                {currentStep === "adjust" && (
                  <div className="space-y-3">
                    {/* Compact 1-Click Enhance Row (Offline HD Deblur | AI Studio Light) */}
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setAutoEnhance((prev) => !prev)}
                          className={`py-2 px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap border ${
                            autoEnhance
                              ? "bg-emerald-600 hover:bg-emerald-500 border-emerald-600 text-white"
                              : "bg-emerald-50/70 hover:bg-emerald-100/80 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50 border-emerald-300/70 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          <Sparkles className="w-3.5 h-3.5 shrink-0" />
                          <span>{autoEnhance ? "HD Enhance: ON" : "Auto HD Enhance"}</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleAiStudioEnhance}
                          disabled={isAiLoading}
                          className="py-2 px-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <Wand2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{isAiLoading ? "Enhancing..." : "AI Studio Light"}</span>
                        </button>
                      </div>
                      {aiError && (
                        <div className="p-2 pr-6 relative bg-red-50 dark:bg-red-950/25 border border-red-200 dark:border-red-900/40 rounded-lg text-[10px] text-red-600 dark:text-red-400 font-medium leading-snug">
                          {aiError}
                          <button
                            type="button"
                            onClick={() => setAiError(null)}
                            className="absolute top-1.5 right-1.5 p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
                            title="Dismiss"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>

                    <FilterControls filters={filters} onChangeFilters={setFilters} />

                    {/* Compact Official Name & Date of Photo (DOP) Strip */}
                    <div className="pt-2.5 border-t border-slate-100 dark:border-zinc-800 space-y-2">
                      <label className="flex items-center justify-between cursor-pointer select-none px-2.5 py-2 bg-slate-50 dark:bg-zinc-950 rounded-xl border border-slate-200 dark:border-zinc-800">
                        <span className="text-[11px] font-semibold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-amber-600" />
                          Name &amp; Date Strip (SSC / UPSC)
                        </span>
                        <input
                          type="checkbox"
                          checked={nameDateStrip.enabled}
                          onChange={(e) =>
                            setNameDateStrip((prev) => ({ ...prev, enabled: e.target.checked }))
                          }
                          className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer"
                        />
                      </label>

                      {nameDateStrip.enabled && (
                        <div className="space-y-2 pt-1">
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              placeholder="CANDIDATE NAME"
                              value={nameDateStrip.name}
                              onChange={(e) =>
                                setNameDateStrip((prev) => ({ ...prev, name: e.target.value }))
                              }
                              className="w-full px-2 py-1.5 border border-slate-200 dark:border-zinc-700 rounded-lg bg-slate-50 dark:bg-zinc-950 text-[11px] font-semibold uppercase text-slate-800 dark:text-zinc-100 outline-none focus:border-amber-500"
                            />
                            <input
                              type="text"
                              placeholder="DD-MM-YYYY"
                              value={nameDateStrip.date}
                              onChange={(e) =>
                                setNameDateStrip((prev) => ({ ...prev, date: e.target.value }))
                              }
                              className="w-full px-2 py-1.5 border border-slate-200 dark:border-zinc-700 rounded-lg bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono font-bold text-slate-800 dark:text-zinc-100 outline-none focus:border-amber-500"
                            />
                          </div>
                          <div className="flex items-center justify-between">
                            <label className="flex items-center gap-1.5 cursor-pointer select-none text-[10px] font-medium text-slate-600 dark:text-zinc-400">
                              <input
                                type="checkbox"
                                checked={nameDateStrip.showDatePrefix}
                                onChange={(e) =>
                                  setNameDateStrip((prev) => ({
                                    ...prev,
                                    showDatePrefix: e.target.checked,
                                  }))
                                }
                                className="w-3 h-3 rounded accent-amber-600 cursor-pointer"
                              />
                              <span>Prefix "DOP:"</span>
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setNameDateStrip((prev) => ({ ...prev, date: getTodayDDMMYYYY() }))
                              }
                              className="text-[10px] font-semibold text-amber-600 hover:text-amber-500 cursor-pointer"
                            >
                              Use Today
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Pinned Bottom Step Navigation (Always Visible Without Scrolling) */}
              <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900 shrink-0 flex gap-2">
                {currentStep === "crop" && (
                  <button
                    type="button"
                    onClick={() => {
                      if (cropViewMode === "mouse-crop") {
                        fullCropStageRef.current?.applyCrop();
                      }
                      setCurrentStep("bg-clothes");
                    }}
                    className="w-full py-2 px-4 bg-amber-700 hover:bg-amber-700 text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <span>
                      {cropViewMode === "mouse-crop"
                        ? "Apply Crop & Continue to Background"
                        : "Continue to Background"}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}

                {currentStep === "bg-clothes" && (
                  <>
                    <button
                      type="button"
                      onClick={() => setCurrentStep("crop")}
                      className="flex-1 py-2 px-3 border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1 text-slate-700 dark:text-zinc-300"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" /> Back
                    </button>
                    <button
                      type="button"
                      onClick={() => setCurrentStep("adjust")}
                      className="flex-1 py-2 px-3 bg-amber-700 hover:bg-amber-700 text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer transition-colors"
                    >
                      <span>Color Adjust</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}

                {currentStep === "adjust" && (
                  <>
                    <button
                      type="button"
                      onClick={() => setCurrentStep("bg-clothes")}
                      className="flex-1 py-2 px-3 border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1 text-slate-700 dark:text-zinc-300"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" /> Back
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        renderEditorCanvas();
                        const dataUrl = getEditorCanvasDataUrl();
                        setFinalProcessedImage(dataUrl);
                        setCurrentStep("print");
                      }}
                      className="flex-1 py-2 px-3 bg-amber-700 hover:bg-amber-700 text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer transition-colors"
                    >
                      <span>Print Sheet</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* RIGHT DOMINANT CANVAS STAGE (Pinned on top on mobile so photo NEVER scrolls out of view) */}
            <div className="order-1 md:order-2 flex-1 min-w-0 min-h-0 h-full flex flex-col">
              {/* Steps 1-3 Interactive Photo Canvas Stage */}
              <div
                className={`${
                  currentStep === "print" ? "hidden" : "flex"
                } flex-1 min-h-0 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex-col`}
              >
                {/* Stage Top Header */}
                <div className="px-4 py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap justify-between items-center gap-2 shrink-0 min-h-[44px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-bold text-slate-900 dark:text-zinc-100 whitespace-nowrap">
                      {currentStep === "crop"
                        ? "Crop & Straighten"
                        : currentStep === "bg-clothes"
                        ? "Background Removal"
                        : "Color, Lighting & DOP Label"}
                    </span>
                    <span className="hidden sm:inline text-slate-300 dark:text-zinc-700" aria-hidden="true">
                      ·
                    </span>
                    <span className="hidden sm:inline text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                      {activeToolHint}
                    </span>
                    {originalUploadedImage && imageBase64 !== originalUploadedImage && (
                      <button
                        type="button"
                        onClick={revertToOriginalImage}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-[10px] font-semibold text-slate-700 dark:text-zinc-300 cursor-pointer transition-colors shrink-0"
                        title="Revert AI edits back to original uploaded photo"
                      >
                        <Undo2 className="w-3 h-3" /> Revert Original
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {currentStep === "crop" && (
                      <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
                        <button
                          type="button"
                          onClick={() => setCropViewMode("mouse-crop")}
                          className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                            cropViewMode === "mouse-crop"
                              ? "bg-amber-700 text-white"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                          }`}
                        >
                          <Crop className="w-3 h-3" />
                          <span>Full Image Crop</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setCropViewMode("passport-frame")}
                          className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                            cropViewMode === "passport-frame"
                              ? "bg-amber-700 text-white"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                          }`}
                        >
                          <ScanFace className="w-3 h-3" />
                          <span>Passport Frame</span>
                        </button>
                      </div>
                    )}
                    {currentStep === "bg-clothes" && previewMatte && (
                      <button
                        type="button"
                        onClick={togglePreviewMatte}
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-[10px] font-bold tracking-wide cursor-pointer hover:opacity-90 transition-opacity"
                        title="Click or press M to exit Matte Preview"
                      >
                        <Contrast className="w-3 h-3" />
                        <span>MATTE ON</span>
                        <X className="w-3 h-3 opacity-75" />
                      </button>
                    )}
                    <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-500 dark:text-zinc-400 whitespace-nowrap">
                      {selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm} ×{" "}
                      {selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm} mm
                    </span>
                  </div>
                </div>

                {/* Large Studio Drafting-Mat Canvas Viewport */}
                <div className="flex-1 min-h-[220px] flex items-center justify-center p-2.5 sm:p-4 bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] overflow-hidden relative">
                  {/* Full-Image Interactive Mouse Cropper Stage (lazy-loaded) */}
                  {currentStep === "crop" &&
                    cropViewMode === "mouse-crop" &&
                    (originalUploadedImage || imageBase64) && (
                      <Suspense
                        fallback={
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-zinc-400">
                            <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                            <span>Loading Mouse Cropper...</span>
                          </div>
                        }
                      >
                        <FullImageCropStage
                          ref={fullCropStageRef}
                          sourceImage={originalUploadedImage || imageBase64!}
                          targetWidthMm={
                            selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm
                          }
                          targetHeightMm={
                            selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm
                          }
                          initialRect={lastFullCropRect}
                          lockAspect={fullCropLockAspect}
                          onLockAspectChange={setFullCropLockAspect}
                          rotation90={fullCropRotation90}
                          onRotation90Change={setFullCropRotation90}
                          showGuides={showArGuides}
                          onRectChange={setLastFullCropRect}
                          onApplyCrop={handleApplyFullImageCrop}
                          onSwitchToFrame={() => setCropViewMode("passport-frame")}
                        />
                      </Suspense>
                    )}

                  {/* Interactive Editor Canvas Frame (kept mounted so canvas/mask refs stay valid) */}
                  <div
                    className={`${
                      currentStep === "crop" && cropViewMode === "mouse-crop" ? "hidden" : "flex"
                    } relative border-[5px] border-white dark:border-zinc-800 shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] rounded-xl overflow-hidden items-center justify-center select-none max-w-full max-h-full shrink-0 transition-all duration-200 ${
                      showBeforeAfter
                        ? "cursor-ew-resize"
                        : currentStep === "crop"
                        ? "cursor-grab active:cursor-grabbing"
                        : "cursor-crosshair"
                    }`}
                    style={{
                      backgroundImage:
                        backgroundColor === "transparent"
                          ? "linear-gradient(45deg, #f3f4f6 25%, transparent 25%), linear-gradient(-45deg, #f3f4f6 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f3f4f6 75%), linear-gradient(-45deg, transparent 75%, #f3f4f6 75%)"
                          : "none",
                      backgroundSize: "12px 12px",
                      backgroundPosition: "0 0, 0 6px, 6px -6px, -6px 0px",
                      backgroundColor: backgroundColor === "transparent" ? "#ffffff" : "transparent",
                    }}
                  >
                    <canvas
                      ref={editorCanvasRef}
                      onMouseDown={handleCanvasMouseDown}
                      onMouseMove={handleCanvasMouseMove}
                      onMouseUp={handleCanvasMouseUp}
                      onMouseLeave={handleCanvasMouseUp}
                      onTouchStart={handleCanvasTouchStart}
                      onTouchMove={handleCanvasTouchMove}
                      onTouchEnd={handleCanvasTouchEnd}
                      className="max-h-full md:max-h-[calc(100dvh-175px)] min-h-0 md:min-h-[190px] h-full w-auto max-w-full block touch-none"
                    />

                    {/* Interactive Pixel-Aligned Before / After Split Comparison Overlay */}
                    {showBeforeAfter && originalUploadedImage && (
                      <div className="absolute inset-0 z-25 select-none">
                        <canvas
                          ref={beforeCanvasRef}
                          className="absolute inset-0 w-full h-full pointer-events-none block"
                          style={{ clipPath: `inset(0 ${100 - compareSplitPct}% 0 0)` }}
                        />
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.6)] pointer-events-none"
                          style={{ left: `${compareSplitPct}%` }}
                        >
                          <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-7 h-7 rounded-full bg-white text-zinc-900 shadow-lg border border-gray-200 flex items-center justify-center">
                            <Columns2 className="w-3.5 h-3.5" />
                          </div>
                        </div>
                        <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 text-white text-[9px] font-bold tracking-wider uppercase pointer-events-none">
                          Before
                        </span>
                        <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-amber-600/90 text-white text-[9px] font-bold tracking-wider uppercase pointer-events-none">
                          After
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={compareSplitPct}
                          onChange={(e) => setCompareSplitPct(parseInt(e.target.value, 10))}
                          aria-label="Before and After comparison slider"
                          className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-30"
                        />
                      </div>
                    )}

                    {/* Floating brush cursor preview */}
                    {!showBeforeAfter &&
                      currentStep === "bg-clothes" &&
                      bgMethod === "canvas" &&
                      brushCursor &&
                      (bgTool === "brush-erase" ||
                        bgTool === "brush-restore" ||
                        bgTool === "brush-protect" ||
                        bgTool === "brush-unprotect") && (
                        <div
                          className="absolute rounded-full border border-dashed pointer-events-none z-30"
                          style={{
                            left: brushCursor.x,
                            top: brushCursor.y,
                            width: `${
                              editorCanvasRef.current
                                ? brushSize *
                                  (editorCanvasRef.current.getBoundingClientRect().width /
                                    editorCanvasRef.current.width)
                                : brushSize
                            }px`,
                            height: `${
                              editorCanvasRef.current
                                ? brushSize *
                                  (editorCanvasRef.current.getBoundingClientRect().width /
                                    editorCanvasRef.current.width)
                                : brushSize
                            }px`,
                            transform: "translate(-50%, -50%)",
                            borderColor:
                              bgTool === "brush-protect"
                                ? "#10b981"
                                : bgTool === "brush-unprotect"
                                ? "#ef4444"
                                : bgTool === "brush-restore"
                                ? "#3b82f6"
                                : "#ef4444",
                            boxShadow:
                              "0 0 0 1px rgba(0,0,0,0.45), inset 0 0 0 1px rgba(255,255,255,0.65)",
                            backgroundColor:
                              bgTool === "brush-protect"
                                ? "rgba(16,185,129,0.15)"
                                : bgTool === "brush-unprotect"
                                ? "rgba(239,68,68,0.15)"
                                : bgTool === "brush-restore"
                                ? "rgba(59,130,246,0.15)"
                                : "rgba(239,68,68,0.15)",
                          }}
                        />
                      )}

                    {/* AI Loading State Overlay */}
                    {isAiLoading && (
                      <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center text-center p-4 backdrop-blur-xs z-30">
                        <div className="relative mb-3">
                          <div className="w-12 h-12 border-4 border-purple-500/20 border-t-purple-500 rounded-full animate-spin" />
                          <Sparkles className="w-5 h-5 text-purple-400 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                        </div>
                        <span className="text-white text-xs font-bold uppercase tracking-wider">
                          {aiActionLabel}
                        </span>
                        <span className="text-zinc-300 text-[10px] max-w-xs mt-1 leading-normal">
                          Processing studio image on server. Usually completes in 10–15 seconds.
                        </span>
                      </div>
                    )}

                    {/* Local Neural Multi-Background Cutout Overlay */}
                    {isAutoSegmenting && !isAiLoading && (
                      <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center text-center p-4 backdrop-blur-[2px] z-30">
                        <div className="relative mb-2.5">
                          <div className="w-11 h-11 border-4 border-amber-500/25 border-t-amber-500 rounded-full animate-spin" />
                          <Sparkles className="w-4 h-4 text-amber-400 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                        </div>
                        <span className="text-white text-xs font-bold uppercase tracking-wider">
                          Smart Subject Cutout
                        </span>
                        <span className="text-zinc-300 text-[10px] max-w-xs mt-1 leading-normal">
                          Detecting person &amp; removing multi-color background locally...
                        </span>
                      </div>
                    )}

                    {/* AR guidelines overlay */}
                    {!showBeforeAfter && !(previewMatte && currentStep === "bg-clothes") && showArGuides && (currentStep === "crop" || currentStep === "bg-clothes") && (
                      <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center select-none">
                        <div className="absolute top-3.5 left-3.5 w-5 h-5 border-t-2 border-l-2 border-amber-400/70" />
                        <div className="absolute top-3.5 right-3.5 w-5 h-5 border-t-2 border-r-2 border-amber-400/70" />
                        <div className="absolute bottom-3.5 left-3.5 w-5 h-5 border-b-2 border-l-2 border-amber-400/70" />
                        <div className="absolute bottom-3.5 right-3.5 w-5 h-5 border-b-2 border-r-2 border-amber-400/70" />

                        <div className="absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-black/80 px-2.5 py-0.5 rounded-md border border-amber-400/40 text-[9px] font-mono font-bold tracking-wider text-amber-400 shadow-md whitespace-nowrap">
                          <span>PASSPORT ALIGNMENT GUIDE</span>
                        </div>

                        <div className="w-[66%] h-[78%] border border-dashed border-amber-400/60 rounded-[50%/60%_60%_40%_40%] relative flex flex-col items-center justify-center">
                          <div className="absolute left-[33.33%] top-0 bottom-0 border-l border-dashed border-amber-400/20" />
                          <div className="absolute left-[50%] top-0 bottom-0 border-l border-dotted border-amber-400/45" />
                          <div className="absolute left-[66.67%] top-0 bottom-0 border-l border-dashed border-amber-400/20" />

                          <div className="absolute top-[33.33%] left-0 right-0 border-t-2 border-amber-400/80 flex justify-between px-2.5">
                            <span className="text-[7px] font-mono text-amber-400 bg-black/75 px-1 rounded-sm border border-amber-400/20 -translate-y-1/2 font-extrabold uppercase tracking-wider">
                              EYE LEVEL (1/3)
                            </span>
                            <span className="text-[7px] font-mono text-amber-400 bg-black/75 px-1 rounded-sm border border-amber-400/20 -translate-y-1/2 font-extrabold">
                              33.3%
                            </span>
                          </div>

                          <div className="absolute top-[66.67%] left-0 right-0 border-t-2 border-amber-400/80 flex justify-between px-2.5">
                            <span className="text-[7px] font-mono text-amber-400 bg-black/75 px-1 rounded-sm border border-amber-400/20 -translate-y-1/2 font-extrabold uppercase tracking-wider">
                              CHIN (2/3)
                            </span>
                            <span className="text-[7px] font-mono text-amber-400 bg-black/75 px-1 rounded-sm border border-amber-400/20 -translate-y-1/2 font-extrabold">
                              66.7%
                            </span>
                          </div>

                          <div className="absolute top-[33.33%] bottom-[33.33%] left-0 right-0 bg-emerald-500/10 dark:bg-emerald-500/5 border-y border-dashed border-emerald-400/50 flex items-center justify-center">
                            <div className="bg-black/85 text-emerald-400 text-[8px] font-extrabold tracking-widest uppercase px-2 py-0.5 rounded-sm border border-emerald-400/30 shadow-sm">
                              FACE ZONE
                            </div>
                          </div>

                          <div className="absolute top-[16%] text-[8px] font-extrabold tracking-wider text-amber-400 bg-black/75 px-2 py-0.5 rounded-sm border border-amber-400/15">
                            HEAD TOP
                          </div>

                          <div className="absolute bottom-[14%] text-[8px] font-extrabold tracking-wider text-amber-400 bg-black/75 px-2 py-0.5 rounded-sm border border-amber-400/15">
                            SHOULDERS
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Pinned Bottom Quick Controls Toolbar (hidden during Full-Image Mouse Crop which has its own toolbar) */}
                <div
                  className={`${
                    currentStep === "crop" && cropViewMode === "mouse-crop" ? "hidden" : "flex"
                  } px-2.5 sm:px-4 py-1.5 sm:py-2 bg-slate-50/80 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 shrink-0 flex-wrap items-center justify-center gap-1.5 sm:gap-2`}
                >
                  {/* ZOOM CONTROLS */}
                  <div className="flex items-center gap-1 border-r border-slate-200 dark:border-zinc-800 pr-2">
                    <button
                      type="button"
                      onClick={() => setCropScale((prev) => Math.max(30, prev - 5))}
                      className="w-7 h-7 flex items-center justify-center bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-lg text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer"
                      data-tip="Zoom Out"
                      data-tip-pos="top"
                      aria-label="Zoom Out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-600 dark:text-zinc-400 min-w-[34px] text-center">
                      {cropScale}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setCropScale((prev) => Math.min(500, prev + 5))}
                      className="w-7 h-7 flex items-center justify-center bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-lg text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer"
                      data-tip="Zoom In"
                      data-tip-pos="top"
                      aria-label="Zoom In"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* ROTATION CONTROLS */}
                  <div className="flex items-center gap-1 border-r border-slate-200 dark:border-zinc-800 pr-2">
                    <button
                      type="button"
                      onClick={() => setCropRotate((prev) => Math.max(-180, prev - 2))}
                      className="w-7 h-7 flex items-center justify-center bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-lg text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer"
                      data-tip="Rotate Left"
                      data-tip-pos="top"
                      aria-label="Rotate Left"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-600 dark:text-zinc-400 min-w-[26px] text-center">
                      {cropRotate}°
                    </span>
                    <button
                      type="button"
                      onClick={() => setCropRotate((prev) => Math.min(180, prev + 2))}
                      className="w-7 h-7 flex items-center justify-center bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-lg text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer"
                      data-tip="Rotate Right"
                      data-tip-pos="top"
                      aria-label="Rotate Right"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* UNDO / REDO */}
                  <div className="hidden sm:flex items-center gap-1 border-r border-slate-200 dark:border-zinc-800 pr-2">
                    <button
                      type="button"
                      onClick={handlePassportUndo}
                      disabled={!canPassportUndo}
                      className={`w-7 h-7 flex items-center justify-center rounded-lg border transition-colors ${
                        canPassportUndo
                          ? "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 cursor-pointer"
                          : "bg-slate-50 dark:bg-zinc-950/30 text-slate-300 dark:text-zinc-700 border-slate-100 dark:border-zinc-800/50 cursor-not-allowed"
                      }`}
                      data-tip="Undo (Ctrl+Z)"
                      data-tip-pos="top"
                      aria-label="Undo"
                    >
                      <Undo className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handlePassportRedo}
                      disabled={!canPassportRedo}
                      className={`w-7 h-7 flex items-center justify-center rounded-lg border transition-colors ${
                        canPassportRedo
                          ? "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 cursor-pointer"
                          : "bg-slate-50 dark:bg-zinc-950/30 text-slate-300 dark:text-zinc-700 border-slate-100 dark:border-zinc-800/50 cursor-not-allowed"
                      }`}
                      data-tip="Redo (Ctrl+Y)"
                      data-tip-pos="top"
                      aria-label="Redo"
                    >
                      <Redo className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* PREVIEW MATTE QUICK TOGGLE (Step 2) */}
                  {currentStep === "bg-clothes" && (
                    <button
                      type="button"
                      onClick={togglePreviewMatte}
                      aria-pressed={previewMatte}
                      className={`h-7 px-2.5 flex items-center justify-center gap-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        previewMatte
                          ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                          : "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800"
                      }`}
                      data-tip="Matte Preview (M)"
                      data-tip-pos="top"
                    >
                      <Contrast className="w-3.5 h-3.5" />
                      <span>Matte</span>
                    </button>
                  )}

                  {/* BEFORE / AFTER COMPARE */}
                  {originalUploadedImage && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !showBeforeAfter;
                        setShowBeforeAfter(next);
                        if (next) setPreviewMatte(false);
                      }}
                      className={`h-7 px-2.5 flex items-center justify-center gap-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        showBeforeAfter
                          ? "bg-amber-600 border-amber-600 text-white"
                          : "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800"
                      }`}
                      data-tip="Before / After Compare"
                      data-tip-pos="top"
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Compare</span>
                    </button>
                  )}

                  {/* GUIDELINES TOGGLE */}
                  <button
                    type="button"
                    onClick={() => setShowArGuides((prev) => !prev)}
                    className={`w-7 h-7 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                      showArGuides
                        ? "bg-amber-600 border-amber-600 text-white"
                        : "bg-white hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800"
                    }`}
                    data-tip="Face Alignment Guides"
                    data-tip-pos="top"
                    aria-label="Toggle Face Alignment Guides"
                  >
                    <Grid className="w-3.5 h-3.5" />
                  </button>

                  {/* RESET ADJUSTMENTS */}
                  <button
                    type="button"
                    onClick={() => {
                      resetEditorStates();
                    }}
                    className="w-7 h-7 flex items-center justify-center bg-red-50 hover:bg-red-100 dark:bg-red-950/20 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 border border-red-200/70 dark:border-red-900/40 rounded-lg transition-colors cursor-pointer"
                    data-tip="Reset All Adjustments"
                    data-tip-pos="top"
                    data-tip-align="right"
                    aria-label="Reset All Adjustments"
                  >
                    <RefreshCcw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Pre-load containers for active & original uploaded image elements */}
                <img
                  ref={originalImgRef}
                  src={imageBase64}
                  className="hidden"
                  alt="Active cache"
                  onLoad={renderEditorCanvas}
                />
                {originalUploadedImage && (
                  <img
                    ref={originalUploadedImgRef}
                    src={originalUploadedImage}
                    className="hidden"
                    alt="Original upload cache"
                    onLoad={() => {
                      if (showBeforeAfter) renderEditorCanvas();
                    }}
                  />
                )}
              </div>

              {/* Hidden input for "+ Edit Next" multi-photo studio upload */}
              <input
                ref={addNextPhotoInputRef}
                type="file"
                accept="image/*"
                onChange={handleAddNextPhotoFileChange}
                className="hidden"
              />

              {/* STEP 4: PRINT SET SHEET (Lazy-Loaded Zero-Scroll 2-Column Studio) */}
              {currentStep === "print" && (
                <Suspense
                  fallback={
                    <div className="flex-1 flex items-center justify-center p-10 text-xs font-semibold text-slate-500 dark:text-zinc-400 gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                      <span>Preparing 300 DPI Print Sheet Studio...</span>
                    </div>
                  }
                >
                  <PrintLayoutPreview
                    processedImage={finalProcessedImage || getEditorCanvasDataUrl()}
                    selectedSize={selectedSize}
                    customSize={customSize}
                    sheetSize={sheetSize}
                    customSheetSize={customSheetSize}
                    borderWidthPx={borderWidthPx}
                    borderColor={borderColor}
                    gapMm={gapMm}
                    showCuttingLines={showCuttingLines}
                    filters={filters}
                    cropScale={cropScale}
                    cropRotate={cropRotate}
                    cropX={cropX}
                    cropY={cropY}
                    sheetPhotos={sheetPhotos}
                    activeSheetPhotoId={activeSheetPhotoId}
                    onUpdateSheetPhotos={setSheetPhotos}
                    onSaveCurrentAndAddNext={handleSaveCurrentAndAddNext}
                    onEditSheetPhoto={handleEditSheetPhoto}
                    onRemoveSheetPhoto={handleRemoveSheetPhoto}
                    photoMetadata={uploadedMetadata}
                    onApplyOptimalSize={handleApplyOptimalPrintSize}
                    onBackToFilters={() => setCurrentStep("adjust")}
                    onBackToCrop={() => setCurrentStep("crop")}
                    dopStripEnabled={nameDateStrip.enabled}
                    onRequestEnableDopStrip={() => {
                      const today = new Date();
                      const formattedDate = `${String(today.getDate()).padStart(2, "0")}-${String(
                        today.getMonth() + 1
                      ).padStart(2, "0")}-${today.getFullYear()}`;
                      setNameDateStrip((prev) => ({
                        ...prev,
                        enabled: true,
                        date: prev.date.trim() ? prev.date : formattedDate,
                      }));
                      setCurrentStep("adjust");
                    }}
                    mobileToolsOpen={mobileToolsOpen}
                    onSetMobileToolsOpen={setMobileToolsOpen}
                    onChangeConfig={(updates) => {
                      if (updates.sheetSize) setSheetSize(updates.sheetSize);
                      if (updates.borderWidthPx !== undefined) setBorderWidthPx(updates.borderWidthPx);
                      if (updates.borderColor !== undefined) setBorderColor(updates.borderColor);
                      if (updates.gapMm !== undefined) setGapMm(updates.gapMm);
                      if (updates.showCuttingLines !== undefined) setShowCuttingLines(updates.showCuttingLines);
                      if (updates.customSheetSize) setCustomSheetSize(updates.customSheetSize);
                    }}
                  />
                </Suspense>
              )}
            </div>

            {/* NATIVE MOBILE BOTTOM APP ICON DOCK (Passport Photo Steps 1-4 + Expandable Tools Toggle — Zero Image Scrolling!) */}
            <nav
              aria-label="Passport Editor Tools"
              className="order-3 md:hidden shrink-0 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-t border-slate-200 dark:border-zinc-800 px-1 pt-1 pb-safe grid grid-cols-5 gap-0.5 rounded-t-xl"
            >
              {[
                { id: "crop" as const, label: "Crop", icon: Crop },
                { id: "bg-clothes" as const, label: "BG", icon: Layers },
                { id: "adjust" as const, label: "Color", icon: Sliders },
                { id: "print" as const, label: "Print", icon: Printer },
              ].map((step) => {
                const Icon = step.icon;
                const isActive = currentStep === step.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => {
                      if (step.id === "print") {
                        if (currentStep === "print") {
                          setMobileToolsOpen((v) => !v);
                          return;
                        }
                        renderEditorCanvas();
                        const dataUrl = getEditorCanvasDataUrl();
                        if (dataUrl) setFinalProcessedImage(dataUrl);
                        setCurrentStep("print");
                        setMobileToolsOpen(false);
                        return;
                      }
                      if (currentStep === step.id) {
                        setMobileToolsOpen((v) => !v);
                      } else {
                        setCurrentStep(step.id);
                        setMobileToolsOpen(true);
                      }
                    }}
                    className={`flex flex-col items-center justify-center py-1.5 rounded-lg transition-colors cursor-pointer ${
                      isActive
                        ? "text-amber-600 dark:text-amber-400 bg-amber-50/90 dark:bg-amber-950/40"
                        : "text-slate-500 dark:text-zinc-400"
                    }`}
                  >
                    <Icon className="w-4 h-4 mb-0.5" />
                    <span className="text-[10px] font-bold leading-none">{step.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setMobileToolsOpen((v) => !v)}
                className={`flex flex-col items-center justify-center py-1.5 rounded-lg transition-colors cursor-pointer ${
                  mobileToolsOpen
                    ? "bg-amber-700 text-white"
                    : "text-slate-600 dark:text-zinc-300 bg-slate-100/80 dark:bg-zinc-800/80"
                }`}
              >
                {mobileToolsOpen ? (
                  <ChevronDown className="w-4 h-4 mb-0.5" />
                ) : (
                  <ChevronUp className="w-4 h-4 mb-0.5" />
                )}
                <span className="text-[10px] font-bold leading-none">
                  {mobileToolsOpen ? "Hide" : "Tools"}
                </span>
              </button>
            </nav>
          </div>
        )}
        </ErrorBoundary>
      </main>

      {/* NATIVE MOBILE 5-TAB BOTTOM NAVIGATION DOCK (Home Hub & Passport Upload Screen) */}
      {(activeApp === "home" || (activeApp === "passport" && (currentStep === "upload" || !imageBase64))) && (
        <nav
          aria-label="Mobile app navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-t border-slate-200 dark:border-zinc-800 px-1.5 pt-1.5 pb-safe grid grid-cols-5 gap-1 shadow-[0_-6px_20px_rgba(0,0,0,0.08)]"
        >
          {[
            { id: "home" as const, label: "Home", icon: LayoutGrid },
            { id: "passport" as const, label: "Passport", icon: Printer },
            { id: "pdf" as const, label: "PDF", icon: FileSignature },
            { id: "id-scan" as const, label: "ID Scan", icon: CreditCard },
          ].map((item) => {
            const Icon = item.icon;
            const isActive = activeApp === item.id && !showMobileMoreSheet;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setShowMobileMoreSheet(false);
                  setActiveApp(item.id);
                }}
                className={`min-h-[46px] flex flex-col items-center justify-center py-1 rounded-xl transition-colors cursor-pointer ${
                  isActive
                    ? "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40"
                    : "text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                }`}
              >
                <Icon className="w-[18px] h-[18px] mb-0.5" />
                <span className="text-[10px] font-bold leading-none">{item.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            aria-expanded={showMobileMoreSheet}
            aria-label="More studio tools and settings"
            onClick={() => setShowMobileMoreSheet((v) => !v)}
            className={`min-h-[46px] flex flex-col items-center justify-center py-1 rounded-xl transition-colors cursor-pointer ${
              showMobileMoreSheet
                ? "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40"
                : "text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <MoreHorizontal className="w-[18px] h-[18px] mb-0.5" />
            <span className="text-[10px] font-bold leading-none">More</span>
          </button>
        </nav>
      )}

      {/* SLIDE-UP MOBILE "MORE" SHEET (AI Studio, Compressor, Reprints, Search, Theme & Shortcuts) */}
      {showMobileMoreSheet && (
        <div
          className="md:hidden fixed inset-0 z-50 flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="More Studio Tools"
        >
          <button
            type="button"
            aria-label="Close More menu"
            onClick={() => setShowMobileMoreSheet(false)}
            className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
          />
          <div className="relative z-10 bg-white dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800 rounded-t-3xl px-4 pt-2.5 pb-safe shadow-2xl max-h-[82dvh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-zinc-700 mx-auto mb-3" />
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                  More Studio Tools
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  AI Studio, Image Compressor &amp; Quick Utilities
                </p>
              </div>
              <button
                type="button"
                aria-label="Close More menu"
                onClick={() => setShowMobileMoreSheet(false)}
                className="w-9 h-9 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Primary Creative Tools Grid */}
            <div className="grid grid-cols-2 gap-2.5 mb-3">
              <button
                type="button"
                onClick={() => {
                  setShowMobileMoreSheet(false);
                  setActiveApp("image-studio");
                }}
                className="min-h-[68px] p-3 rounded-2xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/30 flex items-center gap-2.5 text-left cursor-pointer active:scale-[0.98] transition-transform"
              >
                <div className="w-10 h-10 rounded-xl bg-amber-700 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Wand2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-zinc-100 truncate">
                    AI Studio
                  </div>
                  <div className="text-[10.5px] text-slate-500 dark:text-zinc-400 truncate">
                    AI Generate &amp; Edit
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileMoreSheet(false);
                  setActiveApp("compress");
                }}
                className="min-h-[68px] p-3 rounded-2xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center gap-2.5 text-left cursor-pointer active:scale-[0.98] transition-transform"
              >
                <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Minimize2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-zinc-100 truncate">
                    Compress
                  </div>
                  <div className="text-[10.5px] text-slate-500 dark:text-zinc-400 truncate">
                    Govt KB &amp; Batch
                  </div>
                </div>
              </button>
            </div>

            {/* Studio Utilities List */}
            <div className="space-y-1.5 mb-2">
              <button
                type="button"
                onClick={() => {
                  setShowMobileMoreSheet(false);
                  setShowCommandPalette(true);
                }}
                className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Search className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>Quick Jump / Search All Tools</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>

              <button
                type="button"
                onClick={() => setShowMobileReprintsList((v) => !v)}
                className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <History className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>Quick Reprints ({mobileReprints.length})</span>
                </span>
                {showMobileReprintsList ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                )}
              </button>

              {showMobileReprintsList && (
                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-2 space-y-1.5">
                  {mobileReprints.length === 0 ? (
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 text-center py-2">
                      No recent print exports saved on this device yet.
                    </p>
                  ) : (
                    mobileReprints.map((job) => (
                      <div
                        key={job.id}
                        className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-zinc-900"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-slate-800 dark:text-zinc-200 truncate">
                            {job.title}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                            {job.subtitle}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const url = URL.createObjectURL(job.blob);
                            const link = document.createElement("a");
                            link.href = url;
                            link.download = job.filename;
                            link.click();
                            setTimeout(() => URL.revokeObjectURL(url), 5000);
                          }}
                          className="shrink-0 min-h-[36px] px-2.5 py-1 rounded-lg bg-amber-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>Save</span>
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => toggleTheme()}
                className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  {theme === "dark" ? (
                    <Sun className="w-4 h-4 text-amber-500" />
                  ) : (
                    <Moon className="w-4 h-4 text-slate-600" />
                  )}
                  <span>
                    Appearance: {theme === "dark" ? "Dark Mode" : "Light Mode"}
                  </span>
                </span>
                <span className="text-[10.5px] font-bold text-amber-600 dark:text-amber-400">
                  Switch
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileMoreSheet(false);
                  setShowShortcutHelp(true);
                }}
                className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Keyboard className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>Keyboard Shortcuts &amp; Tips</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer shown only outside active full-viewport studio workbenches */}
      {!isCompactStudioActive && (
        <footer className="hidden md:block bg-white dark:bg-zinc-900 border-t border-slate-200/70 dark:border-zinc-800 py-4 mt-6 text-center text-xs text-slate-500 dark:text-zinc-400">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-1">
            <p className="font-semibold text-slate-600 dark:text-zinc-400">
              Passport Photo Maker · High-Resolution 300 DPI Printing &amp; Secure PDF Suite
            </p>
            <p className="max-w-2xl mx-auto text-[11px] leading-relaxed">
              All facial editing, HD deblurring, background masking, and PDF signing are processed privately on your device.
            </p>
          </div>
        </footer>
      )}

      {/* MODAL: LIVE STUDIO CAMERA CAPTURE */}
      {showCamera && (
        <CameraCapture
          onCapture={(base64) => {
            initializeSingleSheetPhoto(base64);
            setImageBase64(base64);
            setOriginalUploadedImage(base64);
            extractMetadataForDataUrl(
              base64,
              "studio-camera-capture.png",
              "Captured from live studio webcam (no camera EXIF embedded)."
            );
            resetEditorStates();
            setCurrentStep("crop");
          }}
          onClose={() => setShowCamera(false)}
        />
      )}

      {/* MODAL: OPERATOR KEYBOARD SHORTCUTS CHEATSHEET (?) */}
      {showShortcutHelp && (
        <ShortcutHelpModal
          open={showShortcutHelp}
          onClose={() => setShowShortcutHelp(false)}
        />
      )}

      {/* MODAL: DESKTOP QUICK COMMAND PALETTE & TOOL SWITCHER (Ctrl+K) */}
      <CommandPaletteModal
        open={showCommandPalette}
        activeApp={activeApp}
        theme={theme}
        onClose={() => setShowCommandPalette(false)}
        onLaunch={handleHomeLaunch}
        onGoHome={() => setActiveApp("home")}
        onToggleTheme={toggleTheme}
        onOpenShortcuts={() => setShowShortcutHelp(true)}
      />
    </div>
  );
}

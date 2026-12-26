import React, { useState, useRef, useEffect } from "react";
import {
  PASSPORT_SIZES,
  SHEET_SIZES,
  PassportSize,
  SheetSize,
  PhotoFilters,
  NameDateStripConfig,
  SheetPhotoItem,
  ManualSizePreset,
} from "../types";
import type {
  FullImageCropStageHandle,
  NormalizedCropRect,
} from "../components/FullImageCropStage";
import type { PdfToolkitTool } from "../components/PdfToolkit";
import type { StudioLaunchTarget } from "../components/StudioHomeHub";
import {
  QUICK_BG_COLORS,
  DROPDOWN_BG_COLORS,
  DEFAULT_BG_COLOR,
  DEFAULT_BORDER_COLOR,
  DEFAULT_BORDER_WIDTH_PX,
  DEFAULT_SHEET_GAP_MM,
  DEFAULT_CUT_LINE_COLOR,
  DEFAULT_CUT_LINE_THICKNESS_PX,
  DEFAULT_CUT_LINE_STYLE,
  type CutLineStyle,
  getTodayDDMMYYYY,
  type PassportDraftPayload,
  type SerializedSheetPhotoDraft,
} from "../constants/passportStudio";
import {
  DEFAULT_SAFE_CUT_MARGIN_MM,
  getDefaultSheetCopies,
  type A6PhotoLayoutMode,
} from "../utils/passportSheetLayout";
import {
  loadImageElement,
  replaceStudioBackgroundWithCutout,
} from "../utils/autoBackground";
import { useTheme } from "./useTheme";
import {
  applySmartBoundaryMatting,
  refineCutoutAndDecontaminate,
} from "../utils/edgeMatting";
import {
  applyOfflineStudioEnhance,
  OfflineEnhanceMode,
} from "../utils/imageEnhance";
import {
  computeTargetPrintDimensions,
  enhanceDataUrlWithAutoHd,
  type AutoHdTier,
} from "../utils/autoHdEnhance";
import {
  segmentPortraitNeural,
  writeNeuralMatteToMaskPixels,
} from "../utils/neuralSegmentation";
import {
  ImageExifMetadata,
  extractImageMetadataFromBlob,
  extractImageMetadataFromDataUrl,
} from "../utils/exifMetadata";
import {
  buildAiFallbackNotice,
  classifyAiFailure,
} from "../utils/aiFallback";
import {
  DraftSummary,
  LocalReprintJob,
  MAX_REPRINT_JOBS,
  listSavedDraftSummaries,
  listReprintJobs,
  saveWorkspaceDraft,
  clearWorkspaceDraft,
  filterUndismissedDrafts,
  getDraftWriteToken,
  DRAFT_WIPE_EVENT,
  REPRINT_SYNC_EVENT,
  DISMISSED_DRAFTS_STORAGE_KEY,
} from "../utils/draftStorage";
import { urlOrDataToBlob } from "../utils/blobMemoryPool";
import { useStudioShortcuts } from "../utils/useStudioShortcuts";
import {
  useRegisterStudioHistory,
  useStudioHistoryState,
} from "../utils/studioUndoBus";

/**
 * Cover-fit base draw dimensions for the target passport frame so changing
 * to a narrower or wider custom size (e.g., 27×40 mm) always fills the border
 * edge-to-edge without white letterbox bars at default 100% zoom.
 */
function computeCoverBaseDimensions(
  imgW: number,
  imgH: number,
  boxW: number,
  boxH: number
): { baseWidth: number; baseHeight: number } {
  const safeImgW = Math.max(1, imgW);
  const safeImgH = Math.max(1, imgH);
  const safeBoxW = Math.max(1, boxW);
  const safeBoxH = Math.max(1, boxH);
  const imgRatio = safeImgW / safeImgH;
  const boxRatio = safeBoxW / safeBoxH;
  if (imgRatio > boxRatio) {
    return { baseWidth: safeBoxH * imgRatio, baseHeight: safeBoxH };
  }
  return { baseWidth: safeBoxW, baseHeight: safeBoxW / imgRatio };
}

export function usePassportStudioController() {
  const { theme, toggleTheme } = useTheme();

  // Always start uploads in Free Crop (unlocked rectangle) so any photo framing works
  // immediately; users can click the size-ratio Lock button anytime.
  const defaultFullCropLockAspect = () => false;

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

  const isPopstateNavRef = useRef(false);

  useEffect(() => {
    setShowMobileMoreSheet(false);
    setShowMobileReprintsList(false);

    if (typeof window === "undefined") return;

    const PAGE_TITLES: Record<typeof activeApp, string> = {
      home: "Sunil Xerox Studio — Photo, PDF & ID Print Studio",
      passport: "Passport Photo Maker — Sunil Xerox Studio",
      "image-studio": "AI Image Studio — Sunil Xerox Studio",
      pdf: "Complete PDF Suite — Sunil Xerox Studio",
      "id-scan": "ID Card & Document Scanner — Sunil Xerox Studio",
      compress: "Image Compressor (MB to KB) — Sunil Xerox Studio",
    };
    document.title = PAGE_TITLES[activeApp];

    if (isPopstateNavRef.current) {
      isPopstateNavRef.current = false;
      return;
    }

    try {
      const url = new URL(window.location.href);
      const currentParam = url.searchParams.get("tool");
      if (activeApp === "home") {
        if (currentParam !== null) {
          url.searchParams.delete("tool");
          window.history.pushState({ tool: "home" }, "", url.pathname + url.search + url.hash);
        }
      } else if (currentParam !== activeApp) {
        url.searchParams.set("tool", activeApp);
        window.history.pushState({ tool: activeApp }, "", url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore history API restrictions in sandboxed iframes
    }
  }, [activeApp]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const param = new URLSearchParams(window.location.search).get("tool");
      const nextApp =
        param === "passport" ||
        param === "image-studio" ||
        param === "pdf" ||
        param === "id-scan" ||
        param === "compress"
          ? param
          : "home";
      isPopstateNavRef.current = true;
      setActiveApp(nextApp);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!showMobileMoreSheet) return;
    let cancelled = false;
    const refreshMobileReprints = () => {
      listReprintJobs()
        .then((jobs) => {
          if (!cancelled) setMobileReprints(jobs.slice(0, MAX_REPRINT_JOBS));
        })
        .catch(() => {
          // ignore storage read error
        });
    };
    refreshMobileReprints();
    window.addEventListener(REPRINT_SYNC_EVENT, refreshMobileReprints);
    return () => {
      cancelled = true;
      window.removeEventListener(REPRINT_SYNC_EVENT, refreshMobileReprints);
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

  const passportAutosaveTimerRef = useRef<number | null>(null);

  // Check IndexedDB for any auto-saved drafts on startup so accidental refreshes never lose customer work
  useEffect(() => {
    let active = true;
    listSavedDraftSummaries().then((list) => {
      if (!active) return;
      const visible = filterUndismissedDrafts(list);
      setSavedDrafts(visible);
    });

    const handleGlobalWipe = () => {
      if (passportAutosaveTimerRef.current !== null) {
        window.clearTimeout(passportAutosaveTimerRef.current);
        passportAutosaveTimerRef.current = null;
      }
      setSavedDrafts([]);
      setMobileReprints([]);
      setDismissedRecoveryBar(true);
    };

    const handleStorageSync = (e: StorageEvent) => {
      if (e.key === DISMISSED_DRAFTS_STORAGE_KEY) {
        setSavedDrafts((prev) => filterUndismissedDrafts(prev));
      }
    };

    window.addEventListener(DRAFT_WIPE_EVENT, handleGlobalWipe);
    window.addEventListener("storage", handleStorageSync);
    return () => {
      active = false;
      window.removeEventListener(DRAFT_WIPE_EVENT, handleGlobalWipe);
      window.removeEventListener("storage", handleStorageSync);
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
  const [fullCropLockAspect, setFullCropLockAspect] = useState<boolean>(defaultFullCropLockAspect);
  const [fullCropRotation90, setFullCropRotation90] = useState<0 | 90 | 180 | 270>(0);
  const [lastFullCropRect, setLastFullCropRect] = useState<NormalizedCropRect | null>(null);
  const [editingSheetPhotoId, setEditingSheetPhotoId] = useState<string | null>(null);
  const fullCropStageRef = useRef<FullImageCropStageHandle | null>(null);

  // Before / After split comparison overlay
  const [showBeforeAfter, setShowBeforeAfter] = useState(false);
  const [compareSplitPct, setCompareSplitPct] = useState(50);

  // Background removal / replacement states
  const [isBgRemoved, setIsBgRemoved] = useState(false);
  const [backgroundColor, setBackgroundColor] = useState(DEFAULT_BG_COLOR);
  const [bgAutoMode, setBgAutoMode] = useState(true);
  const [autoBgRemove, setAutoBgRemove] = useState(true);
  const [autoHdEnhance, setAutoHdEnhance] = useState(true);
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
  // Locks the exact 1-Click flattened snapshot so print-step auto-sync cannot
  // overwrite it with the pre-flattened editor canvas.
  const lockedPrintSnapshotRef = useRef<string | null>(null);
  const printPreviewSeqRef = useRef(0);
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

  // Print Configuration states (fast studio defaults: 2mm gap, 2px black border, cut marks ON)
  const [sheetSize, setSheetSize] = useState<SheetSize>(SHEET_SIZES[1]); // Default A6 paper
  const [customSheetSize, setCustomSheetSize] = useState({ widthMm: 105, heightMm: 148 });
  const [borderWidthPx, setBorderWidthPx] = useState(DEFAULT_BORDER_WIDTH_PX);
  const [borderColor, setBorderColor] = useState(DEFAULT_BORDER_COLOR);
  const [gapMm, setGapMm] = useState(DEFAULT_SHEET_GAP_MM);
  const [showCuttingLines, setShowCuttingLines] = useState(true);
  // A6 layout mode (standard 8-up vs compact 10-up), safe-cut gutter and cut-line styling
  const [a6LayoutMode, setA6LayoutMode] = useState<A6PhotoLayoutMode>("standard8");
  const [safeCutMarginMm, setSafeCutMarginMm] = useState(DEFAULT_SAFE_CUT_MARGIN_MM);
  const [cutLineColor, setCutLineColor] = useState(DEFAULT_CUT_LINE_COLOR);
  const [cutLineThicknessPx, setCutLineThicknessPx] = useState(DEFAULT_CUT_LINE_THICKNESS_PX);
  const [cutLineStyle, setCutLineStyle] = useState<CutLineStyle>(DEFAULT_CUT_LINE_STYLE);
  // Manual Size state: saved custom presets + aspect-ratio locks for photo and paper
  const [customPhotoPresets, setCustomPhotoPresets] = useState<ManualSizePreset[]>([]);
  const [customSheetPresets, setCustomSheetPresets] = useState<ManualSizePreset[]>([]);
  const [manualPhotoAspectLocked, setManualPhotoAspectLocked] = useState(false);
  const [manualSheetAspectLocked, setManualSheetAspectLocked] = useState(false);

  // AI Loaders / Errors / Smart Offline Fallback Notice
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiActionLabel, setAiActionLabel] = useState("AI Processing...");
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiFallbackNotice, setAiFallbackNotice] = useState<{
    kind: "bg" | "enhance";
    message: string;
  } | null>(null);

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
  ]);

  useEffect(() => {
    lockedPrintSnapshotRef.current = null;
  }, [selectedSize.id, customSize.widthMm, customSize.heightMm, filters, nameDateStrip]);

  // Automatically refresh high-resolution print snapshot if Photo Size or visual settings change while on Step 4
  useEffect(() => {
    if (currentStep !== "print" || !imageBase64) return;
    if (lockedPrintSnapshotRef.current) return;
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

  const resetPrintSheetConfig = () => {
    setSheetSize(SHEET_SIZES[1]);
    setCustomSheetSize({ widthMm: 105, heightMm: 148 });
    setBorderColor(DEFAULT_BORDER_COLOR);
    setBorderWidthPx(DEFAULT_BORDER_WIDTH_PX);
    setGapMm(DEFAULT_SHEET_GAP_MM);
    setShowCuttingLines(true);
    setA6LayoutMode("standard8");
    setSafeCutMarginMm(DEFAULT_SAFE_CUT_MARGIN_MM);
    setCutLineColor(DEFAULT_CUT_LINE_COLOR);
    setCutLineThicknessPx(DEFAULT_CUT_LINE_THICKNESS_PX);
    setCutLineStyle(DEFAULT_CUT_LINE_STYLE);
    setCustomPhotoPresets([]);
    setCustomSheetPresets([]);
    setManualPhotoAspectLocked(false);
    setManualSheetAspectLocked(false);
  };

  const initializeSingleSheetPhoto = (
    rawSourceUrl: string,
    copiesOverride?: number
  ) => {
    const newId = `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const defaultCopies =
      copiesOverride ?? getDefaultSheetCopies(sheetSize.id, a6LayoutMode);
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
    const handleReadFailure = () => {
      setAiError(
        "Could not read that image file from this device. Please try again or choose a smaller local copy."
      );
    };
    reader.onerror = handleReadFailure;
    reader.onabort = handleReadFailure;
    reader.onload = (event) => {
      if (event.target?.result) {
        setAiError(null);
        const resultStr = event.target.result as string;
        if (mode === "append-next") {
          const newId = `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const sheetCapacityGuess = getDefaultSheetCopies(sheetSize.id, a6LayoutMode);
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
          // Replace-all resets print config to A6 Standard 8-up below, so seed
          // the single photo with that reset mode's default copy count.
          initializeSingleSheetPhoto(
            resultStr,
            getDefaultSheetCopies(SHEET_SIZES[1].id, "standard8")
          );
        }
        setImageBase64(resultStr);
        setOriginalUploadedImage(resultStr);
        resetEditorStates();
        if (mode === "replace-all") {
          setEditingSheetPhotoId(null);
          resetPrintSheetConfig();
        }
        setCurrentStep("crop");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveCurrentAndAddNext = () => {
    const activeItem = activeSheetPhotoId
      ? sheetPhotos.find((p) => p.id === activeSheetPhotoId)
      : undefined;
    const latestSnapshot =
      (activeItem?.bgColor ? activeItem.dataUrl : "") ||
      finalProcessedImage ||
      getEditorCanvasDataUrl();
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
              copies: getDefaultSheetCopies(sheetSize.id, a6LayoutMode),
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
    const target = sheetPhotos.find((p) => p.id === photoId);
    if (!target) return;

    if (photoId === activeSheetPhotoId) {
      setEditingSheetPhotoId(photoId);
      if (target.bgColor) setBackgroundColor(target.bgColor);
      setBgAutoMode(target.bgMode !== "manual");
      setCurrentStep("crop");
      return;
    }

    // Snapshot the currently active studio photo before switching so edits are preserved
    const activeItem = activeSheetPhotoId
      ? sheetPhotos.find((p) => p.id === activeSheetPhotoId)
      : undefined;
    const latestSnapshot =
      (activeItem?.bgColor ? activeItem.dataUrl : "") ||
      finalProcessedImage ||
      getEditorCanvasDataUrl();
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
    setEditingSheetPhotoId(photoId);
    if (target.bgColor) setBackgroundColor(target.bgColor);
    setBgAutoMode(target.bgMode !== "manual");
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
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setIsAiLoading(false);
    setIsAutoSegmenting(false);
    segmentRequestIdRef.current++;
    printPreviewSeqRef.current++;
    lockedPrintSnapshotRef.current = null;
    setFinalProcessedImage("");
    resetCropAndMaskAfterAi();
    lastBgActionRef.current = null;
    setLastFullCropRect(null);
    setFullCropRotation90(0);
    setFullCropLockAspect(defaultFullCropLockAspect());
    setCropViewMode("mouse-crop");
    setIsBgRemoved(false);
    setBgMethod("none");
    setBgTool("magic-wand");
    setBackgroundColor(DEFAULT_BG_COLOR);
    setBgAutoMode(true);
    setAutoBgRemove(true);
    setAutoHdEnhance(true);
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
  };

  const resetAll = () => {
    if (passportAutosaveTimerRef.current !== null) {
      window.clearTimeout(passportAutosaveTimerRef.current);
      passportAutosaveTimerRef.current = null;
    }
    metadataRequestIdRef.current++;
    setEditingSheetPhotoId(null);
    setImageBase64(null);
    setOriginalUploadedImage(null);
    setUploadedMetadata(null);
    setSheetPhotos([]);
    setActiveSheetPhotoId(null);
    resetEditorStates();
    resetPrintSheetConfig();
    setCurrentStep("upload");
    setSavedDrafts((prev) => prev.filter((d) => d.key !== "passport"));
    void clearWorkspaceDraft("passport");
  };

  // Auto-save active Passport photo & full Multi-Photo Print Sheet to IndexedDB (debounced 1.5s)
  useEffect(() => {
    if (!imageBase64) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      passportAutosaveTimerRef.current = null;
      const writeToken = getDraftWriteToken("passport");
      try {
        const blob = await urlOrDataToBlob(imageBase64);
        if (cancelled) return;
        const serializedSheet: SerializedSheetPhotoDraft[] = [];
        for (const item of sheetPhotos.slice(0, 12)) {
          if (cancelled) return;
          try {
            const urlToSave = item.dataUrl || item.rawSourceUrl;
            if (!urlToSave) continue;
            const dataBlob = await urlOrDataToBlob(urlToSave);
            const rawBlob = item.rawSourceUrl
              ? await urlOrDataToBlob(item.rawSourceUrl)
              : undefined;
            serializedSheet.push({
              id: item.id,
              label: item.label,
              copies: item.copies,
              bgColor: item.bgColor,
              bgMode: item.bgMode,
              hdTier: item.hdTier,
              dataBlob,
              rawBlob,
            });
          } catch {
            // skip unreadable item
          }
        }
        if (cancelled) return;
        const payload: PassportDraftPayload = {
          imageBlob: blob,
          selectedSizeId: selectedSize.id,
          customSize,
          cropScale,
          cropRotate,
          cropX,
          cropY,
          backgroundColor,
          bgAutoMode,
          autoHdEnhance,
          nameDateStrip,
          filters,
          activeSheetPhotoId,
          sheetPhotos: serializedSheet.length > 0 ? serializedSheet : undefined,
          sheetSizeId: sheetSize.id,
          customSheetSize,
          borderWidthPx,
          borderColor,
          gapMm,
          showCuttingLines,
          a6LayoutMode,
          safeCutMarginMm,
          cutLineColor,
          cutLineThicknessPx,
          cutLineStyle,
          customPhotoPresets,
          customSheetPresets,
          manualPhotoAspectLocked,
          manualSheetAspectLocked,
        };
        const photoCount = serializedSheet.length || 1;
        await saveWorkspaceDraft(
          "passport",
          photoCount > 1
            ? `Passport Sheet (${photoCount} photos)`
            : `Passport (${selectedSize.name.split(" ")[0]})`,
          photoCount,
          payload,
          { writeToken }
        );
      } catch {
        // Non-fatal if browser storage quota is exceeded
      }
    }, 1500);
    passportAutosaveTimerRef.current = timer;
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (passportAutosaveTimerRef.current === timer) {
        passportAutosaveTimerRef.current = null;
      }
    };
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
    bgAutoMode,
    autoHdEnhance,
    nameDateStrip,
    filters,
    sheetPhotos,
    activeSheetPhotoId,
    sheetSize.id,
    customSheetSize,
    borderWidthPx,
    borderColor,
    gapMm,
    showCuttingLines,
    a6LayoutMode,
    safeCutMarginMm,
    cutLineColor,
    cutLineThicknessPx,
    cutLineStyle,
    customPhotoPresets,
    customSheetPresets,
    manualPhotoAspectLocked,
    manualSheetAspectLocked,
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

    const { baseWidth, baseHeight } = computeCoverBaseDimensions(
      img.width,
      img.height,
      renderWidth,
      renderHeight
    );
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

    const { baseWidth, baseHeight } = computeCoverBaseDimensions(
      img.width,
      img.height,
      renderWidth,
      renderHeight
    );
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

    const { baseWidth, baseHeight } = computeCoverBaseDimensions(
      img.width,
      img.height,
      renderWidth,
      renderHeight
    );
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

  // Release the 1-Click snapshot lock whenever the user leaves Print Preview,
  // so subsequent crop/colour edits flow back into the print snapshot.
  useEffect(() => {
    if (currentStep !== "print") {
      lockedPrintSnapshotRef.current = null;
    }
  }, [currentStep]);

  // Automatically sync and capture the cropped, background-removed, filtered editor canvas 
  // whenever we transition to the "print" step, ensuring the user ALWAYS sees their latest work!
  useEffect(() => {
    if (currentStep === "print" && imageBase64) {
      const locked = lockedPrintSnapshotRef.current;
      if (locked) {
        setFinalProcessedImage(locked);
        if (activeSheetPhotoId) {
          setSheetPhotos((prev) =>
            prev.map((item) =>
              // Never stomp a per-photo backdrop override chosen in Print Preview.
              item.id === activeSheetPhotoId && !item.bgColor
                ? { ...item, dataUrl: locked }
                : item
            )
          );
        }
        return;
      }
      renderEditorCanvas();
      const dataUrl = getEditorCanvasDataUrl();
      if (dataUrl) {
        setFinalProcessedImage(dataUrl);
        if (activeSheetPhotoId) {
          setSheetPhotos((prev) =>
            prev.map((item) =>
              // Re-entering the sheet from the header refreshes the live photo;
              // drop its old per-photo backdrop override so image and swatch stay
              // in sync (independent photos keep their own override).
              item.id === activeSheetPhotoId
                ? { ...item, dataUrl, bgColor: undefined }
                : item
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

  /** Apply offline HD enhance, colour grading and 3×3 unsharp mask to a canvas layer. */
  const applySubjectToneAndSharpen = (
    targetCtx: CanvasRenderingContext2D,
    safeWidth: number,
    renderHeight: number
  ) => {
    if (autoEnhance) {
      applyOfflineStudioEnhance(targetCtx, safeWidth, renderHeight, enhanceMode, enhanceStrength);
    }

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
        gCtx.drawImage(targetCtx.canvas, 0, 0);
        gCtx.filter = "none";

        if (filters.warmth !== 0) {
          gCtx.globalCompositeOperation = "source-atop";
          gCtx.fillStyle = filters.warmth > 0 ? "rgba(245, 158, 11, 0.08)" : "rgba(59, 130, 246, 0.08)";
          gCtx.fillRect(0, 0, safeWidth, renderHeight);
        }

        targetCtx.clearRect(0, 0, safeWidth, renderHeight);
        targetCtx.drawImage(gradedCanvas, 0, 0);
      }
    }

    if (filters.sharpen) {
      try {
        const srcData = targetCtx.getImageData(0, 0, safeWidth, renderHeight);
        const src = srcData.data;
        const dstData = targetCtx.createImageData(safeWidth, renderHeight);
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
            if (src[idx + 3] < 240) continue;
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
        targetCtx.putImageData(dstData, 0, 0);
      } catch (err) {
        console.warn("Sharpen filter skipped:", err);
      }
    }
  };

  /** Draw official Govt Exam Name & Date of Photo (DOP) white strip at bottom. */
  const drawNameDateStripOverlay = (
    ctx: CanvasRenderingContext2D,
    safeWidth: number,
    renderHeight: number,
    scaleRatio: number
  ) => {
    if (!nameDateStrip.enabled) return;
    const cleanName = nameDateStrip.name.trim().toUpperCase();
    const cleanDateRaw = nameDateStrip.date.trim().toUpperCase();
    const cleanDate = cleanDateRaw
      ? nameDateStrip.showDatePrefix
        ? `DOP: ${cleanDateRaw}`
        : cleanDateRaw
      : "";
    const lines = [cleanName, cleanDate].filter(Boolean);
    if (lines.length === 0) return;

    ctx.save();
    const stripHeight = Math.round(renderHeight * (lines.length === 2 ? 0.145 : 0.095));
    const stripY = renderHeight - stripHeight;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, stripY, safeWidth, stripHeight);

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

    const { baseWidth, baseHeight } = computeCoverBaseDimensions(
      img.width,
      img.height,
      safeWidth,
      renderHeight
    );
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
      applySubjectToneAndSharpen(tempCtx, safeWidth, renderHeight);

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

      drawNameDateStripOverlay(ctx, safeWidth, renderHeight, scaleRatio);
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

  // Render crisp >= 600x771 px (435+ DPI) snapshot matching the active physical Photo Size
  const getEditorCanvasDataUrl = (): string => {
    const rawW = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
    const rawH = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;
    const widthMm = Math.max(10, Math.min(300, Number(rawW) || 35));
    const heightMm = Math.max(10, Math.min(300, Number(rawH) || 45));
    const exportWidth = computeTargetPrintDimensions(widthMm, heightMm).width;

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

  /**
   * Single entry point for the "2. Print Preview" step.
   *
   * Renders the current crop, flattens the studio backdrop to the selected solid
   * colour when Auto BG Remove is on, refreshes the live sheet photo and then
   * switches steps. The header stepper, the mobile dock and the 1-Click CTA all
   * route through here so every path produces the identical print sheet (the
   * old header path used to skip the backdrop flatten and show a white sheet).
   */
  const openPrintPreview = async () => {
    if (!imageBase64) {
      setCurrentStep("print");
      return;
    }

    const rawW = selectedSize.id === "custom" ? customSize.widthMm : selectedSize.widthMm;
    const rawH = selectedSize.id === "custom" ? customSize.heightMm : selectedSize.heightMm;
    const widthMm = Math.max(10, Math.min(300, Number(rawW) || 35));
    const heightMm = Math.max(10, Math.min(300, Number(rawH) || 45));

    const fromMouseCrop = currentStep === "crop" && cropViewMode === "mouse-crop";
    let snapshot = "";
    let sourceCropWidth: number | undefined;
    if (fromMouseCrop) {
      const capture = fullCropStageRef.current?.getCroppedCapture?.() ?? null;
      if (capture) {
        snapshot = capture.dataUrl;
        sourceCropWidth = capture.sourceWidth;
      } else {
        snapshot = fullCropStageRef.current?.getCroppedDataUrl() || "";
      }
    }
    const usedMouseCrop = fromMouseCrop && Boolean(snapshot);
    if (!snapshot) {
      const srcImg = originalImgRef.current;
      if (srcImg && srcImg.naturalWidth > 0) {
        sourceCropWidth = Math.max(
          16,
          Math.round(srcImg.naturalWidth / Math.max(0.25, cropScale / 100))
        );
      }
      renderEditorCanvas();
      snapshot = getEditorCanvasDataUrl();
    }

    const previewSeq = ++printPreviewSeqRef.current;
    const effectiveBg = backgroundColor || DEFAULT_BG_COLOR;
    const hasManualBrushMask = isBgRemoved && bgMethod === "canvas";
    let didProduceSolidBackdrop = hasManualBrushMask && effectiveBg !== "transparent";
    let resolvedBg = effectiveBg;
    let cutoutUrl: string | undefined;
    let hdTier: AutoHdTier = "none";

    if (autoBgRemove && !hasManualBrushMask && snapshot && effectiveBg !== "transparent") {
      try {
        const result = await replaceStudioBackgroundWithCutout(snapshot, effectiveBg, 48, {
          smartAuto: bgAutoMode,
          autoHdEnhance,
          sourceCropWidth,
          widthMm,
          heightMm,
        });
        if (previewSeq !== printPreviewSeqRef.current) return;
        if (result) {
          snapshot = result.dataUrl;
          cutoutUrl = result.cutoutUrl;
          didProduceSolidBackdrop = true;
          hdTier = result.hdTier ?? "none";
          if (result.appliedColor) {
            resolvedBg = result.appliedColor;
            if (bgAutoMode && result.appliedColor !== backgroundColor) {
              setBackgroundColor(result.appliedColor);
            }
          }
        }
      } catch {
        // Keep the crisp cropped photo even if the offline matte fails.
      }
    } else if (autoHdEnhance && snapshot) {
      try {
        const hd = await enhanceDataUrlWithAutoHd(snapshot, {
          sourceCropWidth,
          widthMm,
          heightMm,
        });
        if (previewSeq !== printPreviewSeqRef.current) return;
        if (hd) {
          snapshot = hd.dataUrl;
          hdTier = hd.tier;
        }
      } catch {
        // Keep the cropped snapshot if Auto-HD fails.
      }
    }

    if (previewSeq !== printPreviewSeqRef.current) return;

    // Preserve Color / Auto-Enhance / Name & Date strip when coming directly
    // from the interactive Mouse Crop box without an intermediate Apply Crop.
    const needsToneAdjustments =
      usedMouseCrop &&
      (autoEnhance ||
        filters.brightness !== 100 ||
        filters.contrast !== 100 ||
        filters.saturation !== 100 ||
        filters.greyscale ||
        filters.warmth !== 0 ||
        filters.sharpen);

    if (needsToneAdjustments && snapshot) {
      const targetUrl = cutoutUrl || snapshot;
      const img = await loadImageElement(targetUrl);
      if (img) {
        const out = document.createElement("canvas");
        out.width = img.naturalWidth;
        out.height = img.naturalHeight;
        const oCtx = out.getContext("2d");
        if (oCtx) {
          oCtx.drawImage(img, 0, 0);
          applySubjectToneAndSharpen(oCtx, out.width, out.height);
          if (cutoutUrl) {
            cutoutUrl = out.toDataURL("image/png");
            const comp = document.createElement("canvas");
            comp.width = out.width;
            comp.height = out.height;
            const cCtx = comp.getContext("2d");
            if (cCtx) {
              cCtx.fillStyle = resolvedBg;
              cCtx.fillRect(0, 0, comp.width, comp.height);
              cCtx.drawImage(out, 0, 0);
              snapshot = comp.toDataURL("image/png");
            }
          } else {
            snapshot = out.toDataURL("image/png");
          }
        }
      }
    }

    if (usedMouseCrop && nameDateStrip.enabled && snapshot) {
      const img = await loadImageElement(snapshot);
      if (img) {
        const out = document.createElement("canvas");
        out.width = img.naturalWidth;
        out.height = img.naturalHeight;
        const oCtx = out.getContext("2d");
        if (oCtx) {
          oCtx.drawImage(img, 0, 0);
          drawNameDateStripOverlay(oCtx, out.width, out.height, out.width / 560);
          snapshot = out.toDataURL("image/png");
          cutoutUrl = undefined;
        }
      }
    }

    if (previewSeq !== printPreviewSeqRef.current) return;
    if (snapshot) {
      lockedPrintSnapshotRef.current = snapshot;
      setFinalProcessedImage(snapshot);
      // Keep the live sheet photo in lockstep with the flattened snapshot and
      // record the backdrop & cutout only when auto-BG or manual cutout ran.
      if (activeSheetPhotoId) {
        setSheetPhotos((prev) =>
          prev.map((item) =>
            item.id === activeSheetPhotoId
              ? {
                  ...item,
                  dataUrl: snapshot,
                  cutoutUrl,
                  bgColor: didProduceSolidBackdrop ? resolvedBg : undefined,
                  bgMode: bgAutoMode ? "auto" : "manual",
                  hdTier,
                }
              : item
          )
        );
      }
    }
    setEditingSheetPhotoId(null);
    setCurrentStep("print");
  };

  /**
   * Fast path used by the sidebar's primary "1-Click Print Preview" CTA.
   * Applies the crop, flattens the studio background to the chosen colour,
   * ensures print defaults (2mm gap, cut marks) while respecting the user's
   * border toggle, and jumps straight to the merged print preview.
   */
  const handleOneClickPrintPreview = async () => {
    if (!imageBase64) return;

    setBorderColor(DEFAULT_BORDER_COLOR);
    setGapMm(gapMm ?? DEFAULT_SHEET_GAP_MM);
    setShowCuttingLines(true);

    setIsAiLoading(true);
    setAiActionLabel("Preparing 1-click print preview...");
    try {
      await openPrintPreview();
    } finally {
      setIsAiLoading(false);
    }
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

    const { baseWidth, baseHeight } = computeCoverBaseDimensions(
      img.width,
      img.height,
      outW,
      outH
    );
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

  // Trigger server-side AI Background replacement using Gemini 3.1 (with instant offline fallback)
  const handleAiBackgroundRemove = async () => {
    if (!imageBase64) return;
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setIsAiLoading(true);
    setAiActionLabel("AI Studio Background Removal");
    setAiError(null);
    setAiFallbackNotice(null);

    const applyOfflineBgFallback = async (reason: ReturnType<typeof classifyAiFailure>["reason"]) => {
      await runAutoSegmentSubject();
      setAiError(null);
      setAiFallbackNotice({
        kind: "bg",
        message: buildAiFallbackNotice(reason, "Instant Offline Auto-BG applied"),
      });
    };

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      try {
        await applyOfflineBgFallback("offline");
      } finally {
        if (aiAbortRef.current === controller) {
          setIsAiLoading(false);
        }
      }
      return;
    }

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
      const aiImagePayload = getCleanImageForAi(false);
      if (aiImagePayload.length > 28 * 1024 * 1024) {
        setAiError(
          "Image is too large for AI processing (maximum about 21 MB). Use Instant Offline Auto-BG or resize the photo and try again."
        );
        return;
      }
      const response = await fetch("/api/gemini/bg-remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          image: aiImagePayload,
          bgColorName: colorName,
          aspectRatio: getTargetAspectRatio(),
        }),
      });

      const data = await parseSafeJson(response);
      if (response.ok && data.success) {
        setImageBase64(data.image);
        setIsBgRemoved(true);
        setBgMethod("ai");
        setAiFallbackNotice(null);
        resetCropAndMaskAfterAi();
      } else {
        const errMsg = data.error || "Server failed to process background removal.";
        const classification = classifyAiFailure({ status: response.status, message: errMsg });
        if (classification.shouldFallback) {
          await applyOfflineBgFallback(classification.reason);
        } else {
          setAiError(errMsg);
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      console.error(err);
      const errMsg = err?.message || "Network error. Please try again.";
      const classification = classifyAiFailure({ message: errMsg });
      if (classification.shouldFallback) {
        await applyOfflineBgFallback(classification.reason);
      } else {
        setAiError(errMsg);
      }
    } finally {
      if (aiAbortRef.current === controller) {
        setIsAiLoading(false);
      }
    }
  };

  // Trigger server-side 1-Click AI Studio Lighting & Clarity Enhancement (with instant offline fallback)
  const handleAiStudioEnhance = async () => {
    if (!imageBase64) return;
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setIsAiLoading(true);
    setAiActionLabel("AI Studio Lighting Enhance");
    setAiError(null);
    setAiFallbackNotice(null);

    const applyOfflineEnhanceFallback = (reason: ReturnType<typeof classifyAiFailure>["reason"]) => {
      setAutoEnhance(true);
      setAutoHdEnhance(true);
      setEnhanceStrength((prev) => Math.max(prev, 72));
      setAiError(null);
      setAiFallbackNotice({
        kind: "enhance",
        message: buildAiFallbackNotice(reason, "Instant Offline HD Studio Enhance applied"),
      });
    };

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      applyOfflineEnhanceFallback("offline");
      if (aiAbortRef.current === controller) {
        setIsAiLoading(false);
      }
      return;
    }

    try {
      const aiImagePayload = getCleanImageForAi(true);
      if (aiImagePayload.length > 28 * 1024 * 1024) {
        setAiError(
          "Image is too large for AI processing (maximum about 21 MB). Use Instant Offline HD Enhance or resize the photo and try again."
        );
        return;
      }
      const response = await fetch("/api/gemini/enhance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          image: aiImagePayload,
          aspectRatio: getTargetAspectRatio(),
        }),
      });

      const data = await parseSafeJson(response);
      if (response.ok && data.success) {
        setImageBase64(data.image);
        setAiFallbackNotice(null);
        resetCropAndMaskAfterAi();
        extractMetadataForDataUrl(
          data.image,
          "ai-hd-restored-passport.png",
          "AI HD Face Restore — super-resolution deblur & studio lighting applied."
        );
      } else {
        const errMsg = data.error || "Server failed to enhance studio lighting.";
        const classification = classifyAiFailure({ status: response.status, message: errMsg });
        if (classification.shouldFallback) {
          applyOfflineEnhanceFallback(classification.reason);
        } else {
          setAiError(errMsg);
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      console.error(err);
      const errMsg = err?.message || "Network error. Please try again.";
      const classification = classifyAiFailure({ message: errMsg });
      if (classification.shouldFallback) {
        applyOfflineEnhanceFallback(classification.reason);
      } else {
        setAiError(errMsg);
      }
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
    setAiFallbackNotice(null);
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
      if (typeof e.key !== "string") return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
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

      const delegatesUndoToStage =
        currentStep === "print" || (currentStep === "crop" && cropViewMode === "mouse-crop");

      if (!delegatesUndoToStage && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          undoRedoRef.current.redo();
        } else {
          undoRedoRef.current.undo();
        }
        return;
      }

      if (!delegatesUndoToStage && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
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
  }, [isPassportEditorActive, currentStep, cropViewMode]);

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



  return {
    a6LayoutMode,
    activeApp,
    activeHistory,
    activeSheetPhotoId,
    activeToolHint,
    cutLineColor,
    cutLineThicknessPx,
    cutLineStyle,
    customPhotoPresets,
    customSheetPresets,
    editingSheetPhotoId,
    addNextPhotoInputRef,
    aiActionLabel,
    aiError,
    aiFallbackNotice,
    autoBgRemove,
    autoEnhance,
    autoHdEnhance,
    backgroundColor,
    bgAutoMode,
    beforeCanvasRef,
    bgColorDropdownOpen,
    bgColorDropdownRef,
    bgMethod,
    bgTool,
    borderColor,
    borderWidthPx,
    brushCursor,
    brushSize,
    canPassportRedo,
    canPassportUndo,
    compareSplitPct,
    cropRotate,
    cropScale,
    cropViewMode,
    cropX,
    cropY,
    currentStep,
    customSheetSize,
    customSize,
    dismissedRecoveryBar,
    edgeDefringe,
    edgeTrimPx,
    editorCanvasRef,
    enhanceMode,
    enhanceStrength,
    extractMetadataForDataUrl,
    faceCenterNotice,
    featherAmount,
    filters,
    finalProcessedImage,
    fullCropLockAspect,
    fullCropRotation90,
    fullCropStageRef,
    gapMm,
    getEditorCanvasDataUrl,
    handleAddNextPhotoFileChange,
    handleAiBackgroundRemove,
    handleAiStudioEnhance,
    handleApplyFullImageCrop,
    handleApplyOptimalPrintSize,
    handleCanvasMouseDown,
    handleCanvasMouseMove,
    handleCanvasMouseUp,
    handleCanvasTouchEnd,
    handleCanvasTouchMove,
    handleCanvasTouchStart,
    handleEditSheetPhoto,
    handleFileChange,
    handleHomeLaunch,
    handleOneClickPrintPreview,
    handlePassportRedo,
    handlePassportUndo,
    handleRemoveSheetPhoto,
    handleSaveCurrentAndAddNext,
    idScanModeRequest,
    imageBase64,
    incomingCompressPdf,
    incomingPdfForStudio,    initializeSingleSheetPhoto,
    isAiLoading,
    isAutoCenteringFace,
    isAutoSegmenting,
    isBgRemoved,
    isCompactStudioActive,
    isDragOverUpload,
    isPassportEditorActive,
    lastBgActionRef,
    lastFullCropRect,
    lastMagicClickPos,
    loadImageFile,
    maskCanvasRef,
    maskRedoStack,
    maskUndoStack,
    mobileReprints,
    mobileToolsOpen,
    nameDateStrip,
    neuralMatteCacheRef,
    manualPhotoAspectLocked,
    manualSheetAspectLocked,
    originalImgRef,
    originalUploadedImage,
    originalUploadedImgRef,
    openPrintPreview,
    pdfViewRequest,
    previewMatte,
    renderEditorCanvas,
    resetAll,
    resetEditorStates,
    revertToOriginalImage,
    runAutoProtectSubject,
    runAutoSegmentSubject,
    runCleanScanBorders,
    savedDrafts,
    safeCutMarginMm,
    scannerResumeRequest,
    segmentRequestIdRef,
    selectedSize,
    setA6LayoutMode,
    setActiveApp,
    setActiveSheetPhotoId,
    setAiError,
    setAiFallbackNotice,
    setAutoBgRemove,
    setAutoEnhance,
    setAutoHdEnhance,
    setBackgroundColor,
    setBgAutoMode,
    setBgColorDropdownOpen,
    setBgMethod,
    setBgTool,
    setBorderColor,
    setBorderWidthPx,
    setBrushSize,
    setCanRedo,
    setCanUndo,
    setCompareSplitPct,
    setCropRotate,
    setCropScale,
    setCropViewMode,
    setCropX,
    setCropY,
    setCurrentStep,
    setCustomPhotoPresets,
    setCustomSheetPresets,
    setCustomSheetSize,
    setCustomSize,
    setCutLineColor,
    setCutLineThicknessPx,
    setCutLineStyle,
    setDismissedRecoveryBar,
    setEdgeDefringe,
    setEdgeTrimPx,
    setEnhanceMode,
    setEnhanceStrength,
    setFaceCenterNotice,
    setFeatherAmount,
    setFilters,
    setFinalProcessedImage,
    setFullCropLockAspect,
    setFullCropRotation90,
    setGapMm,
    setImageBase64,
    setIncomingCompressPdf,
    setIncomingPdfForStudio,
    setIsAutoCenteringFace,
    setIsAutoSegmenting,
    setIsBgRemoved,
    setIsDragOverUpload,
    setLastFullCropRect,
    setManualPhotoAspectLocked,
    setManualSheetAspectLocked,
    setMobileToolsOpen,
    setNameDateStrip,
    setOriginalUploadedImage,
    setPdfViewRequest,
    setPreviewMatte,
    setSafeCutMarginMm,
    setSavedDrafts,
    setScannerResumeRequest,
    setSelectedSize,
    setSheetPhotos,
    setSheetSize,
    setShowArGuides,
    setShowBeforeAfter,
    setShowCamera,
    setShowCommandPalette,
    setShowCuttingLines,
    setShowMobileMoreSheet,
    setShowMobileReprintsList,
    setShowShieldOverlay,
    setShowShortcutHelp,
    setShowToolSwitcherMenu,
    setStudioShadow,
    setTolerance,
    sheetPhotos,
    sheetSize,
    shieldCanvasRef,
    showArGuides,
    showBeforeAfter,
    showCamera,
    showCommandPalette,
    showCuttingLines,
    showMobileMoreSheet,
    showMobileReprintsList,
    showShieldOverlay,
    showShortcutHelp,
    showToolSwitcherMenu,
    studioShadow,
    theme,
    togglePreviewMatte,
    toggleTheme,
    tolerance,
    toolSwitcherRef,
    uploadedMetadata,
  };
}

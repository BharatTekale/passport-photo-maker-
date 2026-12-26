import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CompressFormat,
  CompressMode,
  CompressOptions,
  CompressResult,
  blobToDataUrl,
  buildPdfFileFromImages,
  compressImageBlob,
  detectAvifEncodeSupport,
  disposeCompressionWorker,
  formatBytes,
} from "../utils/imageCompressorEngine";
import { createZipArchive } from "../utils/zipBuilder";
import {
  ImageExifMetadata,
  extractImageMetadataFromBlob,
} from "../utils/exifMetadata";
import { PhotoMetadataPanel } from "./PhotoMetadataPanel";
import {
  Upload,
  Download,
  Copy,
  Check,
  Columns2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Lock,
  Unlock,
  Minimize2,
  Sliders,
  Target,
  Image as ImageIcon,
  Loader2,
  ArrowRight,
  Sparkles,
  Eye,
  X,
  Plus,
  Archive,
  FileSignature,
  Printer,
  AlertTriangle,
  ChevronUp,
  ChevronDown,
  Share2,
} from "lucide-react";
import { useRegisterStudioHistory } from "../utils/studioUndoBus";
import { shareOrDownloadBlob } from "../utils/shareOutput";

interface ImageCompressorProps {
  currentPassportImage?: string | null;
  onSendToPassport?: (dataUrl: string) => void;
  onSendToPdf?: (pdfFile: File) => void;
}

type PresetId = "web-balanced" | "govt-50kb" | "share-200kb" | "sharp-png" | "custom";

interface CompressQueueItem {
  id: string;
  name: string;
  sourceFile: Blob;
  sourceUrl: string;
  sourceBytes: number;
  width: number;
  height: number;
  exifMetadata: ImageExifMetadata | null;
  status: "idle" | "compressing" | "done" | "error";
  result: CompressResult | null;
  resultSettingsKey: string | null;
  error: string | null;
}

const TARGET_KB_PRESETS = [50, 100, 200, 500] as const;

const SMART_PRESETS: Array<{
  id: Exclude<PresetId, "custom">;
  label: string;
  hint: string;
  apply: () => {
    mode: CompressMode;
    format: CompressFormat;
    quality: number;
    targetKb: number;
    autoResizeForTarget: boolean;
    pngReducePalette: boolean;
    pngColors: number;
  };
}> = [
  {
    id: "web-balanced",
    label: "Web Balanced",
    hint: "WebP 80%",
    apply: () => ({
      mode: "quality",
      format: "webp",
      quality: 80,
      targetKb: 200,
      autoResizeForTarget: true,
      pngReducePalette: true,
      pngColors: 128,
    }),
  },
  {
    id: "govt-50kb",
    label: "Govt <50 KB",
    hint: "JPG Auto-Fit",
    apply: () => ({
      mode: "target-kb",
      format: "jpeg",
      quality: 78,
      targetKb: 50,
      autoResizeForTarget: true,
      pngReducePalette: true,
      pngColors: 128,
    }),
  },
  {
    id: "share-200kb",
    label: "Share <200 KB",
    hint: "WebP Auto-Fit",
    apply: () => ({
      mode: "target-kb",
      format: "webp",
      quality: 80,
      targetKb: 200,
      autoResizeForTarget: true,
      pngReducePalette: true,
      pngColors: 128,
    }),
  },
  {
    id: "sharp-png",
    label: "Sharp PNG",
    hint: "128c Palette",
    apply: () => ({
      mode: "quality",
      format: "png",
      quality: 85,
      targetKb: 200,
      autoResizeForTarget: true,
      pngReducePalette: true,
      pngColors: 128,
    }),
  },
];

function decodeImageDimensions(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("Could not decode image"));
    img.src = url;
  });
}

export const ImageCompressor: React.FC<ImageCompressorProps> = ({
  currentPassportImage,
  onSendToPassport,
  onSendToPdf,
}) => {
  // Unified Single + Batch Queue state
  const [queue, setQueue] = useState<CompressQueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const queueRef = useRef<CompressQueueItem[]>([]);
  queueRef.current = queue;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const emptyDragDepthRef = useRef<number>(0);

  // Compression Settings
  const [activePreset, setActivePreset] = useState<PresetId>("web-balanced");
  const [mode, setMode] = useState<CompressMode>("quality");
  const [format, setFormat] = useState<CompressFormat>("webp");
  const [avifSupported, setAvifSupported] = useState<boolean>(false);
  const [quality, setQuality] = useState<number>(80);
  const [targetKb, setTargetKb] = useState<number>(200);
  const [autoResizeForTarget, setAutoResizeForTarget] = useState<boolean>(true);
  const [pngReducePalette, setPngReducePalette] = useState<boolean>(true);
  const [pngColors, setPngColors] = useState<number>(128);

  // Optional Resize
  const [resizeEnabled, setResizeEnabled] = useState<boolean>(false);
  const [showAdvancedResize, setShowAdvancedResize] = useState<boolean>(false);
  const [lockAspect, setLockAspect] = useState<boolean>(true);
  const [targetWidth, setTargetWidth] = useState<number>(0);
  const [targetHeight, setTargetHeight] = useState<number>(0);

  useEffect(() => {
    if (resizeEnabled) setShowAdvancedResize(true);
  }, [resizeEnabled]);

  // UI / Status states
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [isBatchRunning, setIsBatchRunning] = useState<boolean>(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [isExportingZip, setIsExportingZip] = useState<boolean>(false);
  const [isSendingToPdf, setIsSendingToPdf] = useState<boolean>(false);

  // Comparator & Clamped Zoom/Pan
  const [mobileToolsOpen, setMobileToolsOpen] = useState<boolean>(false);
  const [splitView, setSplitView] = useState<boolean>(true);
  const [splitPct, setSplitPct] = useState<number>(50);
  const [isHoldingOriginal, setIsHoldingOriginal] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const isDraggingSplitRef = useRef<boolean>(false);
  const isPanningRef = useRef<boolean>(false);
  const panStartRef = useRef<{ x: number; y: number; origX: number; origY: number }>({
    x: 0,
    y: 0,
    origX: 0,
    origY: 0,
  });
  const activeJobIdRef = useRef<number>(0);
  const batchCancelRef = useRef<boolean>(false);

  const activeItem = useMemo(
    () => queue.find((it) => it.id === activeId) || queue[0] || null,
    [queue, activeId]
  );

  const buildOptionsForItem = useCallback(
    (item: CompressQueueItem): CompressOptions => ({
      format,
      mode,
      quality,
      targetKb: Math.max(5, Math.min(20000, Number(targetKb) || 200)),
      autoResizeForTarget,
      resizeEnabled,
      targetWidth: resizeEnabled ? targetWidth || item.width : item.width,
      targetHeight: resizeEnabled ? targetHeight || item.height : item.height,
      pngReducePalette,
      pngColors,
    }),
    [
      format,
      mode,
      quality,
      targetKb,
      autoResizeForTarget,
      resizeEnabled,
      targetWidth,
      targetHeight,
      pngReducePalette,
      pngColors,
    ]
  );

  const settingsKey = useMemo(
    () =>
      JSON.stringify({
        format,
        mode,
        quality,
        targetKb,
        autoResizeForTarget,
        resizeEnabled,
        targetWidth: resizeEnabled ? targetWidth : 0,
        targetHeight: resizeEnabled ? targetHeight : 0,
        pngReducePalette,
        pngColors,
      }),
    [
      format,
      mode,
      quality,
      targetKb,
      autoResizeForTarget,
      resizeEnabled,
      targetWidth,
      targetHeight,
      pngReducePalette,
      pngColors,
    ]
  );

  // Settings snapshot Undo/Redo registered to the universal top studio navbar
  interface CompressSettingsSnapshot {
    activePreset: PresetId;
    mode: CompressMode;
    format: CompressFormat;
    quality: number;
    targetKb: number;
    autoResizeForTarget: boolean;
    resizeEnabled: boolean;
    targetWidth: number;
    targetHeight: number;
    pngReducePalette: boolean;
    pngColors: number;
  }
  const settingsHistRef = useRef<CompressSettingsSnapshot[]>([
    {
      activePreset,
      mode,
      format,
      quality,
      targetKb,
      autoResizeForTarget,
      resizeEnabled,
      targetWidth,
      targetHeight,
      pngReducePalette,
      pngColors,
    },
  ]);
  const settingsHistIdxRef = useRef<number>(0);
  const isRestoringSettingsRef = useRef<boolean>(false);
  const [, setSettingsHistTick] = useState<number>(0);

  useEffect(() => {
    if (queue.length === 0) return;
    if (isRestoringSettingsRef.current) {
      isRestoringSettingsRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      const snap: CompressSettingsSnapshot = {
        activePreset,
        mode,
        format,
        quality,
        targetKb,
        autoResizeForTarget,
        resizeEnabled,
        targetWidth,
        targetHeight,
        pngReducePalette,
        pngColors,
      };
      const cur = settingsHistRef.current[settingsHistIdxRef.current];
      if (cur && JSON.stringify(cur) === JSON.stringify(snap)) return;
      const sliced = settingsHistRef.current.slice(0, settingsHistIdxRef.current + 1);
      sliced.push(snap);
      if (sliced.length > 25) sliced.shift();
      settingsHistRef.current = sliced;
      settingsHistIdxRef.current = sliced.length - 1;
      setSettingsHistTick((t) => t + 1);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [
    queue.length,
    activePreset,
    mode,
    format,
    quality,
    targetKb,
    autoResizeForTarget,
    resizeEnabled,
    targetWidth,
    targetHeight,
    pngReducePalette,
    pngColors,
  ]);

  const applySettingsSnap = (snap: CompressSettingsSnapshot) => {
    isRestoringSettingsRef.current = true;
    setActivePreset(snap.activePreset);
    setMode(snap.mode);
    setFormat(snap.format);
    setQuality(snap.quality);
    setTargetKb(snap.targetKb);
    setAutoResizeForTarget(snap.autoResizeForTarget);
    setResizeEnabled(snap.resizeEnabled);
    setTargetWidth(snap.targetWidth);
    setTargetHeight(snap.targetHeight);
    setPngReducePalette(snap.pngReducePalette);
    setPngColors(snap.pngColors);
  };

  useRegisterStudioHistory(
    queue.length > 0
      ? {
          canUndo: settingsHistIdxRef.current > 0,
          canRedo:
            settingsHistIdxRef.current >= 0 &&
            settingsHistIdxRef.current < settingsHistRef.current.length - 1,
          undo: () => {
            if (settingsHistIdxRef.current > 0) {
              settingsHistIdxRef.current -= 1;
              applySettingsSnap(settingsHistRef.current[settingsHistIdxRef.current]);
              setSettingsHistTick((t) => t + 1);
            }
          },
          redo: () => {
            if (
              settingsHistIdxRef.current >= 0 &&
              settingsHistIdxRef.current < settingsHistRef.current.length - 1
            ) {
              settingsHistIdxRef.current += 1;
              applySettingsSnap(settingsHistRef.current[settingsHistIdxRef.current]);
              setSettingsHistTick((t) => t + 1);
            }
          },
          label: "Compression",
        }
      : null
  );

  // Probe AVIF encoding support once
  useEffect(() => {
    detectAvifEncodeSupport().then(setAvifSupported);
  }, []);

  const mountedRef = useRef(true);

  // Revoke all Object URLs and dispose background worker cleanly on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      batchCancelRef.current = true;
      activeJobIdRef.current++;
      for (const item of queueRef.current) {
        if (item.sourceUrl.startsWith("blob:")) URL.revokeObjectURL(item.sourceUrl);
        if (item.result?.objectUrl) URL.revokeObjectURL(item.result.objectUrl);
      }
      disposeCompressionWorker();
    };
  }, []);

  // Keep pan strictly inside viewport bounds so zoomed images can never disappear off-screen
  const clampPan = useCallback((x: number, y: number, targetZoom: number) => {
    if (targetZoom <= 1) return { x: 0, y: 0 };
    const stage = stageRef.current;
    const rectW = stage?.clientWidth || 720;
    const rectH = stage?.clientHeight || 520;
    const maxOffsetX = ((targetZoom - 1) * rectW) / 2;
    const maxOffsetY = ((targetZoom - 1) * rectH) / 2;
    return {
      x: Math.max(-maxOffsetX, Math.min(maxOffsetX, x)),
      y: Math.max(-maxOffsetY, Math.min(maxOffsetY, y)),
    };
  }, []);

  const addFilesToQueue = useCallback(async (files: FileList | File[]) => {
    const fileArr = Array.from(files).filter((f) => !f.type || f.type.startsWith("image/"));
    if (fileArr.length === 0) {
      setErrorMsg("Please select valid image files (JPG, PNG, WebP, AVIF, BMP).");
      return;
    }

    setErrorMsg(null);
    const decoded: CompressQueueItem[] = [];

    for (const file of fileArr) {
      const objectUrl = URL.createObjectURL(file);
      try {
        const dims = await decodeImageDimensions(objectUrl);
        const exifMetadata = await extractImageMetadataFromBlob(file, {
          fileName: file.name || "Uploaded Image",
          knownWidth: dims.width,
          knownHeight: dims.height,
        }).catch(() => null);
        decoded.push({
          id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name: file.name.replace(/\.[^/.]+$/, "") || "image",
          sourceFile: file,
          sourceUrl: objectUrl,
          sourceBytes: file.size,
          width: dims.width,
          height: dims.height,
          exifMetadata,
          status: "idle",
          result: null,
          resultSettingsKey: null,
          error: null,
        });
      } catch {
        URL.revokeObjectURL(objectUrl);
      }
    }

    if (!mountedRef.current) {
      for (const item of decoded) {
        if (item.sourceUrl.startsWith("blob:")) URL.revokeObjectURL(item.sourceUrl);
      }
      return;
    }

    if (decoded.length === 0) {
      setErrorMsg("Could not decode the selected image(s). Please try another photo.");
      return;
    }

    setQueue((prev) => [...prev, ...decoded]);
    const first = decoded[0];
    setActiveId(first.id);
    setTargetWidth(first.width);
    setTargetHeight(first.height);
    setResizeEnabled(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSplitPct(50);
  }, []);

  const handleLoadFromPassport = useCallback(async () => {
    if (!currentPassportImage) return;
    try {
      const res = await fetch(currentPassportImage);
      const blob = await res.blob();
      const file = new File([blob], "passport-photo.png", { type: blob.type || "image/png" });
      await addFilesToQueue([file]);
    } catch {
      setErrorMsg("Could not load active Passport photo.");
    }
  }, [currentPassportImage, addFilesToQueue]);

  // Global Ctrl+V / Clipboard Paste support (Single or Multiple clipboard images)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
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
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const f = items[i].getAsFile();
          if (f) {
            pastedFiles.push(
              new File([f], f.name || `pasted-image-${i + 1}.png`, { type: f.type || "image/png" })
            );
          }
        }
      }
      if (pastedFiles.length > 0) {
        e.preventDefault();
        addFilesToQueue(pastedFiles);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFilesToQueue]);

  // Sync resize dimension inputs when switching active item (unless resize is explicitly enabled)
  useEffect(() => {
    if (activeItem && !resizeEnabled) {
      setTargetWidth(activeItem.width);
      setTargetHeight(activeItem.height);
    }
  }, [activeItem?.id, resizeEnabled]);

  // Auto-compress the active item off the main thread whenever active item or settings change
  useEffect(() => {
    if (!activeItem || isBatchRunning) return;
    if (activeItem.result && activeItem.resultSettingsKey === settingsKey && activeItem.status === "done") {
      return;
    }

    const itemId = activeItem.id;
    const itemSnapshot = activeItem;
    const jobId = ++activeJobIdRef.current;

    setQueue((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, status: "compressing", error: null } : it))
    );

    const timer = setTimeout(async () => {
      try {
        const res = await compressImageBlob(itemSnapshot.sourceFile, buildOptionsForItem(itemSnapshot));
        if (
          !mountedRef.current ||
          activeJobIdRef.current !== jobId ||
          !queueRef.current.some((it) => it.id === itemId)
        ) {
          URL.revokeObjectURL(res.objectUrl);
          return;
        }

        setQueue((prev) =>
          prev.map((it) => {
            if (it.id !== itemId) return it;
            if (it.result?.objectUrl && it.result.objectUrl !== res.objectUrl) {
              URL.revokeObjectURL(it.result.objectUrl);
            }
            return {
              ...it,
              status: "done",
              result: res,
              resultSettingsKey: settingsKey,
              error: null,
            };
          })
        );
        setErrorMsg(null);
      } catch (err: any) {
        if (
          !mountedRef.current ||
          activeJobIdRef.current !== jobId ||
          !queueRef.current.some((it) => it.id === itemId)
        ) {
          return;
        }
        const msg = err?.message || "Compression failed. Try switching to WebP or JPEG.";
        setQueue((prev) =>
          prev.map((it) => (it.id === itemId ? { ...it, status: "error", error: msg } : it))
        );
        setErrorMsg(msg);
      }
    }, 70);

    return () => clearTimeout(timer);
  }, [activeItem?.id, settingsKey, isBatchRunning, buildOptionsForItem]);

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const applyZoom = useCallback(
    (delta: number) => {
      const next = Math.max(1, Math.min(5, Number((zoomRef.current + delta).toFixed(2))));
      zoomRef.current = next;
      setZoom(next);
      setPan((p) => (next <= 1 ? { x: 0, y: 0 } : clampPan(p.x, p.y, next)));
    },
    [clampPan]
  );

  // Non-passive wheel zoom on preview stage (with pan clamping)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !activeItem) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      applyZoom(e.deltaY < 0 ? 0.25 : -0.25);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [activeItem?.id, applyZoom]);

  // Pointer handlers for Split Divider & Clamped Panning
  const updateSplitFromClientX = (clientX: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(2, Math.min(98, pct)));
  };

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (isDraggingSplitRef.current) {
        updateSplitFromClientX(e.clientX);
      } else if (isPanningRef.current) {
        const dx = e.clientX - panStartRef.current.x;
        const dy = e.clientY - panStartRef.current.y;
        setPan(clampPan(panStartRef.current.origX + dx, panStartRef.current.origY + dy, zoom));
      }
    };
    const onPointerUp = () => {
      isDraggingSplitRef.current = false;
      isPanningRef.current = false;
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [zoom, clampPan]);

  const handleDownloadActive = useCallback(() => {
    if (!activeItem?.result) return;
    const res = activeItem.result;
    const sizeLabel =
      res.bytes < 1024 * 1024
        ? `${Math.round(res.bytes / 1024)}KB`
        : `${(res.bytes / (1024 * 1024)).toFixed(1)}MB`;
    const link = document.createElement("a");
    link.download = `${activeItem.name}_compressed_${sizeLabel}.${res.extension}`;
    link.href = res.objectUrl;
    link.click();
  }, [activeItem]);

  // Studio keyboard shortcuts: Space = Hold Original, Ctrl/Cmd+S = Download, Left/Right = Batch nav
  useEffect(() => {
    if (!activeItem) return;

    const isEditableTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName.toLowerCase();
      return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (typeof e.key !== "string") return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleDownloadActive();
        return;
      }
      if (isEditableTarget(e.target)) return;

      const targetEl = e.target as HTMLElement | null;
      const onInteractiveControl = Boolean(
        targetEl && (targetEl.tagName === "BUTTON" || targetEl.tagName === "A")
      );
      if (e.code === "Space" && !onInteractiveControl) {
        e.preventDefault();
        setIsHoldingOriginal(true);
      } else if (queueRef.current.length > 1 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const list = queueRef.current;
        const idx = list.findIndex((it) => it.id === activeItem.id);
        if (idx === -1) return;
        const nextIdx =
          e.key === "ArrowRight" ? (idx + 1) % list.length : (idx - 1 + list.length) % list.length;
        setActiveId(list[nextIdx].id);
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setIsHoldingOriginal(false);
      }
    };

    const onBlur = () => setIsHoldingOriginal(false);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [activeItem, handleDownloadActive]);

  // Compress every item in the batch sequentially in the background worker
  const compressAllBatch = useCallback(async (): Promise<CompressQueueItem[]> => {
    const items = queueRef.current;
    if (items.length === 0) return [];

    batchCancelRef.current = false;
    activeJobIdRef.current++; // supersede any pending single preview job
    setIsBatchRunning(true);
    setBatchProgress({ done: 0, total: items.length });

    const updatedList: CompressQueueItem[] = [...items];

    for (let i = 0; i < items.length; i++) {
      if (batchCancelRef.current) break;
      const item = items[i];

      // Reuse already up-to-date compressed result for current settings
      if (item.result && item.resultSettingsKey === settingsKey && item.status === "done") {
        updatedList[i] = item;
        setBatchProgress({ done: i + 1, total: items.length });
        continue;
      }

      setQueue((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, status: "compressing", error: null } : it))
      );

      try {
        const res = await compressImageBlob(item.sourceFile, buildOptionsForItem(item));
        if (
          batchCancelRef.current ||
          !mountedRef.current ||
          !queueRef.current.some((it) => it.id === item.id)
        ) {
          URL.revokeObjectURL(res.objectUrl);
          if (batchCancelRef.current || !mountedRef.current) break;
          continue;
        }
        updatedList[i] = {
          ...item,
          status: "done",
          result: res,
          resultSettingsKey: settingsKey,
          error: null,
        };
        setQueue((prev) =>
          prev.map((it) => {
            if (it.id !== item.id) return it;
            if (it.result?.objectUrl && it.result.objectUrl !== res.objectUrl) {
              URL.revokeObjectURL(it.result.objectUrl);
            }
            return updatedList[i];
          })
        );
      } catch (err: any) {
        const msg = err?.message || "Failed";
        updatedList[i] = { ...item, status: "error", error: msg };
        setQueue((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, status: "error", error: msg } : it))
        );
      }

      setBatchProgress({ done: i + 1, total: items.length });
    }

    setIsBatchRunning(false);
    setBatchProgress(null);
    return updatedList;
  }, [settingsKey, buildOptionsForItem]);

  const handleDownloadAllZip = async () => {
    if (queue.length === 0 || isExportingZip) return;
    setIsExportingZip(true);
    setErrorMsg(null);
    try {
      const processed = await compressAllBatch();
      if (batchCancelRef.current || !mountedRef.current) return;
      const liveIds = new Set(queueRef.current.map((it) => it.id));
      const ready = processed.filter((it) => liveIds.has(it.id) && it.result?.blob);
      if (ready.length === 0) {
        setErrorMsg("No compressed images available to package into ZIP.");
        return;
      }
      const zipBlob = await createZipArchive(
        ready.map((it) => ({
          filename: `${it.name}_compressed.${it.result!.extension}`,
          blob: it.result!.blob,
        }))
      );
      const url = URL.createObjectURL(zipBlob);
      const link = document.createElement("a");
      link.download = `Compressed_Images_${ready.length}_Files.zip`;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err: any) {
      console.error("ZIP packaging failed:", err);
      setErrorMsg("Could not create ZIP archive. Please try downloading images individually.");
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleSendActiveToPassport = async () => {
    if (!activeItem?.result || !onSendToPassport) return;
    try {
      const dataUrl = await blobToDataUrl(activeItem.result.blob);
      onSendToPassport(dataUrl);
    } catch {
      setErrorMsg("Could not transfer image to Passport Photo Studio.");
    }
  };

  const handleSendToPdf = async () => {
    if (!onSendToPdf || queue.length === 0 || isSendingToPdf) return;
    setIsSendingToPdf(true);
    setErrorMsg(null);
    try {
      let targetItems: CompressQueueItem[];
      if (queue.length > 1) {
        const processed = await compressAllBatch();
        if (batchCancelRef.current || !mountedRef.current) return;
        const liveIds = new Set(queueRef.current.map((it) => it.id));
        targetItems = processed.filter((it) => liveIds.has(it.id) && it.result?.blob);
      } else if (activeItem?.result?.blob) {
        targetItems = [activeItem];
      } else {
        targetItems = [];
      }

      if (targetItems.length === 0) {
        setErrorMsg("Please wait for compression to finish before sending to Secure PDF.");
        return;
      }

      const pdfName =
        targetItems.length === 1
          ? `${targetItems[0].name}_compressed.pdf`
          : `Compressed_Images_${targetItems.length}_Pages.pdf`;

      const pdfFile = await buildPdfFileFromImages(
        targetItems.map((it) => ({ name: it.name, blob: it.result!.blob })),
        pdfName
      );
      onSendToPdf(pdfFile);
    } catch (err: any) {
      console.error("Send to PDF failed:", err);
      setErrorMsg("Could not generate PDF from compressed image(s).");
    } finally {
      setIsSendingToPdf(false);
    }
  };

  const applySmartPreset = (presetId: Exclude<PresetId, "custom">) => {
    const found = SMART_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    const cfg = found.apply();
    setActivePreset(presetId);
    setMode(cfg.mode);
    setFormat(cfg.format);
    setQuality(cfg.quality);
    setTargetKb(cfg.targetKb);
    setAutoResizeForTarget(cfg.autoResizeForTarget);
    setPngReducePalette(cfg.pngReducePalette);
    setPngColors(cfg.pngColors);
  };

  const resetSettingsToDefault = () => {
    applySmartPreset("web-balanced");
    setResizeEnabled(false);
    if (activeItem) {
      setTargetWidth(activeItem.width);
      setTargetHeight(activeItem.height);
    }
  };

  const removeQueueItem = (idToRemove: string) => {
    const current = queueRef.current;
    const target = current.find((it) => it.id === idToRemove);
    if (target) {
      if (target.sourceUrl.startsWith("blob:")) URL.revokeObjectURL(target.sourceUrl);
      if (target.result?.objectUrl) URL.revokeObjectURL(target.result.objectUrl);
    }
    const next = current.filter((it) => it.id !== idToRemove);
    if (activeId === idToRemove) {
      activeJobIdRef.current++;
      setActiveId(next[0]?.id ?? null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setErrorMsg(null);
    }
    setQueue(next);
  };

  const clearQueue = () => {
    batchCancelRef.current = true;
    activeJobIdRef.current++;
    for (const item of queueRef.current) {
      if (item.sourceUrl.startsWith("blob:")) URL.revokeObjectURL(item.sourceUrl);
      if (item.result?.objectUrl) URL.revokeObjectURL(item.result.objectUrl);
    }
    setQueue([]);
    setActiveId(null);
    setErrorMsg(null);
    setIsBatchRunning(false);
    setBatchProgress(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleWidthChange = (rawVal: string) => {
    const w = parseInt(rawVal, 10);
    setActivePreset("custom");
    if (!Number.isFinite(w) || w <= 0) {
      setTargetWidth(0);
      return;
    }
    const clampedW = Math.min(8000, w);
    setTargetWidth(clampedW);
    if (lockAspect && activeItem && activeItem.width > 0) {
      setTargetHeight(Math.max(1, Math.round((clampedW / activeItem.width) * activeItem.height)));
    }
  };

  const handleHeightChange = (rawVal: string) => {
    const h = parseInt(rawVal, 10);
    setActivePreset("custom");
    if (!Number.isFinite(h) || h <= 0) {
      setTargetHeight(0);
      return;
    }
    const clampedH = Math.min(8000, h);
    setTargetHeight(clampedH);
    if (lockAspect && activeItem && activeItem.height > 0) {
      setTargetWidth(Math.max(1, Math.round((clampedH / activeItem.height) * activeItem.width)));
    }
  };

  const applyScalePreset = (factorOrMaxEdge: { scale?: number; maxEdge?: number }) => {
    if (!activeItem) return;
    setActivePreset("custom");
    setResizeEnabled(true);
    if (factorOrMaxEdge.scale) {
      setTargetWidth(Math.max(16, Math.round(activeItem.width * factorOrMaxEdge.scale)));
      setTargetHeight(Math.max(16, Math.round(activeItem.height * factorOrMaxEdge.scale)));
    } else if (factorOrMaxEdge.maxEdge) {
      const maxEdge = factorOrMaxEdge.maxEdge;
      const longest = Math.max(activeItem.width, activeItem.height);
      const scale = longest > maxEdge ? maxEdge / longest : 1;
      setTargetWidth(Math.max(16, Math.round(activeItem.width * scale)));
      setTargetHeight(Math.max(16, Math.round(activeItem.height * scale)));
    }
  };

  const handleCopyCompressed = async () => {
    if (!activeItem?.result) return;
    try {
      let clipBlob = activeItem.result.blob;
      if (clipBlob.type !== "image/png") {
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error("Copy decode failed"));
          img.src = activeItem.result!.objectUrl;
        });
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext("2d")?.drawImage(img, 0, 0);
        const pngBlob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/png"));
        if (pngBlob) clipBlob = pngBlob;
      }
      await navigator.clipboard.write([new ClipboardItem({ [clipBlob.type]: clipBlob })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setErrorMsg("Clipboard copy is not permitted in this browser context. Use Download instead.");
    }
  };

  // Aggregate batch statistics
  const batchStats = useMemo(() => {
    let totalOrig = 0;
    let totalComp = 0;
    let doneCount = 0;
    for (const item of queue) {
      totalOrig += item.sourceBytes;
      if (item.result && item.resultSettingsKey === settingsKey) {
        totalComp += item.result.bytes;
        doneCount++;
      } else if (item.result) {
        totalComp += item.result.bytes;
      } else {
        totalComp += item.sourceBytes;
      }
    }
    const pct = totalOrig > 0 ? ((totalOrig - totalComp) / totalOrig) * 100 : 0;
    return { totalOrig, totalComp, doneCount, pct };
  }, [queue, settingsKey]);

  // =========================================================================
  // 1. EMPTY / UPLOAD VIEW (Drop, Browse, or Paste 1 or Multiple Images)
  // =========================================================================
  if (!activeItem) {
    return (
      <div className="studio-enter flex w-full flex-1 flex-col items-center justify-center px-2 py-3 sm:py-6">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              addFilesToQueue(e.target.files);
            }
            e.target.value = "";
          }}
        />

        <div className="w-full max-w-4xl space-y-4 sm:space-y-5">
          <div className="space-y-1 sm:space-y-1.5 text-center">
            <p className="text-[11px] sm:text-xs font-semibold text-amber-700 dark:text-amber-400">
              Exact KB Target · Batch ZIP · 100% Offline
            </p>
            <h2 className="text-xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              Image Compressor (MB → KB)
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 sm:text-sm">
              Shrink single or multiple photos to exact Government portal KB limits without losing crisp visual quality.
            </p>
          </div>

          {/* Quick Preset Pre-Selector before Upload (Clean 2x2 grid on mobile, inline flex on sm+) */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-center sm:gap-1.5">
            {SMART_PRESETS.map((preset) => {
              const isSelected = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => applySmartPreset(preset.id)}
                  className={`flex min-h-[44px] sm:min-h-0 flex-col sm:flex-row sm:items-center justify-center sm:justify-start cursor-pointer rounded-xl sm:rounded-lg border px-3 py-2 sm:py-1.5 text-left sm:text-center text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    isSelected
                      ? "border-amber-600 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                      : "border-slate-200 bg-white text-slate-600 hover:border-amber-400 hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  }`}
                >
                  <span className="truncate">{preset.label}</span>
                  <span className="sm:ml-1.5 font-mono text-[11px] tabular-nums">
                    {preset.hint}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragEnter={(e) => {
              e.preventDefault();
              emptyDragDepthRef.current += 1;
              setIsDragOver(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              emptyDragDepthRef.current = Math.max(0, emptyDragDepthRef.current - 1);
              if (emptyDragDepthRef.current === 0) setIsDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              emptyDragDepthRef.current = 0;
              setIsDragOver(false);
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                addFilesToQueue(e.dataTransfer.files);
              }
            }}
            className={`group cursor-pointer rounded-2xl border-2 border-dashed bg-white p-6 text-center transition-all dark:bg-zinc-900 sm:p-12 ${
              isDragOver
                ? "border-amber-500 bg-amber-50/45 ring-4 ring-amber-500/15 dark:bg-amber-950/25"
                : "border-slate-300 hover:border-amber-500 dark:border-zinc-700 dark:hover:border-amber-500"
            }`}
          >
            <div className="mx-auto mb-3 sm:mb-4 flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl border border-amber-200/70 bg-amber-50 text-amber-600 transition-transform group-hover:scale-105 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-400">
              <Minimize2 className="h-6 w-6 sm:h-7 sm:w-7" />
            </div>
            <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              {isDragOver ? (
                "Release to start compressing immediately"
              ) : (
                <>
                  <span className="sm:hidden">Upload 1 or Multiple Images</span>
                  <span className="hidden sm:inline">Drop, Browse, or Paste 1 or Multiple Images</span>
                </>
              )}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
              Supports JPG, PNG, WebP, AVIF
              <span className="hidden sm:inline">
                {" "}· Press{" "}
                <span className="font-mono font-semibold text-slate-700 dark:text-zinc-300">Ctrl+V</span> to paste · Drop multiple for Batch ZIP
              </span>
              <span className="sm:hidden"> · Select multiple for Batch ZIP</span>
            </p>

            <div className="mt-4 sm:mt-5 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-center gap-2.5">
              <span className="inline-flex min-h-[44px] sm:min-h-0 items-center justify-center gap-1.5 rounded-xl bg-amber-700 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition-colors group-hover:bg-amber-800">
                <Upload className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                Choose Image(s)
              </span>

              {currentPassportImage && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleLoadFromPassport();
                  }}
                  className="inline-flex min-h-[44px] sm:min-h-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <ImageIcon className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-amber-600" />
                  Use Active Passport Photo
                </button>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-center text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {/* Clean unboxed workflow summary */}
          <div className="flex flex-wrap items-center justify-center gap-x-3 sm:gap-x-4 gap-y-1.5 text-[11px] sm:text-xs text-slate-500 dark:text-zinc-400">
            <span>1-Click Presets &amp; Exact KB Target</span>
            <span className="hidden sm:inline" aria-hidden="true">·</span>
            <span>Batch Queue + ZIP Download</span>
            <span className="hidden sm:inline" aria-hidden="true">·</span>
            <span>Send to Passport / Secure PDF</span>
          </div>
        </div>
      </div>
    );
  }

  const activeResult = activeItem.result;
  const isEncodingActive = activeItem.status === "compressing";
  const savingsPct =
    activeResult && activeItem.sourceBytes > 0
      ? ((activeItem.sourceBytes - activeResult.bytes) / activeItem.sourceBytes) * 100
      : 0;
  const isOversize = Boolean(activeResult && activeResult.bytes > activeItem.sourceBytes);

  // =========================================================================
  // 2. ACTIVE STUDIO WORKSPACE (Compact Sidebar + Split Comparator + Optional Batch Strip)
  // =========================================================================
  return (
    <div
      className="flex flex-col md:flex-row gap-1.5 md:gap-2.5 lg:gap-3 w-full flex-1 h-full min-h-0 overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          addFilesToQueue(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            addFilesToQueue(e.target.files);
          }
          e.target.value = "";
        }}
      />

      {/* LEFT SIDEBAR: Simple Squoosh Controls + Presets (Collapsible bottom drawer on mobile so preview stays pinned on top) */}
      <div
        className={`${
          mobileToolsOpen ? "flex" : "hidden md:flex"
        } order-2 md:order-1 max-h-[45dvh] md:max-h-none md:w-[280px] lg:w-[316px] xl:w-[348px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
      >
        <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
          <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
            Compression &amp; Target KB Settings
          </span>
          <button
            type="button"
            onClick={() => setMobileToolsOpen(false)}
            className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-zinc-800 text-[11px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-0.5 cursor-pointer"
          >
            <ChevronDown className="w-3 h-3" />
            <span>Hide</span>
          </button>
        </div>
        <div className="p-3 sm:p-3.5 space-y-3 flex-1 overflow-y-auto">
          {/* Top Header */}
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
              <Minimize2 className="w-3.5 h-3.5 text-amber-600" />
              Compress Settings
            </span>
            <div className="flex items-center gap-2.5 text-[11px]">
              <button
                type="button"
                onClick={resetSettingsToDefault}
                className="font-semibold text-slate-500 hover:text-amber-600 dark:text-zinc-400 dark:hover:text-amber-400 cursor-pointer transition-colors"
              >
                Reset
              </button>
              <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={clearQueue}
                className="font-semibold text-red-500/80 hover:text-red-600 dark:text-red-400/80 dark:hover:text-red-300 cursor-pointer transition-colors"
              >
                Clear
              </button>
            </div>
          </div>

          {/* 1-Click Smart Presets (2x2 clean grid) */}
          <div className="grid grid-cols-2 gap-1.5">
            {SMART_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applySmartPreset(preset.id)}
                className={`px-2.5 py-1.5 rounded-lg border text-left cursor-pointer transition-colors ${
                  activePreset === preset.id
                    ? "border-amber-600 bg-amber-50/80 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300"
                    : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                }`}
              >
                <div className="text-[11px] font-bold leading-tight truncate">{preset.label}</div>
                <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                  {preset.hint}
                </div>
              </button>
            ))}
          </div>

          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-950 border border-slate-200/80 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => {
                setMode("quality");
                setActivePreset("custom");
              }}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                mode === "quality"
                  ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
              }`}
            >
              <Sliders className="w-3 h-3 shrink-0" />
              Quality Slider
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("target-kb");
                setActivePreset("custom");
              }}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                mode === "target-kb"
                  ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
              }`}
            >
              <Target className="w-3 h-3 shrink-0" />
              Exact Target KB
            </button>
          </div>

          {/* Format Selector */}
          <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
              Output Format
            </span>
            <div className={`grid gap-1.5 ${avifSupported ? "grid-cols-4" : "grid-cols-3"}`}>
              {(
                [
                  { id: "webp", label: "WebP", sub: "Best MB→KB" },
                  { id: "jpeg", label: "JPEG", sub: "Universal" },
                  { id: "png", label: "PNG", sub: "Sharp/Alpha" },
                  ...(avifSupported ? [{ id: "avif", label: "AVIF", sub: "Ultra Small" }] : []),
                ] as Array<{ id: CompressFormat; label: string; sub: string }>
              ).map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => {
                    setFormat(fmt.id);
                    setActivePreset("custom");
                  }}
                  className={`py-1.5 px-1.5 rounded-lg border text-center cursor-pointer transition-colors ${
                    format === fmt.id
                      ? "border-amber-600 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
                      : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                  }`}
                >
                  <div className="text-[11px] font-bold leading-tight">{fmt.label}</div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                    {fmt.sub}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Mode Controls */}
          {mode === "quality" ? (
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
              {format === "png" ? (
                <>
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                      Reduce Color Palette (Squoosh PNG)
                    </span>
                    <input
                      type="checkbox"
                      checked={pngReducePalette}
                      onChange={(e) => {
                        setPngReducePalette(e.target.checked);
                        setActivePreset("custom");
                      }}
                      className="w-4 h-4 accent-amber-600 cursor-pointer"
                    />
                  </label>
                  {pngReducePalette && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-600 dark:text-zinc-400 font-medium">
                          Palette Colors
                        </span>
                        <span className="font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                          {pngColors} colors
                        </span>
                      </div>
                      <input
                        type="range"
                        min={16}
                        max={256}
                        step={8}
                        value={pngColors}
                        onChange={(e) => {
                          setPngColors(Number(e.target.value));
                          setActivePreset("custom");
                        }}
                        className="w-full h-1.5 accent-amber-600 cursor-pointer"
                      />
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-600 dark:text-zinc-400 font-semibold">
                      Quality
                    </span>
                    <span className="font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                      {quality}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={1}
                    value={quality}
                    onChange={(e) => {
                      setQuality(Number(e.target.value));
                      setActivePreset("custom");
                    }}
                    className="w-full h-1.5 accent-amber-600 cursor-pointer"
                  />
                  <div className="flex justify-between text-[11px] text-slate-400">
                    <span>Smallest KB</span>
                    <span>Balanced (75–85%)</span>
                    <span>Max Detail</span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
                  Target Max Size (KB)
                </span>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={10}
                    max={10000}
                    value={targetKb}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      setActivePreset("custom");
                      setTargetKb(Number.isFinite(val) ? Math.max(10, Math.min(10000, val)) : 100);
                    }}
                    aria-label="Target size in KB"
                    className="w-20 px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs font-mono font-bold text-right text-slate-900 dark:text-zinc-100 tabular-nums focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                  <span className="text-[11px] font-mono font-semibold text-slate-500">KB</span>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {TARGET_KB_PRESETS.map((kb) => (
                  <button
                    key={kb}
                    type="button"
                    onClick={() => {
                      setTargetKb(kb);
                      setActivePreset("custom");
                    }}
                    className={`py-1 rounded-lg border text-[11px] font-mono font-semibold cursor-pointer transition-colors tabular-nums ${
                      targetKb === kb
                        ? "border-amber-600 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300"
                        : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    {kb} KB
                  </button>
                ))}
              </div>

              <label className="flex items-start gap-2 pt-0.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoResizeForTarget}
                  onChange={(e) => {
                    setAutoResizeForTarget(e.target.checked);
                    setActivePreset("custom");
                  }}
                  className="w-3.5 h-3.5 mt-0.5 accent-amber-600 cursor-pointer shrink-0"
                />
                <span className="text-[11px] text-slate-600 dark:text-zinc-400 leading-snug">
                  Smart auto-scale if needed (keeps high sharpness on huge MB files)
                </span>
              </label>
            </div>
          )}

          {/* Collapsible Advanced Resize Dimensions */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-950/60 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvancedResize((v) => !v)}
              aria-expanded={showAdvancedResize}
              className="flex min-h-[38px] w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-slate-100/70 dark:hover:bg-zinc-900/70"
            >
              <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-200 shrink-0">
                Advanced Resize
              </span>
              <span className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                <span className="truncate">
                  {resizeEnabled
                    ? `${targetWidth || activeItem.width}×${targetHeight || activeItem.height}px`
                    : `Original (${activeItem.width}×${activeItem.height})`}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                    showAdvancedResize ? "rotate-180" : ""
                  }`}
                />
              </span>
            </button>

            {showAdvancedResize && (
              <div className="space-y-2 border-t border-slate-200/70 px-2.5 pb-2.5 pt-2 dark:border-zinc-800">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Enable Custom Dimensions
                  </span>
                  <input
                    type="checkbox"
                    checked={resizeEnabled}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setResizeEnabled(checked);
                      if (!checked) {
                        setTargetWidth(activeItem.width);
                        setTargetHeight(activeItem.height);
                      }
                    }}
                    className="w-4 h-4 accent-amber-600 cursor-pointer"
                  />
                </label>

                {resizeEnabled && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <div className="flex-1">
                        <label className="text-[11px] text-slate-500 block mb-0.5">Width (px)</label>
                        <input
                          type="number"
                          min={16}
                          max={8000}
                          value={targetWidth || ""}
                          onChange={(e) => handleWidthChange(e.target.value)}
                          className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-mono font-bold tabular-nums focus:outline-none focus:ring-1 focus:ring-amber-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setLockAspect((prev) => !prev)}
                        title={lockAspect ? "Aspect ratio locked" : "Aspect ratio unlocked"}
                        className={`mt-4 p-1.5 rounded-lg border cursor-pointer transition-colors ${
                          lockAspect
                            ? "border-amber-500/60 bg-amber-50 dark:bg-amber-950/30 text-amber-600 dark:text-amber-400"
                            : "border-slate-200 dark:border-zinc-700 text-slate-400"
                        }`}
                      >
                        {lockAspect ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                      </button>
                      <div className="flex-1">
                        <label className="text-[11px] text-slate-500 block mb-0.5">Height (px)</label>
                        <input
                          type="number"
                          min={16}
                          max={8000}
                          value={targetHeight || ""}
                          onChange={(e) => handleHeightChange(e.target.value)}
                          className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-mono font-bold tabular-nums focus:outline-none focus:ring-1 focus:ring-amber-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-1">
                      {[
                        { label: "100%", action: () => applyScalePreset({ scale: 1 }) },
                        { label: "75%", action: () => applyScalePreset({ scale: 0.75 }) },
                        { label: "50%", action: () => applyScalePreset({ scale: 0.5 }) },
                        { label: "1280px", action: () => applyScalePreset({ maxEdge: 1280 }) },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={preset.action}
                          className="py-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500 text-[11px] font-mono font-semibold text-slate-700 dark:text-zinc-300 cursor-pointer transition-colors"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Smart Oversize Protection Advisory */}
          {isOversize && !isEncodingActive && (
            <div className="p-2.5 rounded-xl border border-amber-300/70 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 space-y-1.5">
              <div className="flex items-start gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>Output is larger than the original file at these settings.</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMode("quality");
                  setFormat("webp");
                  setQuality(75);
                  setActivePreset("custom");
                }}
                className="w-full py-1 px-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold cursor-pointer transition-colors"
              >
                Auto-Optimize with WebP (75%)
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-[11px] font-medium text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}
        </div>

        {/* BOTTOM PINNED METRICS + DOWNLOAD + CROSS-STUDIO HANDOFF */}
        <div className="p-3.5 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 space-y-2 shrink-0">
          {/* Crisp Tabular Before -> After Comparison */}
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <div className="text-[11px] text-slate-500 dark:text-zinc-400">Original</div>
              <div className="font-mono font-bold text-slate-700 dark:text-zinc-200 tabular-nums">
                {formatBytes(activeItem.sourceBytes)}
              </div>
              <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                {activeItem.width}×{activeItem.height}
              </div>
            </div>

            <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />

            <div className="text-right min-w-0">
              <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center justify-end gap-1">
                <span>Compressed</span>
                {activeResult && (
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      savingsPct >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-amber-600 dark:text-amber-400"
                    }`}
                  >
                    {savingsPct >= 0
                      ? `-${savingsPct.toFixed(1)}%`
                      : `+${Math.abs(savingsPct).toFixed(1)}%`}
                  </span>
                )}
              </div>
              <div className="font-mono font-extrabold text-sm text-amber-600 dark:text-amber-400 tabular-nums">
                {isEncodingActive && !activeResult
                  ? "..."
                  : activeResult
                  ? formatBytes(activeResult.bytes)
                  : "—"}
              </div>
              {activeResult && (
                <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {activeResult.width}×{activeResult.height} ·{" "}
                  {activeResult.mimeType === "image/png"
                    ? activeResult.usedColors
                      ? `${activeResult.usedColors}c`
                      : "Lossless"
                    : `Q${activeResult.usedQuality}%`}
                </div>
              )}
            </div>
          </div>

          {/* Primary Download + 1-Tap Share Row */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!activeResult || isEncodingActive}
              onClick={handleDownloadActive}
              data-tip="Download compressed image (Ctrl+S)"
              data-tip-pos="top"
              className="flex-1 py-2.5 px-3 bg-amber-700 hover:bg-amber-800 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
            >
              {isEncodingActive ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Compressing...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    Download{" "}
                    {activeResult ? `${formatBytes(activeResult.bytes)} (.${activeResult.extension})` : "Image"}
                  </span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={!activeResult || isEncodingActive}
              onClick={() => {
                if (!activeResult || !activeItem) return;
                const base = activeItem.name.replace(/\.[^.]+$/, "");
                shareOrDownloadBlob(
                  activeResult.blob,
                  `${base}_${Math.round(activeResult.bytes / 1024)}KB.${activeResult.extension}`,
                  "Compressed Photo"
                );
              }}
              data-tip="Share to WhatsApp / Apps"
              data-tip-pos="top"
              data-tip-align="right"
              aria-label="Share compressed image"
              className="py-2.5 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors disabled:opacity-50 shrink-0"
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>

          {/* Secondary Utility Row */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!activeResult || isEncodingActive}
              onClick={handleCopyCompressed}
              className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Image</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Image(s)</span>
            </button>
          </div>

          {/* Cross-Studio Handoff Row */}
          {(onSendToPassport || onSendToPdf) && (
            <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-200/70 dark:border-zinc-800">
              {onSendToPassport && (
                <button
                  type="button"
                  disabled={!activeResult || isEncodingActive}
                  onClick={handleSendActiveToPassport}
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 hover:border-amber-500 text-[11px] font-semibold text-slate-700 dark:text-zinc-300 flex items-center justify-center gap-1 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  <Printer className="w-3 h-3 text-amber-600 shrink-0" />
                  <span>→ Passport</span>
                </button>
              )}
              {onSendToPdf && (
                <button
                  type="button"
                  disabled={!activeResult || isEncodingActive || isSendingToPdf}
                  onClick={handleSendToPdf}
                  className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 hover:border-amber-500 text-[11px] font-semibold text-slate-700 dark:text-zinc-300 flex items-center justify-center gap-1 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {isSendingToPdf ? (
                    <Loader2 className="w-3 h-3 animate-spin text-amber-600 shrink-0" />
                  ) : (
                    <FileSignature className="w-3 h-3 text-amber-600 shrink-0" />
                  )}
                  <span>{queue.length > 1 ? `→ PDF (${queue.length})` : "→ Secure PDF"}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT WORKSPACE: Interactive Split Comparator + Progressive Batch Filmstrip (Pinned on top on mobile) */}
      <div className="order-1 md:order-2 flex-1 min-w-0 min-h-0 h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex flex-col overflow-hidden">
        {/* Stage Header Bar */}
        <div className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-1.5 sm:gap-2 shrink-0">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 text-xs">
            <span className="font-bold text-slate-800 dark:text-zinc-100 truncate max-w-[110px] sm:max-w-[180px]">
              {activeItem.name}
            </span>
            <span className="hidden sm:inline text-slate-300 dark:text-zinc-700" aria-hidden="true">·</span>
            <span className="hidden sm:inline text-slate-500 dark:text-zinc-400 text-[11px] whitespace-nowrap">
              Hold <span className="font-mono font-semibold text-slate-700 dark:text-zinc-300">Space</span> for Original
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {activeItem.exifMetadata && (
              <PhotoMetadataPanel
                metadata={activeItem.exifMetadata}
                intendedWidthMm={102}
                intendedHeightMm={152}
                variant="popover"
                allowPrintSizeSelect
              />
            )}

            {/* Hold to Peek Original */}
            <button
              type="button"
              onPointerDown={() => setIsHoldingOriginal(true)}
              onPointerUp={() => setIsHoldingOriginal(false)}
              onPointerLeave={() => setIsHoldingOriginal(false)}
              className={`min-h-[32px] sm:min-h-0 px-2 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap select-none ${
                isHoldingOriginal
                  ? "border-amber-700 bg-amber-700 text-white"
                  : "border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
              }`}
              data-tip="Hold (or Spacebar) to see Original"
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="sm:hidden">Original</span>
              <span className="hidden sm:inline">Hold: Original</span>
            </button>

            {/* Split View Toggle */}
            <button
              type="button"
              onClick={() => setSplitView((prev) => !prev)}
              data-tip={splitView ? "Turn Off Split Compare" : "Before / After Split Compare"}
              className={`min-h-[32px] sm:min-h-0 px-2 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                splitView
                  ? "border-amber-600 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300"
                  : "border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Split</span>
            </button>

            {/* Zoom Controls */}
            <div className="hidden sm:flex items-center gap-0.5 bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg p-0.5">
              <button
                type="button"
                aria-label="Zoom out"
                data-tip="Zoom Out"
                onClick={() => applyZoom(-0.5)}
                className="p-1 rounded hover:bg-white dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 text-[11px] font-mono font-semibold text-slate-700 dark:text-zinc-200 tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                data-tip="Zoom In"
                data-tip-align="right"
                onClick={() => applyZoom(0.5)}
                className="p-1 rounded hover:bg-white dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {zoom > 1 && (
                <button
                  type="button"
                  aria-label="Reset zoom"
                  data-tip="Reset Zoom (100%)"
                  data-tip-align="right"
                  onClick={() => {
                    zoomRef.current = 1;
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="p-1 rounded hover:bg-white dark:hover:bg-zinc-800 text-slate-500 dark:text-zinc-400 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Dedicated Non-Overlapping Mobile Size Comparison Strip (keeps badges completely clear of the split handle) */}
        <div className="flex md:hidden items-center justify-between gap-2 px-2.5 py-1.5 border-b border-slate-200/80 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/70 text-[11px] font-mono tabular-nums shrink-0">
          <span className="inline-flex items-center gap-1 rounded-md bg-slate-900 dark:bg-zinc-800 px-2 py-0.5 text-white">
            Orig · {formatBytes(activeItem.sourceBytes)}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-amber-700 px-2 py-0.5 text-white font-semibold">
            {isEncodingActive ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Encoding...</span>
              </>
            ) : activeResult ? (
              <span>
                Out · {formatBytes(activeResult.bytes)} (
                {savingsPct >= 0
                  ? `-${savingsPct.toFixed(0)}%`
                  : `+${Math.abs(savingsPct).toFixed(0)}%`}
                )
              </span>
            ) : (
              <span>Preparing...</span>
            )}
          </span>
        </div>

        {/* Interactive Split-Screen Viewport */}
        <div
          ref={stageRef}
          onPointerDown={(e) => {
            if (zoom > 1) {
              isPanningRef.current = true;
              panStartRef.current = { x: e.clientX, y: e.clientY, origX: pan.x, origY: pan.y };
            }
          }}
          className={`relative flex-1 overflow-hidden select-none flex items-center justify-center bg-slate-100 dark:bg-zinc-950 ${
            zoom > 1 ? "cursor-grab active:cursor-grabbing" : ""
          } ${isDragOver ? "ring-2 ring-inset ring-amber-500" : ""}`}
          style={{
            backgroundImage: "radial-gradient(rgba(148,163,184,0.22) 1px, transparent 1px)",
            backgroundSize: "16px 16px",
          }}
        >
          {/* Floating Corner Readouts (Desktop md+ only, raised to z-30 above split line) */}
          {(splitView || isHoldingOriginal) && (
            <div className="hidden md:block absolute top-3 left-3 z-30 px-2.5 py-1 rounded-lg bg-black/75 text-white text-[11px] font-mono tabular-nums pointer-events-none">
              Original · {formatBytes(activeItem.sourceBytes)}
            </div>
          )}

          {!isHoldingOriginal && (
            <div className="hidden md:flex absolute top-3 right-3 z-30 px-2.5 py-1 rounded-lg bg-amber-700/95 text-white text-[11px] font-mono tabular-nums pointer-events-none items-center gap-1.5">
              {isEncodingActive ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Encoding...</span>
                </>
              ) : activeResult ? (
                <span>
                  Compressed · {formatBytes(activeResult.bytes)} (
                  {savingsPct >= 0
                    ? `-${savingsPct.toFixed(0)}%`
                    : `+${Math.abs(savingsPct).toFixed(0)}%`}
                  )
                </span>
              ) : (
                <span>Preparing...</span>
              )}
            </div>
          )}

          {/* Base Layer: Compressed Output (or Full Original when holding Space / Hold button) */}
          <div
            className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "center center",
              transition: isPanningRef.current ? "none" : "transform 110ms ease-out",
            }}
          >
            <img
              src={isHoldingOriginal ? activeItem.sourceUrl : activeResult?.objectUrl || activeItem.sourceUrl}
              alt={isHoldingOriginal ? "Original preview" : "Compressed preview"}
              draggable={false}
              className="w-full h-full object-contain rounded-lg drop-shadow-md pointer-events-none"
            />
          </div>

          {/* Top Clipped Layer: Original Image (Pixel-locked to splitPct% at every zoom & pan level) */}
          {splitView && !isHoldingOriginal && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
              }}
            >
              <div
                className="absolute inset-0 flex items-center justify-center p-4"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: "center center",
                  transition: isPanningRef.current ? "none" : "transform 110ms ease-out",
                }}
              >
                <img
                  src={activeItem.sourceUrl}
                  alt="Original preview"
                  draggable={false}
                  className="w-full h-full object-contain rounded-lg pointer-events-none"
                />
              </div>
            </div>
          )}

          {/* Draggable Vertical Split Handle */}
          {splitView && !isHoldingOriginal && (
            <div
              role="slider"
              tabIndex={0}
              aria-label="Before and after split position"
              aria-valuemin={2}
              aria-valuemax={98}
              aria-valuenow={Math.round(splitPct)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  e.stopPropagation();
                  setSplitPct((p) => Math.max(2, p - 3));
                }
                if (e.key === "ArrowRight") {
                  e.stopPropagation();
                  setSplitPct((p) => Math.min(98, p + 3));
                }
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                isDraggingSplitRef.current = true;
                updateSplitFromClientX(e.clientX);
              }}
              style={{ left: `${splitPct}%` }}
              className="absolute top-0 bottom-0 z-20 -translate-x-1/2 w-8 flex items-center justify-center cursor-ew-resize group rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              <div className="w-0.5 h-full bg-white shadow-[0_0_8px_rgba(0,0,0,0.65)]" />
              <div className="absolute top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white dark:bg-zinc-900 border-2 border-amber-500 shadow-lg flex items-center justify-center text-amber-600 dark:text-amber-400 group-hover:scale-110 transition-transform">
                <Columns2 className="w-3.5 h-3.5" />
              </div>
            </div>
          )}

          {/* Target-KB Auto-Scale Hint */}
          {mode === "target-kb" && activeResult && !activeResult.hitTargetKb && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-lg bg-zinc-900/90 text-amber-300 text-[11px] font-medium flex items-center gap-1.5 shadow-lg">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>
                Enable "Smart auto-scale" or switch to WebP to reach under {targetKb} KB cleanly.
              </span>
            </div>
          )}
        </div>

        {/* PROGRESSIVE BATCH FILMSTRIP BAR (Only rendered when 2+ images are in queue!) */}
        {queue.length >= 2 && (
          <div className="border-t border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-950/80 px-3 py-2 space-y-2 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 font-mono tabular-nums text-slate-600 dark:text-zinc-300">
                <span className="font-bold text-slate-800 dark:text-zinc-100">
                  Batch Queue ({queue.length})
                </span>
                <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">·</span>
                <span>
                  {formatBytes(batchStats.totalOrig)} → {formatBytes(batchStats.totalComp)}
                </span>
                <span
                  className={`font-bold ${
                    batchStats.pct >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-amber-600 dark:text-amber-400"
                  }`}
                >
                  ({batchStats.pct >= 0 ? `-${batchStats.pct.toFixed(0)}%` : `+${Math.abs(batchStats.pct).toFixed(0)}%`})
                </span>
                {batchProgress && (
                  <span className="text-amber-600 dark:text-amber-400 font-semibold">
                    · {batchProgress.done}/{batchProgress.total}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isBatchRunning}
                  onClick={() => compressAllBatch()}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-amber-500 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {isBatchRunning ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin text-amber-600" />
                      <span>Compressing All...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3 h-3 text-amber-600" />
                      <span>Compress All</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={isExportingZip || isBatchRunning}
                  onClick={handleDownloadAllZip}
                  className="px-2.5 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {isExportingZip ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Packing ZIP...</span>
                    </>
                  ) : (
                    <>
                      <Archive className="w-3 h-3" />
                      <span>Download All (.zip)</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Horizontal Scrollable Filmstrip */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {queue.map((item) => {
                const isSelected = item.id === activeItem.id;
                const itemSavings =
                  item.result && item.sourceBytes > 0
                    ? Math.round(((item.sourceBytes - item.result.bytes) / item.sourceBytes) * 100)
                    : null;
                const isStale = item.result && item.resultSettingsKey !== settingsKey;

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      setActiveId(item.id);
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    className={`relative group flex items-center gap-2 pr-6 pl-1.5 py-1 rounded-lg border shrink-0 cursor-pointer transition-colors ${
                      isSelected
                        ? "border-amber-600 bg-amber-50/70 dark:bg-amber-950/30"
                        : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <img
                      src={item.sourceUrl}
                      alt={item.name}
                      className="w-8 h-8 rounded object-cover bg-slate-100 dark:bg-zinc-800 shrink-0"
                    />
                    <div className="min-w-0 max-w-[100px]">
                      <div className="text-[11px] font-semibold text-slate-800 dark:text-zinc-200 truncate">
                        {item.name}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                        {item.status === "compressing" ? (
                          <span className="text-amber-600 dark:text-amber-400">Encoding...</span>
                        ) : item.result ? (
                          <>
                            <span>{formatBytes(item.result.bytes)}</span>
                            {itemSavings !== null && (
                              <span
                                className={
                                  isStale
                                    ? "text-slate-400"
                                    : itemSavings >= 0
                                    ? "text-emerald-600 dark:text-emerald-400 font-bold"
                                    : "text-amber-600"
                                }
                              >
                                {itemSavings >= 0 ? `-${itemSavings}%` : `+${Math.abs(itemSavings)}%`}
                              </span>
                            )}
                          </>
                        ) : (
                          <span>{formatBytes(item.sourceBytes)}</span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${item.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeQueueItem(item.id);
                      }}
                      className="absolute top-1 right-1 p-0.5 rounded text-slate-400 hover:text-red-500 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-[42px] px-2.5 rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 hover:border-amber-500 text-[11px] font-semibold text-slate-500 hover:text-amber-600 dark:text-zinc-400 dark:hover:text-amber-400 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
          </div>
        )}
        {/* Sticky Mobile Quick-Action Bar (Immediate Settings + Download + Share access without hunting) */}
        <div className="flex md:hidden items-center gap-1.5 px-2.5 py-2 border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shrink-0">
          <button
            type="button"
            onClick={() => setMobileToolsOpen((v) => !v)}
            className={`min-h-[42px] px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
              mobileToolsOpen
                ? "bg-amber-50 border-amber-500 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200"
            }`}
          >
            {mobileToolsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <Sliders className="w-3.5 h-3.5 text-amber-600" />}
            <span>{mobileToolsOpen ? "Hide" : "Settings"}</span>
          </button>

          <button
            type="button"
            disabled={!activeResult || isEncodingActive}
            onClick={handleDownloadActive}
            className="flex-1 min-h-[42px] px-3 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 shadow-xs min-w-0"
          >
            {isEncodingActive ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Compressing...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  Download {activeResult ? formatBytes(activeResult.bytes) : "Image"}
                </span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!activeResult || isEncodingActive}
            onClick={() => {
              if (!activeResult || !activeItem) return;
              const base = activeItem.name.replace(/\.[^.]+$/, "");
              shareOrDownloadBlob(
                activeResult.blob,
                `${base}_${Math.round(activeResult.bytes / 1024)}KB.${activeResult.extension}`,
                "Compressed Photo"
              );
            }}
            aria-label="Share compressed image"
            className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
          >
            <Share2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

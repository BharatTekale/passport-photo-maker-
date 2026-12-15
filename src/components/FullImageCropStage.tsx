/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useImperativeHandle,
  forwardRef,
} from "react";
import {
  Check,
  Lock,
  Unlock,
  RotateCcw,
  RotateCw,
  Maximize2,
  Move,
} from "lucide-react";
import { useRegisterStudioHistory } from "../utils/studioUndoBus";
import { detectPortraitFramingBox } from "../utils/neuralSegmentation";

export interface NormalizedCropRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export interface FullImageCropStageHandle {
  applyCrop: () => void;
  resetSelection: () => void;
  /** Build the cropped 300-DPI-ready data URL without mutating studio state. */
  getCroppedDataUrl: () => string | null;
  /** Build the cropped data URL together with the original cropped pixel dimensions. */
  getCroppedCapture?: () => {
    dataUrl: string;
    sourceWidth: number;
    sourceHeight: number;
    rect: NormalizedCropRect;
  } | null;
}

interface FullImageCropStageProps {
  sourceImage: string;
  targetWidthMm: number;
  targetHeightMm: number;
  initialRect?: NormalizedCropRect | null;
  lockAspect: boolean;
  onLockAspectChange: (locked: boolean) => void;
  rotation90: 0 | 90 | 180 | 270;
  onRotation90Change: (rot: 0 | 90 | 180 | 270) => void;
  showGuides: boolean;
  onRectChange?: (rect: NormalizedCropRect) => void;
  onApplyCrop: (
    croppedDataUrl: string,
    rect: NormalizedCropRect,
    croppedDims: { width: number; height: number }
  ) => void;
  onSwitchToFrame: () => void;
}

type DragHandle = "move" | "draw" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const MIN_NORM = 0.04;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function buildCenteredCropRect(
  imgW: number,
  imgH: number,
  targetAspect: number,
  lockAspect: boolean
): NormalizedCropRect {
  if (!lockAspect || imgW <= 0 || imgH <= 0 || targetAspect <= 0) {
    return { x: 0.1, y: 0.08, w: 0.8, h: 0.84 };
  }
  const imgAspect = imgW / imgH;
  const normAspect = targetAspect / imgAspect; // w_norm / h_norm

  let w = 0.78;
  let h = w / normAspect;
  if (h > 0.84) {
    h = 0.84;
    w = h * normAspect;
  }
  if (w > 0.84) {
    w = 0.84;
    h = w / normAspect;
  }
  w = clamp(w, MIN_NORM, 1);
  h = clamp(h, MIN_NORM, 1);
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    w,
    h,
  };
}

function snapRectToAspect(
  rect: NormalizedCropRect,
  imgW: number,
  imgH: number,
  targetAspect: number
): NormalizedCropRect {
  if (imgW <= 0 || imgH <= 0 || targetAspect <= 0) return rect;
  const normAspect = targetAspect / (imgW / imgH);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;

  // Try preserving area/height first, then clamp inside [0, 1]
  let w = rect.w;
  let h = w / normAspect;
  if (h > 1) {
    h = 1;
    w = h * normAspect;
  }
  if (w > 1) {
    w = 1;
    h = w / normAspect;
  }
  w = Math.max(MIN_NORM, w);
  h = Math.max(MIN_NORM, h);

  const x = clamp(cx - w / 2, 0, Math.max(0, 1 - w));
  const y = clamp(cy - h / 2, 0, Math.max(0, 1 - h));
  return { x, y, w, h };
}

export const FullImageCropStage = forwardRef<FullImageCropStageHandle, FullImageCropStageProps>(
  (
    {
      sourceImage,
      targetWidthMm,
      targetHeightMm,
      initialRect,
      lockAspect,
      onLockAspectChange,
      rotation90,
      onRotation90Change,
      showGuides,
      onRectChange,
      onApplyCrop,
      onSwitchToFrame,
    },
    ref
  ) => {
    const [orientedDataUrl, setOrientedDataUrl] = useState<string>(sourceImage);
    const [naturalDims, setNaturalDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
    const [stageArea, setStageArea] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
    const stageAreaRef = useRef<HTMLDivElement | null>(null);

    // Measure the free space so the full photo always fits on screen — including
    // small phones and when the mobile tool sheet reduces the stage height.
    useEffect(() => {
      const el = stageAreaRef.current;
      if (!el) return;
      const update = () => {
        const r = el.getBoundingClientRect();
        setStageArea({
          w: Math.max(0, Math.floor(r.width)),
          h: Math.max(0, Math.floor(r.height)),
        });
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      window.addEventListener("orientationchange", update);
      return () => {
        ro.disconnect();
        window.removeEventListener("orientationchange", update);
      };
    }, []);
    const [cropRect, setCropRect] = useState<NormalizedCropRect>(
      initialRect || { x: 0.15, y: 0.1, w: 0.7, h: 0.8 }
    );
    const [isApplying, setIsApplying] = useState(false);

    const containerRef = useRef<HTMLDivElement | null>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);
    const cropRectRef = useRef<NormalizedCropRect>(cropRect);
    cropRectRef.current = cropRect;
    const rotation90Ref = useRef<0 | 90 | 180 | 270>(rotation90);
    rotation90Ref.current = rotation90;
    const onRectChangeRef = useRef(onRectChange);
    onRectChangeRef.current = onRectChange;

    type CropHistoryEntry = {
      rect: NormalizedCropRect;
      rotation90: 0 | 90 | 180 | 270;
    };
    const [undoStack, setUndoStack] = useState<CropHistoryEntry[]>([]);
    const [redoStack, setRedoStack] = useState<CropHistoryEntry[]>([]);
    const undoStackRef = useRef<CropHistoryEntry[]>(undoStack);
    undoStackRef.current = undoStack;
    const redoStackRef = useRef<CropHistoryEntry[]>(redoStack);
    redoStackRef.current = redoStack;
    const pendingRestoredRectRef = useRef<NormalizedCropRect | null>(null);

    const pushHistorySnapshot = useCallback(
      (snapshot: CropHistoryEntry) => {
        const last = undoStackRef.current[undoStackRef.current.length - 1];
        if (
          last &&
          last.rotation90 === snapshot.rotation90 &&
          Math.abs(last.rect.x - snapshot.rect.x) < 0.0005 &&
          Math.abs(last.rect.y - snapshot.rect.y) < 0.0005 &&
          Math.abs(last.rect.w - snapshot.rect.w) < 0.0005 &&
          Math.abs(last.rect.h - snapshot.rect.h) < 0.0005
        ) {
          return;
        }
        const nextUndo = [
          ...undoStackRef.current.slice(-39),
          { rect: { ...snapshot.rect }, rotation90: snapshot.rotation90 },
        ];
        undoStackRef.current = nextUndo;
        redoStackRef.current = [];
        setUndoStack(nextUndo);
        setRedoStack([]);
      },
      []
    );

    const handleUndo = useCallback(() => {
      const stack = undoStackRef.current;
      if (stack.length === 0) return;
      const previous = stack[stack.length - 1];
      const current: CropHistoryEntry = {
        rect: { ...cropRectRef.current },
        rotation90: rotation90Ref.current,
      };
      const nextUndo = stack.slice(0, -1);
      const nextRedo = [...redoStackRef.current.slice(-39), current];
      undoStackRef.current = nextUndo;
      redoStackRef.current = nextRedo;
      setUndoStack(nextUndo);
      setRedoStack(nextRedo);

      if (previous.rotation90 !== rotation90Ref.current) {
        pendingRestoredRectRef.current = { ...previous.rect };
        onRotation90Change(previous.rotation90);
      } else {
        setCropRect(previous.rect);
        onRectChange?.(previous.rect);
      }
    }, [onRotation90Change, onRectChange]);

    const handleRedo = useCallback(() => {
      const stack = redoStackRef.current;
      if (stack.length === 0) return;
      const next = stack[stack.length - 1];
      const current: CropHistoryEntry = {
        rect: { ...cropRectRef.current },
        rotation90: rotation90Ref.current,
      };
      const nextRedo = stack.slice(0, -1);
      const nextUndo = [...undoStackRef.current.slice(-39), current];
      redoStackRef.current = nextRedo;
      undoStackRef.current = nextUndo;
      setRedoStack(nextRedo);
      setUndoStack(nextUndo);

      if (next.rotation90 !== rotation90Ref.current) {
        pendingRestoredRectRef.current = { ...next.rect };
        onRotation90Change(next.rotation90);
      } else {
        setCropRect(next.rect);
        onRectChange?.(next.rect);
      }
    }, [onRotation90Change, onRectChange]);

    useRegisterStudioHistory({
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undo: handleUndo,
      redo: handleRedo,
      label: "Mouse Crop",
    });

    const dragRef = useRef<{
      handle: DragHandle;
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startNormX: number;
      startNormY: number;
      startRect: NormalizedCropRect;
      moved: boolean;
    } | null>(null);

    const targetAspect =
      targetWidthMm > 0 && targetHeightMm > 0 ? targetWidthMm / targetHeightMm : 35 / 45;

    // Produce upright/rotated full image data URL whenever sourceImage or rotation90 changes
    useEffect(() => {
      let cancelled = false;
      if (!sourceImage) return;

      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        const srcW = img.naturalWidth;
        const srcH = img.naturalHeight;
        if (!srcW || !srcH) return;

        if (rotation90 === 0) {
          setOrientedDataUrl(sourceImage);
          setNaturalDims({ w: srcW, h: srcH });
          return;
        }

        const swap = rotation90 === 90 || rotation90 === 270;
        const outW = swap ? srcH : srcW;
        const outH = swap ? srcW : srcH;
        const canvas = document.createElement("canvas");
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.translate(outW / 2, outH / 2);
        ctx.rotate((rotation90 * Math.PI) / 180);
        ctx.drawImage(img, -srcW / 2, -srcH / 2);
        const rotatedUrl = canvas.toDataURL("image/png");
        canvas.width = 0;
        canvas.height = 0;

        if (!cancelled) {
          setOrientedDataUrl(rotatedUrl);
          setNaturalDims({ w: outW, h: outH });
        }
      };
      img.src = sourceImage;

      return () => {
        cancelled = true;
      };
    }, [sourceImage, rotation90]);

    // Initialize centered crop box when image dimensions load (or restore remembered rect).
    const initializedForKeyRef = useRef<string>("");
    const smartFramedForKeyRef = useRef<string>("");
    const skipSmartFrameRef = useRef<boolean>(false);
    const userInteractedRef = useRef<boolean>(false);
    useEffect(() => {
      if (!naturalDims.w || !naturalDims.h) return;
      const key = `${sourceImage.length}:${sourceImage.slice(-24)}:${rotation90}`;
      if (initializedForKeyRef.current === key) return;
      initializedForKeyRef.current = key;
      userInteractedRef.current = false;

      if (pendingRestoredRectRef.current) {
        skipSmartFrameRef.current = true;
        const restored = pendingRestoredRectRef.current;
        pendingRestoredRectRef.current = null;
        setCropRect(restored);
        onRectChangeRef.current?.(restored);
        return;
      }

      if (initialRect && rotation90 === 0) {
        skipSmartFrameRef.current = true;
        const next = lockAspect
          ? snapRectToAspect(initialRect, naturalDims.w, naturalDims.h, targetAspect)
          : initialRect;
        setCropRect(next);
        onRectChangeRef.current?.(next);
        return;
      }

      skipSmartFrameRef.current = false;
      const next = buildCenteredCropRect(naturalDims.w, naturalDims.h, targetAspect, lockAspect);
      setCropRect(next);
      onRectChangeRef.current?.(next);
    }, [naturalDims.w, naturalDims.h, sourceImage, rotation90, initialRect, lockAspect, targetAspect]);

    // Refine initial framing on full-body / wide portraits once dimensions are ready,
    // without cancelling when Effect 1 notifies onRectChange.
    useEffect(() => {
      if (!naturalDims.w || !naturalDims.h || rotation90 !== 0 || skipSmartFrameRef.current) return;
      const key = `${sourceImage.length}:${sourceImage.slice(-24)}`;
      if (smartFramedForKeyRef.current === key) return;

      let cancelled = false;
      const probe = new Image();
      probe.onload = async () => {
        if (cancelled || userInteractedRef.current) return;
        try {
          const box = await detectPortraitFramingBox(probe);
          if (cancelled || userInteractedRef.current || !box) return;
          smartFramedForKeyRef.current = key;
          if (box.headHeightRatio >= 0.55) return;

          const imgAspect = naturalDims.w / naturalDims.h;
          const normAspect = lockAspect ? targetAspect / imgAspect : (35 / 45) / imgAspect;
          let h = clamp(box.headHeightRatio / 0.42, 0.25, 0.9);
          let w = h * normAspect;
          if (w > 0.94) {
            w = 0.94;
            h = w / normAspect;
          }
          w = clamp(w, 0.16, 0.94);
          h = clamp(h, 0.16, 0.94);
          const x = clamp(box.faceCenterX - w / 2, 0, Math.max(0, 1 - w));
          const y = clamp(box.headTop - h * 0.12, 0, Math.max(0, 1 - h));
          const framed = { x, y, w, h };
          setCropRect(framed);
          onRectChangeRef.current?.(framed);
        } catch {
          // Keep centered crop box when neural face detection is unavailable offline.
        }
      };
      probe.src = sourceImage;
      return () => {
        cancelled = true;
      };
    }, [naturalDims.w, naturalDims.h, sourceImage, rotation90, lockAspect, targetAspect]);

    // When lockAspect turns ON or passport size changes, cleanly snap existing box to exact aspect ratio
    const prevAspectKeyRef = useRef<string>("");
    useEffect(() => {
      if (!naturalDims.w || !naturalDims.h) return;
      const key = `${lockAspect}:${targetAspect.toFixed(4)}`;
      if (prevAspectKeyRef.current === key) return;
      prevAspectKeyRef.current = key;
      if (lockAspect) {
        const snapped = snapRectToAspect(
          cropRectRef.current,
          naturalDims.w,
          naturalDims.h,
          targetAspect
        );
        setCropRect(snapped);
        onRectChange?.(snapped);
      }
    }, [lockAspect, targetAspect, naturalDims.w, naturalDims.h, onRectChange]);

    const resetSelection = useCallback(() => {
      if (!naturalDims.w || !naturalDims.h) return;
      userInteractedRef.current = true;
      pushHistorySnapshot({ rect: cropRectRef.current, rotation90: rotation90Ref.current });
      const next = buildCenteredCropRect(naturalDims.w, naturalDims.h, targetAspect, lockAspect);
      setCropRect(next);
      onRectChange?.(next);
    }, [naturalDims.w, naturalDims.h, targetAspect, lockAspect, onRectChange, pushHistorySnapshot]);

    const buildCropped = useCallback((): {
      dataUrl: string;
      rect: NormalizedCropRect;
      dims: { width: number; height: number };
    } | null => {
      const img = imgRef.current;
      if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) return null;

      const natW = img.naturalWidth;
      const natH = img.naturalHeight;
      const r = cropRectRef.current;

      const sx = clamp(Math.round(r.x * natW), 0, Math.max(0, natW - 1));
      const sy = clamp(Math.round(r.y * natH), 0, Math.max(0, natH - 1));
      const sw = clamp(Math.round(r.w * natW), 16, natW - sx);
      const sh = clamp(Math.round(r.h * natH), 16, natH - sy);

      // Keep full native crispness (cap only huge 12MP+ full-frame crops to 2400px max side)
      const maxSide = 2400;
      const scale = Math.min(1, maxSide / Math.max(sw, sh));
      const outW = Math.max(16, Math.round(sw * scale));
      const outH = Math.max(16, Math.round(sh * scale));

      const outCanvas = document.createElement("canvas");
      outCanvas.width = outW;
      outCanvas.height = outH;
      const ctx = outCanvas.getContext("2d");
      if (!ctx) return null;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

      const croppedDataUrl = outCanvas.toDataURL("image/png");
      outCanvas.width = 0;
      outCanvas.height = 0;

      return {
        dataUrl: croppedDataUrl,
        rect: r,
        dims: { width: outW, height: outH },
      };
    }, []);

    const applyCrop = useCallback(() => {
      const built = buildCropped();
      if (!built) return;
      setIsApplying(true);
      try {
        onApplyCrop(built.dataUrl, built.rect, built.dims);
      } finally {
        setIsApplying(false);
      }
    }, [buildCropped, onApplyCrop]);

    useImperativeHandle(
      ref,
      () => ({
        applyCrop,
        resetSelection,
        getCroppedDataUrl: () => buildCropped()?.dataUrl ?? null,
        getCroppedCapture: () => {
          const built = buildCropped();
          if (!built) return null;
          return {
            dataUrl: built.dataUrl,
            sourceWidth: built.dims.width,
            sourceHeight: built.dims.height,
            rect: built.rect,
          };
        },
      }),
      [applyCrop, resetSelection, buildCropped]
    );

    // Press Enter to apply crop quickly, Ctrl+Z / Ctrl+Y for Mouse Crop Undo/Redo
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select") return;
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          applyCrop();
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [applyCrop, handleUndo, handleRedo]);

    const getNormCoords = (clientX: number, clientY: number) => {
      const el = containerRef.current;
      if (!el) return { nx: 0, ny: 0 };
      const box = el.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return { nx: 0, ny: 0 };
      return {
        nx: clamp((clientX - box.left) / box.width, 0, 1),
        ny: clamp((clientY - box.top) / box.height, 0, 1),
      };
    };

    const startDrag = (handle: DragHandle, e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      userInteractedRef.current = true;
      const { nx, ny } = getNormCoords(e.clientX, e.clientY);
      dragRef.current = {
        handle,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startNormX: nx,
        startNormY: ny,
        startRect: { ...cropRectRef.current },
        moved: false,
      };
      try {
        containerRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
    };

    const computeNextRect = (
      handle: DragHandle,
      startRect: NormalizedCropRect,
      startNX: number,
      startNY: number,
      currNX: number,
      currNY: number
    ): NormalizedCropRect => {
      const imgW = naturalDims.w || 1;
      const imgH = naturalDims.h || 1;
      const normAspect = targetAspect / (imgW / imgH); // w_norm / h_norm

      if (handle === "move") {
        const dx = currNX - startNX;
        const dy = currNY - startNY;
        return {
          x: clamp(startRect.x + dx, 0, Math.max(0, 1 - startRect.w)),
          y: clamp(startRect.y + dy, 0, Math.max(0, 1 - startRect.h)),
          w: startRect.w,
          h: startRect.h,
        };
      }

      if (handle === "draw") {
        const dx = currNX - startNX;
        const dy = currNY - startNY;
        const dirX = dx >= 0 ? 1 : -1;
        const dirY = dy >= 0 ? 1 : -1;

        if (!lockAspect) {
          const x1 = Math.min(startNX, currNX);
          const y1 = Math.min(startNY, currNY);
          const w = Math.max(MIN_NORM, Math.abs(dx));
          const h = Math.max(MIN_NORM, Math.abs(dy));
          return {
            x: clamp(x1, 0, 1 - MIN_NORM),
            y: clamp(y1, 0, 1 - MIN_NORM),
            w: Math.min(w, 1 - clamp(x1, 0, 1 - MIN_NORM)),
            h: Math.min(h, 1 - clamp(y1, 0, 1 - MIN_NORM)),
          };
        }

        const maxW = dirX > 0 ? 1 - startNX : startNX;
        const maxH = dirY > 0 ? 1 - startNY : startNY;
        const rawW = Math.abs(dx);
        const rawH = Math.abs(dy);

        let w = Math.max(rawW, rawH * normAspect);
        let h = w / normAspect;

        if (w > maxW) {
          w = maxW;
          h = w / normAspect;
        }
        if (h > maxH) {
          h = maxH;
          w = h * normAspect;
        }
        w = Math.max(MIN_NORM, Math.min(w, maxW));
        h = w / normAspect;
        if (h > maxH) {
          h = maxH;
          w = h * normAspect;
        }

        const x = dirX > 0 ? startNX : startNX - w;
        const y = dirY > 0 ? startNY : startNY - h;
        return {
          x: clamp(x, 0, Math.max(0, 1 - w)),
          y: clamp(y, 0, Math.max(0, 1 - h)),
          w: clamp(w, MIN_NORM, 1),
          h: clamp(h, MIN_NORM, 1),
        };
      }

      // Resizing from one of the 8 handles
      const left0 = startRect.x;
      const top0 = startRect.y;
      const right0 = startRect.x + startRect.w;
      const bottom0 = startRect.y + startRect.h;

      if (!lockAspect) {
        let left = left0;
        let top = top0;
        let right = right0;
        let bottom = bottom0;

        if (handle.includes("w")) left = clamp(currNX, 0, right0 - MIN_NORM);
        if (handle.includes("e")) right = clamp(currNX, left0 + MIN_NORM, 1);
        if (handle.includes("n")) top = clamp(currNY, 0, bottom0 - MIN_NORM);
        if (handle.includes("s")) bottom = clamp(currNY, top0 + MIN_NORM, 1);

        return {
          x: left,
          y: top,
          w: Math.max(MIN_NORM, right - left),
          h: Math.max(MIN_NORM, bottom - top),
        };
      }

      // Aspect-locked corner handles: keep opposite corner fixed
      if (handle === "se" || handle === "sw" || handle === "ne" || handle === "nw") {
        const anchorX = handle.includes("e") ? left0 : right0;
        const anchorY = handle.includes("s") ? top0 : bottom0;
        const dirX = handle.includes("e") ? 1 : -1;
        const dirY = handle.includes("s") ? 1 : -1;

        const maxW = dirX > 0 ? 1 - anchorX : anchorX;
        const maxH = dirY > 0 ? 1 - anchorY : anchorY;

        const rawW = Math.max(MIN_NORM, dirX * (currNX - anchorX));
        const rawH = Math.max(MIN_NORM, dirY * (currNY - anchorY));

        // Drive from whichever axis moved further proportionally
        let w = rawW / normAspect > rawH ? rawW : rawH * normAspect;
        let h = w / normAspect;

        if (w > maxW) {
          w = maxW;
          h = w / normAspect;
        }
        if (h > maxH) {
          h = maxH;
          w = h * normAspect;
        }
        if (w < MIN_NORM) {
          w = MIN_NORM;
          h = w / normAspect;
        }
        if (h < MIN_NORM) {
          h = MIN_NORM;
          w = h * normAspect;
        }

        const x = dirX > 0 ? anchorX : anchorX - w;
        const y = dirY > 0 ? anchorY : anchorY - h;
        return {
          x: clamp(x, 0, Math.max(0, 1 - w)),
          y: clamp(y, 0, Math.max(0, 1 - h)),
          w: clamp(w, MIN_NORM, 1),
          h: clamp(h, MIN_NORM, 1),
        };
      }

      // Aspect-locked edge handles (n, s, e, w): grow/shrink from opposite edge, centered on perpendicular axis
      const cx0 = (left0 + right0) / 2;
      const cy0 = (top0 + bottom0) / 2;

      if (handle === "e" || handle === "w") {
        const anchorX = handle === "e" ? left0 : right0;
        const dirX = handle === "e" ? 1 : -1;
        const maxW = dirX > 0 ? 1 - anchorX : anchorX;
        let w = clamp(dirX * (currNX - anchorX), MIN_NORM, maxW);
        let h = w / normAspect;
        if (h > 1) {
          h = 1;
          w = h * normAspect;
        }
        const x = dirX > 0 ? anchorX : anchorX - w;
        const y = clamp(cy0 - h / 2, 0, Math.max(0, 1 - h));
        return { x, y, w, h };
      }

      // n or s
      const anchorY = handle === "s" ? top0 : bottom0;
      const dirY = handle === "s" ? 1 : -1;
      const maxH = dirY > 0 ? 1 - anchorY : anchorY;
      let h = clamp(dirY * (currNY - anchorY), MIN_NORM, maxH);
      let w = h * normAspect;
      if (w > 1) {
        w = 1;
        h = w / normAspect;
      }
      const y = dirY > 0 ? anchorY : anchorY - h;
      const x = clamp(cx0 - w / 2, 0, Math.max(0, 1 - w));
      return { x, y, w, h };
    };

    const handlePointerMove = (e: React.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;

      const distPx = Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
      if (drag.handle === "draw" && !drag.moved && distPx < 6) {
        return;
      }
      drag.moved = true;

      const { nx, ny } = getNormCoords(e.clientX, e.clientY);
      const next = computeNextRect(
        drag.handle,
        drag.startRect,
        drag.startNormX,
        drag.startNormY,
        nx,
        ny
      );
      setCropRect(next);
      onRectChange?.(next);
    };

    const handlePointerUp = (e: React.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      if (drag.moved) {
        pushHistorySnapshot({ rect: drag.startRect, rotation90: rotation90Ref.current });
      }
      try {
        containerRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragRef.current = null;
    };

    const cropPxW = Math.max(1, Math.round(cropRect.w * naturalDims.w));
    const cropPxH = Math.max(1, Math.round(cropRect.h * naturalDims.h));
    const estimatedDpi =
      targetWidthMm > 0 && naturalDims.w > 0
        ? Math.round((cropPxW / targetWidthMm) * 25.4)
        : 0;

    return (
      <div className="w-full h-full flex flex-col items-center justify-between gap-2.5 select-none">
        {/* Interactive Full-Image Canvas Wrapper (tightly wraps image pixels for zero offset error) */}
        <div ref={stageAreaRef} className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden">
          <div
            ref={containerRef}
            onPointerDown={(e) => startDrag("draw", e)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{
              maxWidth: stageArea.w || undefined,
              maxHeight: stageArea.h || undefined,
            }}
            className="relative inline-block max-w-full max-h-full rounded-lg overflow-hidden shadow-[0_20px_50px_-14px_rgba(15,23,42,0.4)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] border-2 border-white dark:border-zinc-700 cursor-crosshair touch-none"
          >
            <img
              ref={imgRef}
              src={orientedDataUrl}
              alt="Full photo for mouse cropping"
              draggable={false}
              onLoad={(e) => {
                const el = e.currentTarget;
                if (el.naturalWidth && el.naturalHeight) {
                  setNaturalDims({ w: el.naturalWidth, h: el.naturalHeight });
                }
              }}
              style={{
                maxWidth: stageArea.w ? stageArea.w - 4 : undefined,
                maxHeight: stageArea.h ? stageArea.h - 4 : undefined,
              }}
              className="block max-w-full w-auto h-auto object-contain pointer-events-none select-none"
            />

            {/* 4-Panel Dark Mask Outside Crop Box */}
            {naturalDims.w > 0 && (
              <>
                {/* Top Shade */}
                <div
                  className="absolute left-0 right-0 top-0 bg-black/60 pointer-events-none"
                  style={{ height: `${cropRect.y * 100}%` }}
                />
                {/* Bottom Shade */}
                <div
                  className="absolute left-0 right-0 bottom-0 bg-black/60 pointer-events-none"
                  style={{ height: `${Math.max(0, (1 - cropRect.y - cropRect.h) * 100)}%` }}
                />
                {/* Left Shade */}
                <div
                  className="absolute left-0 bg-black/60 pointer-events-none"
                  style={{
                    top: `${cropRect.y * 100}%`,
                    height: `${cropRect.h * 100}%`,
                    width: `${cropRect.x * 100}%`,
                  }}
                />
                {/* Right Shade */}
                <div
                  className="absolute right-0 bg-black/60 pointer-events-none"
                  style={{
                    top: `${cropRect.y * 100}%`,
                    height: `${cropRect.h * 100}%`,
                    width: `${Math.max(0, (1 - cropRect.x - cropRect.w) * 100)}%`,
                  }}
                />

                {/* Active Interactive Crop Selection Box */}
                <div
                  onPointerDown={(e) => startDrag("move", e)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    applyCrop();
                  }}
                  style={{
                    left: `${cropRect.x * 100}%`,
                    top: `${cropRect.y * 100}%`,
                    width: `${cropRect.w * 100}%`,
                    height: `${cropRect.h * 100}%`,
                  }}
                  className="absolute border-2 border-amber-400 shadow-[0_0_0_1px_rgba(0,0,0,0.65)] cursor-move z-10"
                >
                  {/* Rule of Thirds Grid + Soft Head/Eye Oval Guide */}
                  {showGuides && (
                    <div className="absolute inset-0 pointer-events-none overflow-hidden">
                      <div className="absolute left-1/3 top-0 bottom-0 border-l border-white/35" />
                      <div className="absolute left-2/3 top-0 bottom-0 border-l border-white/35" />
                      <div className="absolute top-1/3 left-0 right-0 border-t border-white/35" />
                      <div className="absolute top-2/3 left-0 right-0 border-t border-white/35" />
                      {lockAspect && (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <div className="w-[66%] h-[76%] rounded-[50%/60%_60%_40%_40%] border border-dashed border-amber-300/75" />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Floating Live Pixel Size Tag */}
                  <div className="absolute top-1 left-1/2 -translate-x-1/2 max-w-[calc(100%-8px)] truncate px-1.5 py-0.5 rounded bg-zinc-950/90 border border-amber-400/50 text-[9.5px] sm:text-[10px] font-mono font-bold text-amber-300 whitespace-nowrap pointer-events-none shadow-md">
                    {cropPxW}×{cropPxH}px{estimatedDpi > 0 ? ` · ${estimatedDpi} DPI` : ""}
                  </div>

                  {/* Center Move Hint Badge (only when box is large enough) */}
                  <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white/85 text-[9px] font-semibold flex items-center gap-1 pointer-events-none">
                    <Move className="w-2.5 h-2.5" />
                    <span>Drag</span>
                  </div>

                  {/* 4 Corner Handles (Generous 22px grab area + crisp L-bracket visuals) */}
                  <button
                    type="button"
                    aria-label="Resize top-left corner"
                    onPointerDown={(e) => startDrag("nw", e)}
                    className="absolute -top-3 -left-3 w-6 h-6 flex items-center justify-center cursor-nwse-resize z-20"
                  >
                    <span className="w-3.5 h-3.5 border-t-[3px] border-l-[3px] border-amber-400 bg-white/95 rounded-tl-xs shadow" />
                  </button>
                  <button
                    type="button"
                    aria-label="Resize top-right corner"
                    onPointerDown={(e) => startDrag("ne", e)}
                    className="absolute -top-3 -right-3 w-6 h-6 flex items-center justify-center cursor-nesw-resize z-20"
                  >
                    <span className="w-3.5 h-3.5 border-t-[3px] border-r-[3px] border-amber-400 bg-white/95 rounded-tr-xs shadow" />
                  </button>
                  <button
                    type="button"
                    aria-label="Resize bottom-left corner"
                    onPointerDown={(e) => startDrag("sw", e)}
                    className="absolute -bottom-3 -left-3 w-6 h-6 flex items-center justify-center cursor-nesw-resize z-20"
                  >
                    <span className="w-3.5 h-3.5 border-b-[3px] border-l-[3px] border-amber-400 bg-white/95 rounded-bl-xs shadow" />
                  </button>
                  <button
                    type="button"
                    aria-label="Resize bottom-right corner"
                    onPointerDown={(e) => startDrag("se", e)}
                    className="absolute -bottom-3 -right-3 w-6 h-6 flex items-center justify-center cursor-nwse-resize z-20"
                  >
                    <span className="w-3.5 h-3.5 border-b-[3px] border-r-[3px] border-amber-400 bg-white/95 rounded-br-xs shadow" />
                  </button>

                  {/* 4 Edge Handles */}
                  <button
                    type="button"
                    aria-label="Resize top edge"
                    onPointerDown={(e) => startDrag("n", e)}
                    className="absolute -top-2.5 left-1/2 -translate-x-1/2 w-8 h-5 flex items-center justify-center cursor-ns-resize z-20"
                  >
                    <span className="w-5 h-1.5 rounded-full bg-amber-400 border border-black/40 shadow" />
                  </button>
                  <button
                    type="button"
                    aria-label="Resize bottom edge"
                    onPointerDown={(e) => startDrag("s", e)}
                    className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 w-8 h-5 flex items-center justify-center cursor-ns-resize z-20"
                  >
                    <span className="w-5 h-1.5 rounded-full bg-amber-400 border border-black/40 shadow" />
                  </button>
                  <button
                    type="button"
                    aria-label="Resize left edge"
                    onPointerDown={(e) => startDrag("w", e)}
                    className="absolute top-1/2 -left-2.5 -translate-y-1/2 w-5 h-8 flex items-center justify-center cursor-ew-resize z-20"
                  >
                    <span className="w-1.5 h-5 rounded-full bg-amber-400 border border-black/40 shadow" />
                  </button>
                  <button
                    type="button"
                    aria-label="Resize right edge"
                    onPointerDown={(e) => startDrag("e", e)}
                    className="absolute top-1/2 -right-2.5 -translate-y-1/2 w-5 h-8 flex items-center justify-center cursor-ew-resize z-20"
                  >
                    <span className="w-1.5 h-5 rounded-full bg-amber-400 border border-black/40 shadow" />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Floating Bottom Action Strip inside Stage */}
        <div className="w-full max-w-2xl px-2 sm:px-3 py-2 sm:py-1.5 rounded-xl bg-white/95 dark:bg-zinc-900/95 border border-slate-200 dark:border-zinc-700 shadow-lg flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center justify-between sm:justify-start gap-1.5 flex-wrap">
            <button
              type="button"
              aria-pressed={!lockAspect}
              onClick={() => onLockAspectChange(!lockAspect)}
              className={`min-h-[34px] sm:min-h-0 sm:h-7 px-2.5 rounded-lg border font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                lockAspect
                  ? "border-amber-500/70 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
                  : "border-emerald-500/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300"
              }`}
              data-tip={lockAspect ? "Unlock Free Rectangle Crop" : "Lock Passport Ratio"}
              data-tip-pos="top"
              data-tip-align="left"
            >
              {lockAspect ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
              <span>
                {lockAspect
                  ? `Lock ${targetWidthMm}×${targetHeightMm}mm`
                  : "Free Crop"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                pushHistorySnapshot({ rect: cropRectRef.current, rotation90: rotation90Ref.current });
                onRotation90Change((((rotation90 - 90) % 360) + 360) % 360 as 0 | 90 | 180 | 270);
              }}
              className="min-h-[34px] sm:min-h-0 sm:h-7 px-2.5 sm:px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer"
              data-tip="Rotate Image -90° Left"
              data-tip-pos="top"
            >
              <RotateCcw className="w-3 h-3" />
              <span className="font-mono">-90°</span>
            </button>

            <button
              type="button"
              onClick={() => {
                pushHistorySnapshot({ rect: cropRectRef.current, rotation90: rotation90Ref.current });
                onRotation90Change(((rotation90 + 90) % 360) as 0 | 90 | 180 | 270);
              }}
              className="min-h-[34px] sm:min-h-0 sm:h-7 px-2.5 sm:px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer"
              data-tip="Rotate Image +90° Right"
              data-tip-pos="top"
            >
              <RotateCw className="w-3 h-3" />
              <span className="font-mono">+90°</span>
            </button>

            <button
              type="button"
              onClick={resetSelection}
              className="min-h-[34px] sm:min-h-0 sm:h-7 px-2.5 sm:px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300 font-semibold flex items-center gap-1 cursor-pointer"
              data-tip="Reset Crop Box to Center"
              data-tip-pos="top"
            >
              <Maximize2 className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onSwitchToFrame}
              data-tip="Switch to Biometric Frame"
              data-tip-pos="top"
              className="hidden sm:flex h-7 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white hover:bg-slate-50 dark:bg-zinc-950 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 font-semibold cursor-pointer"
            >
              Passport Frame
            </button>
            <button
              type="button"
              disabled={isApplying || naturalDims.w === 0}
              onClick={applyCrop}
              data-tip="Apply Crop (Enter)"
              data-tip-pos="top"
              data-tip-align="right"
              className="min-h-[38px] sm:min-h-0 sm:h-7 w-full sm:w-auto px-3.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Apply Crop / क्रॉप करें</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
);

FullImageCropStage.displayName = "FullImageCropStage";

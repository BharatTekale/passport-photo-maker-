/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Crop,
  Loader2,
  Lock,
  Printer,
  RotateCcw,
  RotateCw,
  ScanFace,
  Sparkles,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { computeTargetPrintDimensions, type AutoHdTier } from "../utils/autoHdEnhance";
import { loadImageElement, renderPhotoWithStudioBackground } from "../utils/autoBackground";
import { detectPortraitFramingBox, type PortraitFramingResult } from "../utils/neuralSegmentation";
import { PRINT_BG_COLORS } from "../constants/passportStudio";

export type QuickCropCopiesChoice = "auto" | "max" | 2 | 4 | 5 | 6;

export interface QuickCropAddPayload {
  dataUrl: string;
  rawSourceUrl: string;
  cutoutUrl?: string;
  bgColor: string;
  bgMode: "auto" | "manual";
  hdTier?: AutoHdTier;
  copiesChoice: QuickCropCopiesChoice;
}

interface AddPhotoQuickCropModalProps {
  sourceUrl: string;
  photoWmm: number;
  photoHmm: number;
  /** Human readable preset name, e.g. "India Passport". */
  sizeLabel: string;
  bgColor: string;
  autoHdEnhance: boolean;
  borderWidthPx: number;
  /** Free slots left on the current sheet (used by the copies picker). */
  maxCopies: number;
  /** Photos already on the sheet, i.e. how many photos the sheet will hold after adding. */
  existingPhotoCount: number;
  queueRemaining: number;
  onCancel: () => void;
  onAdd: (payload: QuickCropAddPayload) => void;
  onChangeBorder: (enabled: boolean) => void;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PreviewImage {
  img: HTMLImageElement;
  width: number;
  height: number;
}

type Rotation = 0 | 90 | 180 | 270;
type InteractionMode = "frame" | "mouse-crop";
type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const HANDLE_CURSORS: Record<ResizeHandle, string> = {
  nw: "nwse-resize",
  n: "ns-resize",
  ne: "nesw-resize",
  e: "ew-resize",
  se: "nwse-resize",
  s: "ns-resize",
  sw: "nesw-resize",
  w: "ew-resize",
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));

/** Keep a crop rectangle fully inside the source image (aspect-locked or free). */
function clampCropRect(
  rect: CropRect,
  imgW: number,
  imgH: number,
  lockAspect = true
): CropRect {
  if (!lockAspect) {
    const w = clamp(rect.w, Math.min(imgW, 48), imgW);
    const h = clamp(rect.h, Math.min(imgH, 48), imgH);
    const x = clamp(rect.x, 0, Math.max(0, imgW - w));
    const y = clamp(rect.y, 0, Math.max(0, imgH - h));
    return { x, y, w, h };
  }
  const aspect = Math.max(0.05, rect.w / Math.max(1, rect.h));
  let w = clamp(rect.w, Math.min(imgW, 64), imgW);
  let h = w / aspect;
  if (h > imgH) {
    h = imgH;
    w = h * aspect;
  }
  if (h < 64) {
    h = Math.min(imgH, 64);
    w = Math.min(imgW, h * aspect);
    h = w / aspect;
  }
  const x = clamp(rect.x, 0, Math.max(0, imgW - w));
  const y = clamp(rect.y, 0, Math.max(0, imgH - h));
  return { x, y, w, h };
}

function handleAnchorPoints(rect: CropRect): Record<ResizeHandle, { x: number; y: number }> {
  const { x, y, w, h } = rect;
  return {
    nw: { x, y },
    n: { x: x + w / 2, y },
    ne: { x: x + w, y },
    e: { x: x + w, y: y + h / 2 },
    se: { x: x + w, y: y + h },
    s: { x: x + w / 2, y: y + h },
    sw: { x, y: y + h },
    w: { x, y: y + h / 2 },
  };
}

/**
 * Resize a crop rectangle from one of its 8 handles (aspect-locked or free).
 * `dx`/`dy` are pointer deltas already converted to image pixels.
 */
function resizeCropFromHandle(
  start: CropRect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  imgW: number,
  imgH: number,
  lockAspect = true
): CropRect {
  const right = start.x + start.w;
  const bottom = start.y + start.h;

  if (!lockAspect) {
    let x = start.x;
    let y = start.y;
    let w = start.w;
    let h = start.h;
    const minSide = 48;

    if (handle.includes("e")) {
      w = clamp(start.w + dx, minSide, imgW - start.x);
    }
    if (handle.includes("w")) {
      const nx = clamp(start.x + dx, 0, right - minSide);
      w = right - nx;
      x = nx;
    }
    if (handle.includes("s")) {
      h = clamp(start.h + dy, minSide, imgH - start.y);
    }
    if (handle.includes("n")) {
      const ny = clamp(start.y + dy, 0, bottom - minSide);
      h = bottom - ny;
      y = ny;
    }
    return clampCropRect({ x, y, w, h }, imgW, imgH, false);
  }

  const aspect = start.w / Math.max(1, start.h);
  const centerX = start.x + start.w / 2;
  const centerY = start.y + start.h / 2;
  let w = start.w;
  let h = start.h;
  let x = start.x;
  let y = start.y;

  switch (handle) {
    case "se":
      w = Math.max(start.w + dx, (start.h + dy) * aspect);
      x = start.x;
      y = start.y;
      break;
    case "nw":
      w = Math.max(start.w - dx, (start.h - dy) * aspect);
      x = right - w;
      y = bottom - w / aspect;
      break;
    case "ne":
      w = Math.max(start.w + dx, (start.h - dy) * aspect);
      x = start.x;
      y = bottom - w / aspect;
      break;
    case "sw":
      w = Math.max(start.w - dx, (start.h + dy) * aspect);
      x = right - w;
      y = start.y;
      break;
    case "e":
      w = start.w + dx;
      x = start.x;
      y = centerY - w / aspect / 2;
      break;
    case "w":
      w = start.w - dx;
      x = right - w;
      y = centerY - w / aspect / 2;
      break;
    case "s":
      h = start.h + dy;
      w = h * aspect;
      x = centerX - w / 2;
      y = start.y;
      break;
    case "n":
      h = start.h - dy;
      w = h * aspect;
      x = centerX - w / 2;
      y = bottom - h;
      break;
  }

  return clampCropRect({ x, y, w, h }, imgW, imgH, true);
}

/**
 * Renders the rotated, preview-sized working copy of the uploaded photo.
 * Preview-only: the final crop is always re-rendered from the original pixels.
 */
async function buildRotatedPreview(sourceUrl: string, rotation: Rotation): Promise<PreviewImage> {
  const original = await loadImageElement(sourceUrl);
  if (!original) throw new Error("Could not load the selected photo");

  const natW = rotation % 180 === 0 ? original.naturalWidth : original.naturalHeight;
  const natH = rotation % 180 === 0 ? original.naturalHeight : original.naturalWidth;
  const scale = Math.min(1, 1600 / Math.max(natW, natH));
  const width = Math.max(32, Math.round(natW * scale));
  const height = Math.max(32, Math.round(natH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (rotation === 0) {
    ctx.drawImage(original, 0, 0, width, height);
  } else {
    const drawScale = width / natW;
    const ow = original.naturalWidth * drawScale;
    const oh = original.naturalHeight * drawScale;
    ctx.translate(width / 2, height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(original, -ow / 2, -oh / 2, ow, oh);
  }

  const img = await loadImageElement(canvas.toDataURL("image/jpeg", 0.93));
  if (!img) throw new Error("Could not prepare the preview");
  return { img, width, height };
}

/**
 * Add Photo — Quick Crop.
 *
 * Large split-pane editor used by "+ Add Photo (Multi)" in step 2. The left pane
 * is the full crop/framing surface (drag, wheel zoom, corner handles, face oval)
 * and the right pane keeps the pipeline options. "Add to Sheet" renders the
 * chosen crop from the original pixels and then runs the exact step-1 pipeline:
 * Auto-BG matte (white-shirt & shoulder protection), Smart Dress-Aware backdrop,
 * Auto-HD and the 2 px black print border.
 */
export const AddPhotoQuickCropModal: React.FC<AddPhotoQuickCropModalProps> = ({
  sourceUrl,
  photoWmm,
  photoHmm,
  sizeLabel,
  bgColor,
  autoHdEnhance,
  borderWidthPx,
  maxCopies,
  existingPhotoCount,
  queueRemaining,
  onCancel,
  onAdd,
  onChangeBorder,
}) => {
  const photoAspect = photoWmm / Math.max(1, photoHmm);
  const targetDims = useMemo(
    () => computeTargetPrintDimensions(photoWmm, photoHmm),
    [photoWmm, photoHmm]
  );
  const targetDpi = useMemo(
    () => Math.round(targetDims.width / (Math.max(1, photoWmm) / 25.4)),
    [targetDims.width, photoWmm]
  );

  const [preview, setPreview] = useState<PreviewImage | null>(null);
  const [previewLoading, setPreviewLoading] = useState(true);
  const [rotation, setRotation] = useState<Rotation>(0);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [lockAspect, setLockAspect] = useState<boolean>(false);
  const [mode, setMode] = useState<InteractionMode>("mouse-crop");
  const [hoverHandle, setHoverHandle] = useState<ResizeHandle | null>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [preparing, setPreparing] = useState(false);
  const [bgMode, setBgMode] = useState<"auto" | "manual">("auto");
  const [customColor, setCustomColor] = useState(bgColor || "#D32F2F");
  const [manualColor, setManualColor] = useState(bgColor || "#D32F2F");
  const [hdOn, setHdOn] = useState(autoHdEnhance);
  const [copiesChoice, setCopiesChoice] = useState<QuickCropCopiesChoice>("auto");
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closedRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseCropWidthRef = useRef(0);
  const framingBoxRef = useRef<PortraitFramingResult | null>(null);
  const userAdjustedRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    kind: "pan" | "resize";
    handle?: ResizeHandle;
    startClientX: number;
    startClientY: number;
    startCrop: CropRect;
  } | null>(null);

  const applyCrop = useCallback(
    (next: CropRect, userInitiated: boolean) => {
      if (userInitiated) userAdjustedRef.current = true;
      setCrop(next);
    },
    []
  );

  const photoAspectRef = useRef(photoAspect);
  const lockAspectRef = useRef(lockAspect);
  photoAspectRef.current = photoAspect;
  lockAspectRef.current = lockAspect;

  const initCrop = useCallback(
    (image: PreviewImage, box: PortraitFramingResult | null) => {
      const aspect = photoAspectRef.current;
      const locked = lockAspectRef.current;
      const W = image.width;
      const H = image.height;
      let w: number;
      let h: number;
      let cx: number;
      let top: number;

      if (box) {
        const headH = Math.max(0.05, box.headHeightRatio) * H;
        h = clamp(headH / 0.46, H * 0.24, H);
        w = h * aspect;
        if (w > W) {
          w = W;
          h = w / aspect;
        }
        cx = (box.faceCenterX || 0.5) * W;
        top = box.headTop * H - h * 0.1;
      } else {
        h = Math.min(H, W / aspect) * 0.94;
        w = h * aspect;
        cx = W / 2;
        top = (H - h) / 2;
      }

      const rect = clampCropRect({ x: cx - w / 2, y: top, w, h }, W, H, locked);
      baseCropWidthRef.current = rect.w;
      setCrop(rect);
    },
    []
  );

  // Build the preview (honouring rotation) and auto-frame the face.
  useEffect(() => {
    let cancelled = false;
    userAdjustedRef.current = false;
    framingBoxRef.current = null;
    setPreviewLoading(true);
    setError(null);

    (async () => {
      try {
        const nextPreview = await buildRotatedPreview(sourceUrl, rotation);
        if (cancelled) return;
        setPreview(nextPreview);
        initCrop(nextPreview, null);
        setPreviewLoading(false);

        try {
          const box = await detectPortraitFramingBox(nextPreview.img);
          if (cancelled || !box || userAdjustedRef.current) return;
          framingBoxRef.current = box;
          initCrop(nextPreview, box);
        } catch {
          // Offline / model unavailable: keep the centred default framing.
        }
      } catch {
        if (!cancelled) {
          setPreviewLoading(false);
          setError("Could not load this photo. Try another JPG or PNG.");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sourceUrl, rotation, initCrop]);

  // Measure the canvas stage.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => setStageSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Blend the image into the stage: contain-fit with a comfortable padding.
  const view = useMemo(() => {
    if (!preview || stageSize.w < 40 || stageSize.h < 40) return null;
    const pad = 18;
    const scale = Math.min(
      (stageSize.w - pad * 2) / preview.width,
      (stageSize.h - pad * 2) / preview.height
    );
    if (!Number.isFinite(scale) || scale <= 0) return null;
    return {
      scale,
      ox: (stageSize.w - preview.width * scale) / 2,
      oy: (stageSize.h - preview.height * scale) / 2,
    };
  }, [preview, stageSize]);

  const zoomPct = crop && baseCropWidthRef.current > 0
    ? clamp(Math.round((baseCropWidthRef.current / crop.w) * 100), 50, 300)
    : 100;

  const setZoomPct = useCallback(
    (nextZoom: number) => {
      if (!crop || !preview) return;
      const z = clamp(nextZoom, 50, 300);
      const curAspect = lockAspect ? photoAspect : crop.w / Math.max(1, crop.h);
      const targetW = clamp((baseCropWidthRef.current * 100) / z, 48, preview.width);
      const targetH = targetW / curAspect;
      const cx = crop.x + crop.w / 2;
      const cy = crop.y + crop.h / 2;
      const next = clampCropRect(
        { x: cx - targetW / 2, y: cy - targetH / 2, w: targetW, h: targetH },
        preview.width,
        preview.height,
        lockAspect
      );
      applyCrop(next, true);
    },
    [crop, preview, photoAspect, lockAspect, applyCrop]
  );

  /** Zoom around the current crop centre (mouse wheel). */
  const zoomBy = useCallback(
    (factor: number) => {
      if (!crop || !preview || baseCropWidthRef.current <= 0) return;
      const currentZoom = (baseCropWidthRef.current / crop.w) * 100;
      const nextZoom = clamp(currentZoom * Math.max(0.2, factor), 50, 300);
      const curAspect = lockAspect ? photoAspect : crop.w / Math.max(1, crop.h);
      let targetW = clamp((baseCropWidthRef.current * 100) / nextZoom, 48, preview.width);
      let targetH = targetW / curAspect;
      // Never let the crop grow beyond the source image; keep the current ratio.
      if (targetH > preview.height) {
        targetH = preview.height;
        targetW = targetH * curAspect;
      }
      const cx = clamp(crop.x + crop.w / 2, targetW / 2, preview.width - targetW / 2);
      const cy = clamp(crop.y + crop.h / 2, targetH / 2, preview.height - targetH / 2);
      applyCrop(
        clampCropRect(
          { x: cx - targetW / 2, y: cy - targetH / 2, w: targetW, h: targetH },
          preview.width,
          preview.height,
          lockAspect
        ),
        true
      );
    },
    [crop, preview, photoAspect, lockAspect, applyCrop]
  );

  // Wheel zoom (native listener so preventDefault works).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0015);
      zoomBy(factor);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  // Draw the interactive crop surface.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !preview || !crop || !view || stageSize.w < 10 || stageSize.h < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = stageSize.w;
    const cssH = stageSize.h;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const toStage = (x: number, y: number) => ({
      x: view.ox + x * view.scale,
      y: view.oy + y * view.scale,
    });

    // Image
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      preview.img,
      view.ox,
      view.oy,
      preview.width * view.scale,
      preview.height * view.scale
    );

    const topLeft = toStage(crop.x, crop.y);
    const cropW = crop.w * view.scale;
    const cropH = crop.h * view.scale;

    // Dim everything outside the crop.
    ctx.fillStyle = "rgba(4, 4, 6, 0.66)";
    ctx.fillRect(0, 0, cssW, topLeft.y);
    ctx.fillRect(0, topLeft.y + cropH, cssW, cssH - (topLeft.y + cropH));
    ctx.fillRect(0, topLeft.y, topLeft.x, cropH);
    ctx.fillRect(topLeft.x + cropW, topLeft.y, cssW - (topLeft.x + cropW), cropH);

    // Rule-of-thirds guides.
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.24)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 5]);
    for (let i = 1; i <= 2; i += 1) {
      const gx = topLeft.x + (cropW * i) / 3;
      const gy = topLeft.y + (cropH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(gx, topLeft.y);
      ctx.lineTo(gx, topLeft.y + cropH);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(topLeft.x, gy);
      ctx.lineTo(topLeft.x + cropW, gy);
      ctx.stroke();
    }
    ctx.restore();

    // Face alignment oval.
    const ovalCx = topLeft.x + cropW / 2;
    const ovalCy = topLeft.y + cropH * 0.44;
    ctx.save();
    ctx.strokeStyle = "rgba(249, 115, 22, 0.92)";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.ellipse(ovalCx, ovalCy, cropW * 0.3, cropH * 0.33, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Crop frame.
    ctx.strokeStyle = "#F97316";
    ctx.lineWidth = 2;
    ctx.strokeRect(topLeft.x + 1, topLeft.y + 1, cropW - 2, cropH - 2);

    // Corner + edge handles.
    const points = handleAnchorPoints({
      x: topLeft.x,
      y: topLeft.y,
      w: cropW,
      h: cropH,
    });
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#F97316";
    ctx.lineWidth = 2;
    (Object.keys(points) as ResizeHandle[]).forEach((key) => {
      const p = points[key];
      const size = key.length === 2 ? 10 : 8;
      ctx.beginPath();
      ctx.rect(p.x - size / 2, p.y - size / 2, size, size);
      ctx.fill();
      ctx.stroke();
    });

    // Size chip above the crop.
    const chipText = `${photoWmm} × ${photoHmm} mm`;
    ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif";
    const textW = ctx.measureText(chipText).width;
    const chipW = textW + 18;
    const chipH = 20;
    const chipX = topLeft.x + cropW / 2 - chipW / 2;
    const chipY = Math.max(4, topLeft.y - chipH - 8);
    ctx.fillStyle = "#F97316";
    ctx.beginPath();
    ctx.roundRect(chipX, chipY, chipW, chipH, 6);
    ctx.fill();
    ctx.fillStyle = "#1a1207";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(chipText, chipX + chipW / 2, chipY + chipH / 2 + 0.5);
  }, [preview, crop, view, stageSize, photoWmm, photoHmm]);

  const findHandleAt = useCallback(
    (stageX: number, stageY: number): ResizeHandle | null => {
      if (!crop || !view) return null;
      const topLeft = {
        x: view.ox + crop.x * view.scale,
        y: view.oy + crop.y * view.scale,
      };
      const points = handleAnchorPoints({
        x: topLeft.x,
        y: topLeft.y,
        w: crop.w * view.scale,
        h: crop.h * view.scale,
      });
      const threshold = 20;
      for (const key of Object.keys(points) as ResizeHandle[]) {
        const p = points[key];
        if (Math.abs(stageX - p.x) <= threshold && Math.abs(stageY - p.y) <= threshold) {
          return key;
        }
      }
      return null;
    },
    [crop, view]
  );

  const localPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!crop || !preview || !view || preparing) return;
    const p = localPoint(e);
    const handle = findHandleAt(p.x, p.y);
    const insideCrop =
      p.x >= view.ox + crop.x * view.scale &&
      p.x <= view.ox + (crop.x + crop.w) * view.scale &&
      p.y >= view.oy + crop.y * view.scale &&
      p.y <= view.oy + (crop.y + crop.h) * view.scale;

    if (!handle && !insideCrop && mode === "frame") return;

    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      kind: handle ? "resize" : "pan",
      handle: handle ?? undefined,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: crop,
    };

    if (!handle && !insideCrop && mode === "mouse-crop") {
      // Clicking outside the box in mouse-crop mode re-centres the crop there.
      const imgX = (p.x - view.ox) / view.scale;
      const imgY = (p.y - view.oy) / view.scale;
      applyCrop(
        clampCropRect(
          { x: imgX - crop.w / 2, y: imgY - crop.h / 2, w: crop.w, h: crop.h },
          preview.width,
          preview.height,
          lockAspect
        ),
        true
      );
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!preview || !view) return;
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      if (!preparing) setHoverHandle(findHandleAt(localPoint(e).x, localPoint(e).y));
      return;
    }
    const dx = (e.clientX - drag.startClientX) / view.scale;
    const dy = (e.clientY - drag.startClientY) / view.scale;
    if (drag.kind === "pan") {
      applyCrop(
        clampCropRect(
          { ...drag.startCrop, x: drag.startCrop.x + dx, y: drag.startCrop.y + dy },
          preview.width,
          preview.height,
          lockAspect
        ),
        true
      );
    } else if (drag.handle) {
      applyCrop(
        resizeCropFromHandle(
          drag.startCrop,
          drag.handle,
          dx,
          dy,
          preview.width,
          preview.height,
          lockAspect
        ),
        true
      );
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const resetCrop = () => {
    if (!preview) return;
    userAdjustedRef.current = false;
    initCrop(preview, framingBoxRef.current);
  };

  const rotate = (delta: 90 | -90) => {
    setRotation((prev) => (((prev + delta + 360) % 360) as Rotation));
  };

  const splitPreview = useMemo(() => {
    // An empty sheet seeds the already-processed step-1 photo first, so adding
    // this photo still results in two sheet photos (e.g. 4+4, not a bare 8).
    const photos = existingPhotoCount > 0 ? existingPhotoCount + 1 : 2;
    const capacity = Math.max(photos, maxCopies);
    const base = Math.max(1, Math.floor(capacity / photos));
    const remainder = Math.max(0, capacity - base * photos);
    return Array.from({ length: photos }, (_, i) => base + (i < remainder ? 1 : 0)).join("+");
  }, [existingPhotoCount, maxCopies]);

  const resolvedBgColor = bgMode === "auto" ? bgColor : manualColor;
  const customSwatchActive =
    bgMode === "manual" &&
    !PRINT_BG_COLORS.some((c) => c.val.toLowerCase() === manualColor.toLowerCase());

  const handleAdd = useCallback(async () => {
    if (preparing || !crop || !preview || previewLoading) return;
    setPreparing(true);
    setError(null);
    try {
      const original = await loadImageElement(sourceUrl);
      if (!original) throw new Error("Original photo unavailable");

      const natW = rotation % 180 === 0 ? original.naturalWidth : original.naturalHeight;
      const natH = rotation % 180 === 0 ? original.naturalHeight : original.naturalWidth;
      const natScale = natW / preview.width;

      const sxNat = crop.x * natScale;
      const syNat = crop.y * natScale;
      const cropWNat = crop.w * natScale;
      const cropHNat = crop.h * natScale;

      // Render the selected crop from the ORIGINAL pixels (no preview upscaling).
      const outW = Math.max(64, Math.min(2400, Math.round(cropWNat)));
      const outH = Math.max(64, Math.round((outW * crop.h) / Math.max(1, crop.w)));
      const out = document.createElement("canvas");
      out.width = outW;
      out.height = outH;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      const outScale = outW / cropWNat;
      ctx.translate(-sxNat * outScale, -syNat * outScale);
      ctx.translate((natW / 2) * outScale, (natH / 2) * outScale);
      if (rotation !== 0) ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(outScale, outScale);
      ctx.drawImage(
        original,
        -original.naturalWidth / 2,
        -original.naturalHeight / 2
      );

      const croppedUrl = out.toDataURL("image/jpeg", 0.95);

      const processed = await renderPhotoWithStudioBackground({
        sourceUrl: croppedUrl,
        widthMm: photoWmm,
        heightMm: photoHmm,
        color: resolvedBgColor,
        smartAuto: bgMode === "auto",
        autoHdEnhance: hdOn,
        zoom: 1,
        offsetX: 0,
        offsetY: 0,
        verticalAnchor: 0.5,
      });

      // The user may cancel while the background matte / HD pass is running.
      if (closedRef.current) return;

      onAdd({
        dataUrl: processed?.dataUrl || croppedUrl,
        rawSourceUrl: sourceUrl,
        cutoutUrl: processed?.cutoutUrl,
        bgColor: processed?.appliedColor || resolvedBgColor,
        bgMode,
        hdTier: processed?.hdTier,
        copiesChoice,
      });
    } catch {
      setError("Could not prepare this photo. Please try again.");
    } finally {
      setPreparing(false);
    }
  }, [
    preparing,
    crop,
    preview,
    previewLoading,
    sourceUrl,
    rotation,
    photoWmm,
    photoHmm,
    resolvedBgColor,
    bgMode,
    hdOn,
    copiesChoice,
    onAdd,
  ]);

  // Lock body scroll and move focus into the dialog while it is open.
  useEffect(() => {
    closedRef.current = false;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    return () => {
      closedRef.current = true;
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  // Focus trap + focus restore on close + capture-phase Escape/Enter handling.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      try {
        previouslyFocused?.focus({ preventScroll: true });
      } catch {
        // ignore if trigger unmounted
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
          e.preventDefault();
          first.focus();
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === "Enter" && !e.repeat) {
        // Let any focused form control inside the dialog keep its own Enter
        // behaviour (e.g. a toggle or the CTA); elsewhere Enter confirms.
        const target = e.target as HTMLElement | null;
        if (
          target &&
          dialogRef.current?.contains(target) &&
          target.closest("button, input, select, textarea, a, [role='switch']")
        ) {
          return;
        }
        e.preventDefault();
        void handleAdd();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [handleAdd, onCancel]);

  const canvasCursor = preparing
    ? "progress"
    : hoverHandle
      ? HANDLE_CURSORS[hoverHandle]
      : mode === "mouse-crop"
        ? "crosshair"
        : "grab";

  const nextPhotoNumber = existingPhotoCount + 1;

  const toolsPanelContent = (
    <div className="space-y-3.5">
      {/* Background */}
      <div>
        <p className="mb-1.5 text-[11px] font-bold text-slate-700 dark:text-zinc-200">
          Background
        </p>
        <div className="grid grid-cols-7 gap-1">
          <button
            type="button"
            onClick={() => setBgMode("auto")}
            aria-pressed={bgMode === "auto"}
            className={`col-span-2 flex min-w-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-xl border px-1.5 py-1.5 cursor-pointer transition-colors ${
              bgMode === "auto"
                ? "border-orange-500 bg-orange-500/15 text-orange-700 dark:text-orange-300"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
            title="Smart Dress-Aware auto background colour"
          >
            <span className="inline-flex items-center gap-1 text-[11px] font-bold">
              {bgMode === "auto" ? (
                <Check className="h-3 w-3 shrink-0" />
              ) : (
                <Sparkles className="h-3 w-3 shrink-0" />
              )}
              Auto
            </span>
            <span className="w-full truncate text-center text-[11px] opacity-80">
              Smart auto
            </span>
          </button>
          {PRINT_BG_COLORS.map((option) => {
            const active =
              bgMode === "manual" &&
              manualColor.toLowerCase() === option.val.toLowerCase();
            return (
              <button
                key={option.val}
                type="button"
                onClick={() => {
                  setManualColor(option.val);
                  setBgMode("manual");
                }}
                aria-label={`${option.label} background`}
                aria-pressed={active}
                className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-1.5 cursor-pointer transition-colors ${
                  active
                    ? "border-orange-500 bg-orange-500/10"
                    : "border-slate-200 bg-slate-50 hover:bg-slate-100 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800"
                }`}
              >
                <span
                  className="grid h-5 w-5 place-items-center rounded-full border border-black/10 dark:border-white/20"
                  style={{ backgroundColor: option.val }}
                >
                  {active && <Check className="h-3 w-3 text-white drop-shadow" />}
                </span>
                <span className="truncate text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                  {option.short}
                </span>
              </button>
            );
          })}
          <label
            className={`relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-1.5 cursor-pointer transition-colors ${
              customSwatchActive
                ? "border-orange-500 bg-orange-500/10"
                : "border-slate-200 bg-slate-50 hover:bg-slate-100 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800"
            }`}
            title="Pick a custom backdrop colour"
          >
            <span
              className="grid h-5 w-5 place-items-center rounded-full border border-black/10 dark:border-white/20"
              style={
                customSwatchActive
                  ? { backgroundColor: customColor }
                  : {
                      backgroundImage:
                        "conic-gradient(#ef4444,#eab308,#22c55e,#06b6d4,#3b82f6,#a855f7,#ef4444)",
                    }
              }
            >
              {customSwatchActive && (
                <Check className="h-3 w-3 text-white drop-shadow" />
              )}
            </span>
            <span className="truncate text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
              Custom
            </span>
            <input
              type="color"
              value={customColor}
              onChange={(e) => {
                setCustomColor(e.target.value);
                setManualColor(e.target.value);
                setBgMode("manual");
              }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              aria-label="Custom background colour"
            />
          </label>
        </div>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-500">
          {bgMode === "auto"
            ? "Smart dress-aware colour is picked automatically."
            : "Manual backdrop override for this photo."}
        </p>
      </div>

      {/* Zoom */}
      <div className="rounded-xl border border-slate-200 p-2.5 dark:border-zinc-800">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200">
            Zoom ({zoomPct}%)
          </span>
          <span className="inline-flex items-center gap-1 text-slate-400">
            <button
              type="button"
              onClick={() => setZoomPct(zoomPct - 10)}
              aria-label="Zoom out"
              className="grid h-6 w-6 place-items-center rounded hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomPct(zoomPct + 10)}
              aria-label="Zoom in"
              className="grid h-6 w-6 place-items-center rounded hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
        <input
          type="range"
          aria-label="Quick crop zoom"
          min={50}
          max={300}
          step={1}
          value={zoomPct}
          onChange={(e) => setZoomPct(parseInt(e.target.value, 10))}
          className="h-1.5 w-full appearance-none rounded-lg bg-slate-200 accent-orange-500 cursor-pointer dark:bg-zinc-800"
        />
      </div>

      {/* Toggles */}
      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <span className="text-[11.5px] font-semibold text-slate-700 dark:text-zinc-200">
            Auto HD Enhance
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={hdOn}
            aria-label="Auto HD Enhance"
            onClick={() => setHdOn((v) => !v)}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${
              hdOn ? "bg-orange-500" : "bg-slate-300 dark:bg-zinc-700"
            }`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                hdOn ? "left-[18px]" : "left-0.5"
              }`}
            />
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <span className="text-[11.5px] font-semibold text-slate-700 dark:text-zinc-200">
            2px Black Border
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={borderWidthPx > 0}
            aria-label="2px Black Border"
            onClick={() => onChangeBorder(borderWidthPx <= 0)}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${
              borderWidthPx > 0
                ? "bg-orange-500"
                : "bg-slate-300 dark:bg-zinc-700"
            }`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                borderWidthPx > 0 ? "left-[18px]" : "left-0.5"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Sheet copies */}
      <div className="rounded-xl border border-slate-200 p-2.5 dark:border-zinc-800">
        <p className="mb-1.5 text-[11px] font-semibold text-slate-700 dark:text-zinc-200">
          Sheet Copies
        </p>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: "auto" as const, label: `Auto Split ${splitPreview}` },
              { key: 2 as const, label: "2 Pcs" },
              { key: 4 as const, label: "4 Pcs" },
              ...(maxCopies >= 10 ? [{ key: 5 as const, label: "5 Pcs" }] : []),
              { key: 6 as const, label: "6 Pcs" },
              { key: "max" as const, label: `Max (${maxCopies})` },
            ] as const
          ).map((option) => {
            const active = copiesChoice === option.key;
            return (
              <button
                key={String(option.key)}
                type="button"
                onClick={() => setCopiesChoice(option.key)}
                aria-pressed={active}
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                  active
                    ? "border-orange-500 bg-orange-500 text-white"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-100 dark:bg-zinc-950 md:bg-black/70 md:p-4 md:backdrop-blur-[8px]"
      role="dialog"
      aria-modal="true"
      aria-label="Crop and add photo to print sheet"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-slate-100 outline-none dark:bg-zinc-950 md:h-[min(88vh,780px)] md:w-[min(92vw,1120px)] md:rounded-2xl md:border md:border-slate-200 md:bg-white md:shadow-2xl md:dark:border-zinc-800 md:dark:bg-[#141414]"
      >
        {/* Top Stage Header — matches 1st-image Crop & Ready */}
        <header className="shrink-0 border-b border-slate-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/95 sm:px-5 sm:py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-[14px] font-extrabold text-slate-900 dark:text-white sm:text-[15px]">
                Crop &amp; Ready
              </h2>
              <span className="shrink-0 rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                Photo #{nextPhotoNumber}
              </span>
              {queueRemaining > 1 && (
                <span className="shrink-0 text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                  1 of {queueRemaining}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="hidden rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] tabular-nums text-slate-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 sm:inline-flex">
                {targetDims.width} × {targetDims.height} px • ~{targetDpi} DPI
              </span>
              <button
                type="button"
                onClick={onCancel}
                aria-label="Close quick crop"
                className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Mode Toggle + mm spec — identical to 1st-image Crop & Ready */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-zinc-800 dark:bg-zinc-950">
              <button
                type="button"
                onClick={() => setMode("mouse-crop")}
                aria-pressed={mode === "mouse-crop"}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
                  mode === "mouse-crop"
                    ? "bg-amber-700 text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                <Crop className="h-3 w-3" />
                <span>Full Image Crop</span>
              </button>
              <button
                type="button"
                onClick={() => setMode("frame")}
                aria-pressed={mode === "frame"}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
                  mode === "frame"
                    ? "bg-amber-700 text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                <ScanFace className="h-3 w-3" />
                <span>Passport Frame</span>
              </button>
            </div>
            <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-500 dark:text-zinc-400 whitespace-nowrap">
              {photoWmm} × {photoHmm} mm
              <span className="hidden sm:inline"> · {sizeLabel}</span>
            </span>
          </div>
        </header>

        {/* Main Workspace Body */}
        <div className="relative flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Left / Main: Full Spacious Crop Canvas + 1st-Image Action Dock */}
          <section className="flex min-h-0 flex-1 flex-col bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] md:border-r md:border-slate-200 md:dark:border-zinc-800">
            <div ref={stageRef} className="relative min-h-[240px] flex-1 overflow-hidden">
              <canvas
                ref={canvasRef}
                className="absolute inset-0 h-full w-full touch-none select-none"
                style={{ cursor: canvasCursor }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onPointerLeave={() => setHoverHandle(null)}
              />
              {previewLoading && (
                <div className="absolute inset-0 grid place-items-center bg-zinc-950/75">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                    <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                    Preparing photo…
                  </div>
                </div>
              )}
            </div>

            {/* Compact Floating Crop Controls + Primary CTA (matches 1st-image layout) */}
            <div className="shrink-0 px-3 pb-2.5 pt-1.5 sm:px-4 sm:pb-3">
              <div className="mx-auto max-w-md rounded-2xl border border-slate-200/90 bg-white/95 p-2 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/95">
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const nextLocked = !lockAspect;
                      setLockAspect(nextLocked);
                      if (nextLocked && crop && preview) {
                        const cx = crop.x + crop.w / 2;
                        const cy = crop.y + crop.h / 2;
                        let w = crop.w;
                        let h = w / photoAspect;
                        if (h > preview.height) {
                          h = preview.height;
                          w = h * photoAspect;
                        }
                        applyCrop(
                          clampCropRect(
                            { x: cx - w / 2, y: cy - h / 2, w, h },
                            preview.width,
                            preview.height,
                            true
                          ),
                          true
                        );
                      }
                    }}
                    aria-pressed={!lockAspect}
                    className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                      !lockAspect
                        ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    }`}
                  >
                    {!lockAspect ? (
                      <Unlock className="h-3.5 w-3.5" />
                    ) : (
                      <Lock className="h-3.5 w-3.5" />
                    )}
                    <span>{!lockAspect ? "Free Crop" : "Locked"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => rotate(-90)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>-90°</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => rotate(90)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>+90°</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetCrop}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset</span>
                  </button>
                </div>

                {/* Mobile Primary CTA right inside the crop action dock — matches 1st image */}
                <button
                  type="button"
                  onClick={() => void handleAdd()}
                  disabled={preparing || previewLoading || !crop}
                  className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition-colors hover:bg-amber-800 disabled:opacity-70 cursor-pointer md:hidden"
                >
                  {preparing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Preparing photo…</span>
                    </>
                  ) : (
                    <>
                      <Check className="h-4 w-4" />
                      <span>Add to Sheet / शीट में जोड़ें</span>
                    </>
                  )}
                </button>
                {error && (
                  <p className="mt-2 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-center text-[11px] font-semibold text-red-700 dark:text-red-300 md:hidden">
                    {error}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Desktop Right Sidebar (always visible on md+) */}
          <aside className="hidden min-h-0 shrink-0 flex-col md:flex md:w-[320px] lg:w-[350px] bg-white dark:bg-[#141414]">
            <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
              {toolsPanelContent}
            </div>
            <div className="shrink-0 border-t border-slate-200 p-3 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => void handleAdd()}
                disabled={preparing || previewLoading || !crop}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition-colors hover:bg-amber-800 disabled:opacity-70 cursor-pointer"
              >
                {preparing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Removing background…</span>
                  </>
                ) : (
                  <>
                    <span>Add to Sheet</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
              <p className="mt-1 text-center text-[11px] text-slate-400 dark:text-zinc-500">
                Press Enter to add · Esc to cancel
              </p>
            </div>
          </aside>

          {/* Mobile Collapsible Tools Drawer — hidden by default, toggled by bottom Tools/Hide button */}
          {mobileToolsOpen && (
            <div className="md:hidden absolute inset-0 z-20 flex flex-col justify-end">
              <button
                type="button"
                aria-label="Hide tools"
                onClick={() => setMobileToolsOpen(false)}
                className="flex-1 bg-black/45 backdrop-blur-[2px]"
              />
              <div className="studio-sheet-enter flex max-h-[64dvh] flex-col rounded-t-2xl border-t border-slate-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-2.5 dark:border-zinc-800">
                  <div className="flex items-center gap-2">
                    <span className="h-1 w-6 rounded-full bg-amber-500" />
                    <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                      Photo Tools · Background &amp; Copies
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileToolsOpen(false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-600 dark:border-zinc-700 dark:text-zinc-300 cursor-pointer"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                    <span>Hide</span>
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
                  {toolsPanelContent}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Mobile Bottom Dock — matches 1st-image [ 1. Crop | 2. Print | ^ Tools / Hide ] */}
        <nav
          aria-label="Add Photo Crop Controls"
          className="md:hidden shrink-0 grid grid-cols-3 gap-0.5 rounded-t-xl border-t border-slate-200 bg-white/95 px-1 pt-1 pb-safe backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/95"
        >
          <button
            type="button"
            onClick={() => setMobileToolsOpen(false)}
            className={`flex flex-col items-center justify-center rounded-lg py-1.5 transition-colors cursor-pointer ${
              !mobileToolsOpen
                ? "bg-amber-50/90 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400"
                : "text-slate-500 dark:text-zinc-400"
            }`}
          >
            <Crop className="mb-0.5 h-4 w-4" />
            <span className="text-[11px] font-bold leading-none">1. Crop</span>
          </button>

          <button
            type="button"
            onClick={onCancel}
            className="flex flex-col items-center justify-center rounded-lg py-1.5 text-slate-500 transition-colors hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200 cursor-pointer"
          >
            <Printer className="mb-0.5 h-4 w-4" />
            <span className="text-[11px] font-bold leading-none">2. Print</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileToolsOpen((open) => !open)}
            aria-expanded={mobileToolsOpen}
            className={`flex flex-col items-center justify-center rounded-lg py-1.5 transition-colors cursor-pointer ${
              mobileToolsOpen
                ? "bg-amber-700 text-white"
                : "bg-slate-100/80 text-slate-600 dark:bg-zinc-800/80 dark:text-zinc-300"
            }`}
          >
            {mobileToolsOpen ? (
              <ChevronDown className="mb-0.5 h-4 w-4" />
            ) : (
              <ChevronUp className="mb-0.5 h-4 w-4" />
            )}
            <span className="text-[11px] font-bold leading-none">
              {mobileToolsOpen ? "Hide" : "Tools"}
            </span>
          </button>
        </nav>
      </div>
    </div>
  );
};

export default AddPhotoQuickCropModal;

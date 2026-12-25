/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, useMemo } from "react";
import {
  GOVT_FORM_PRESETS,
  GOVT_PRESET_CATEGORIES,
  GovtFormPreset,
  GovtPresetCategory,
} from "../types";
import {
  Download,
  CheckCircle2,
  FileImage,
  Sliders,
  ArrowLeft,
  AlertTriangle,
  Sparkles,
  PenTool,
  Upload,
  Trash2,
  Archive,
  Share2,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
} from "lucide-react";
import JSZip from "jszip";
import { shareOrDownloadDataUrl, triggerFileDownload } from "../utils/shareOutput";

interface SinglePhotoExportProps {
  processedImage: string;
  headerSwitcher?: React.ReactNode;
  onBackToFilters?: () => void;
  onRequestEnableDopStrip?: () => void;
  dopStripEnabled?: boolean;
  mobileToolsOpen?: boolean;
  onSetMobileToolsOpen?: (open: boolean) => void;
}

interface ExportResult {
  dataUrl: string;
  sizeKb: number;
  quality: number;
  widthPx: number;
  heightPx: number;
  requestedWidthPx: number;
  requestedHeightPx: number;
  wasAutoFitted: boolean;
}

function calcDataUrlSizeKb(dataUrl: string): number {
  const base64 = dataUrl.split(",")[1] || "";
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, (base64.length * 3) / 4 - padding) / 1024;
}

function renderCroppedCanvas(
  img: HTMLImageElement,
  widthPx: number,
  heightPx: number,
  format: "image/jpeg" | "image/png"
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");

  if (format === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, widthPx, heightPx);
  } else {
    ctx.clearRect(0, 0, widthPx, heightPx);
  }

  const srcRatio = img.width / img.height;
  const dstRatio = widthPx / heightPx;
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;

  if (srcRatio > dstRatio) {
    sw = img.height * dstRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / dstRatio;
    sy = (img.height - sh) / 2;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, widthPx, heightPx);
  return canvas;
}

function binarySearchJpeg(canvas: HTMLCanvasElement, maxKb: number) {
  let low = 0.12;
  let high = 0.96;
  let bestUrl = canvas.toDataURL("image/jpeg", low);
  let bestQuality = low;
  let bestKb = calcDataUrlSizeKb(bestUrl);

  for (let i = 0; i < 9; i++) {
    const mid = (low + high) / 2;
    const candidate = canvas.toDataURL("image/jpeg", mid);
    const kb = calcDataUrlSizeKb(candidate);
    if (kb <= maxKb) {
      bestUrl = candidate;
      bestQuality = mid;
      bestKb = kb;
      low = mid;
    } else {
      high = mid;
    }
  }

  return { dataUrl: bestUrl, quality: bestQuality, sizeKb: bestKb };
}

async function compressImageToTargetKb(
  imageSrc: string,
  widthPx: number,
  heightPx: number,
  maxKb: number,
  format: "image/jpeg" | "image/png",
  autoFitForKb: boolean
): Promise<ExportResult> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to load processed image"));
    img.src = imageSrc;
  });

  const canvas = renderCroppedCanvas(img, widthPx, heightPx, format);

  if (format === "image/png") {
    const dataUrl = canvas.toDataURL("image/png");
    return {
      dataUrl,
      sizeKb: Number(calcDataUrlSizeKb(dataUrl).toFixed(1)),
      quality: 100,
      widthPx,
      heightPx,
      requestedWidthPx: widthPx,
      requestedHeightPx: heightPx,
      wasAutoFitted: false,
    };
  }

  let best = binarySearchJpeg(canvas, maxKb);
  let finalW = widthPx;
  let finalH = heightPx;
  let wasAutoFitted = false;

  if (best.sizeKb > maxKb && autoFitForKb) {
    const scales = [0.9, 0.8, 0.72, 0.64, 0.56, 0.48, 0.4, 0.32, 0.25];
    for (const scale of scales) {
      const candidateW = Math.max(80, Math.round(widthPx * scale));
      const candidateH = Math.max(80, Math.round(heightPx * scale));
      if (candidateW === finalW && candidateH === finalH) continue;
      const scaledCanvas = renderCroppedCanvas(img, candidateW, candidateH, format);
      const attempt = binarySearchJpeg(scaledCanvas, maxKb);
      best = attempt;
      finalW = candidateW;
      finalH = candidateH;
      wasAutoFitted = true;
      if (attempt.sizeKb <= maxKb) {
        break;
      }
    }
  }

  return {
    dataUrl: best.dataUrl,
    sizeKb: Number(best.sizeKb.toFixed(1)),
    quality: Math.round(best.quality * 100),
    widthPx: finalW,
    heightPx: finalH,
    requestedWidthPx: widthPx,
    requestedHeightPx: heightPx,
    wasAutoFitted,
  };
}

/**
 * Cleans a photographed paper signature: removes grey paper background shadows,
 * optionally converts ink to crisp Jet Black or Royal Blue, auto-trims margins,
 * centers onto target portal pixel dimensions, and compresses under exact KB ceiling.
 */
async function processSignatureToTargetKb(
  sigSrc: string,
  widthPx: number,
  heightPx: number,
  maxKb: number,
  inkTone: "black" | "blue" | "original",
  threshold: number
): Promise<ExportResult> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to load signature image"));
    img.src = sigSrc;
  });

  // Work at clean intermediate resolution for fast ink extraction
  const maxSrc = 1000;
  const sScale = Math.min(1, maxSrc / Math.max(img.width, img.height, 1));
  const sw = Math.max(60, Math.round(img.width * sScale));
  const sh = Math.max(30, Math.round(img.height * sScale));

  const work = document.createElement("canvas");
  work.width = sw;
  work.height = sh;
  const wctx = work.getContext("2d", { willReadFrequently: true })!;
  wctx.fillStyle = "#ffffff";
  wctx.fillRect(0, 0, sw, sh);
  wctx.drawImage(img, 0, 0, sw, sh);

  const imgData = wctx.getImageData(0, 0, sw, sh);
  const d = imgData.data;

  // Estimate paper brightness from corners
  const cutoff = Math.max(90, Math.min(245, threshold));
  let minX = sw;
  let minY = sh;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = (y * sw + x) * 4;
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      if (lum >= cutoff) {
        // Pure clean studio white paper
        d[idx] = 255;
        d[idx + 1] = 255;
        d[idx + 2] = 255;
      } else {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        // Smooth anti-aliased ink darkness factor
        const darkness = Math.min(1, Math.max(0, (cutoff - lum) / Math.max(25, cutoff * 0.6)));
        const boosted = Math.pow(darkness, 0.72);
        if (inkTone === "black") {
          const v = Math.round(255 * (1 - boosted * 0.94));
          d[idx] = v;
          d[idx + 1] = v;
          d[idx + 2] = v;
        } else if (inkTone === "blue") {
          d[idx] = Math.round(255 * (1 - boosted * 0.92));
          d[idx + 1] = Math.round(255 * (1 - boosted * 0.78));
          d[idx + 2] = Math.round(255 * (1 - boosted * 0.35));
        } else {
          // Original ink color with crisp contrast boost
          d[idx] = Math.max(0, Math.round(r * (1 - boosted * 0.25)));
          d[idx + 1] = Math.max(0, Math.round(g * (1 - boosted * 0.25)));
          d[idx + 2] = Math.max(0, Math.round(b * (1 - boosted * 0.25)));
        }
      }
    }
  }
  wctx.putImageData(imgData, 0, 0);

  // Auto-trim surrounding whitespace with 8% breathing padding
  let cropX = 0;
  let cropY = 0;
  let cropW = sw;
  let cropH = sh;
  if (maxX > minX + 10 && maxY > minY + 6) {
    const padX = Math.round((maxX - minX) * 0.08) + 4;
    const padY = Math.round((maxY - minY) * 0.14) + 4;
    cropX = Math.max(0, minX - padX);
    cropY = Math.max(0, minY - padY);
    cropW = Math.min(sw - cropX, maxX - minX + padX * 2);
    cropH = Math.min(sh - cropY, maxY - minY + padY * 2);
  }

  const out = document.createElement("canvas");
  out.width = widthPx;
  out.height = heightPx;
  const octx = out.getContext("2d")!;
  octx.fillStyle = "#ffffff";
  octx.fillRect(0, 0, widthPx, heightPx);

  const fitScale = Math.min((widthPx * 0.92) / cropW, (heightPx * 0.86) / cropH);
  const dw = cropW * fitScale;
  const dh = cropH * fitScale;
  const dx = (widthPx - dw) / 2;
  const dy = (heightPx - dh) / 2;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = "high";
  octx.drawImage(work, cropX, cropY, cropW, cropH, dx, dy, dw, dh);

  const best = binarySearchJpeg(out, maxKb);
  return {
    dataUrl: best.dataUrl,
    sizeKb: Number(best.sizeKb.toFixed(1)),
    quality: Math.round(best.quality * 100),
    widthPx,
    heightPx,
    requestedWidthPx: widthPx,
    requestedHeightPx: heightPx,
    wasAutoFitted: false,
  };
}

export const SinglePhotoExport: React.FC<SinglePhotoExportProps> = ({
  processedImage,
  headerSwitcher,
  onBackToFilters,
  onRequestEnableDopStrip,
  dopStripEnabled = false,
  mobileToolsOpen: controlledMobileToolsOpen,
  onSetMobileToolsOpen,
}) => {
  const [internalMobileToolsOpen, setInternalMobileToolsOpen] = useState<boolean>(false);
  const mobileToolsOpen =
    controlledMobileToolsOpen !== undefined ? controlledMobileToolsOpen : internalMobileToolsOpen;
  const setMobileToolsOpen = (next: boolean) => {
    if (onSetMobileToolsOpen) onSetMobileToolsOpen(next);
    else setInternalMobileToolsOpen(next);
  };

  const [activeCategory, setActiveCategory] = useState<GovtPresetCategory>("ssc-police");
  const [selectedPresetId, setSelectedPresetId] = useState<string>(GOVT_FORM_PRESETS[0].id);
  const [exportSubTab, setExportSubTab] = useState<"photo" | "signature">("photo");

  // Photo export settings
  const [customWidth, setCustomWidth] = useState<number>(GOVT_FORM_PRESETS[0].widthPx);
  const [customHeight, setCustomHeight] = useState<number>(GOVT_FORM_PRESETS[0].heightPx);
  const [targetKb, setTargetKb] = useState<number>(GOVT_FORM_PRESETS[0].maxKb);
  const [format, setFormat] = useState<"image/jpeg" | "image/png">("image/jpeg");
  const [autoFitForKb, setAutoFitForKb] = useState<boolean>(true);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [isCompressing, setIsCompressing] = useState<boolean>(false);

  // Companion Signature Cleaner & KB Sizer
  const [rawSignatureUrl, setRawSignatureUrl] = useState<string | null>(null);
  const [sigUploadError, setSigUploadError] = useState<string | null>(null);
  const [sigWidth, setSigWidth] = useState<number>(400);
  const [sigHeight, setSigHeight] = useState<number>(200);
  const [sigMaxKb, setSigMaxKb] = useState<number>(20);
  const [sigInkTone, setSigInkTone] = useState<"black" | "blue" | "original">("black");
  const [sigThreshold, setSigThreshold] = useState<number>(190);
  const [sigResult, setSigResult] = useState<ExportResult | null>(null);
  const [isProcessingSig, setIsProcessingSig] = useState<boolean>(false);

  const activePreset = useMemo(
    () => GOVT_FORM_PRESETS.find((p) => p.id === selectedPresetId) || null,
    [selectedPresetId]
  );

  const categoryPresets = useMemo(
    () => GOVT_FORM_PRESETS.filter((p) => p.category === activeCategory),
    [activeCategory]
  );

  const applyPreset = (preset: GovtFormPreset) => {
    setSelectedPresetId(preset.id);
    setActiveCategory(preset.category);
    setCustomWidth(preset.widthPx);
    setCustomHeight(preset.heightPx);
    setTargetKb(preset.maxKb);
    setFormat(preset.format);
    if (preset.signatureSpec) {
      setSigWidth(preset.signatureSpec.widthPx);
      setSigHeight(preset.signatureSpec.heightPx);
      setSigMaxKb(preset.signatureSpec.maxKb);
    }
  };

  useEffect(() => {
    let active = true;
    if (!processedImage) return;

    setIsCompressing(true);
    const timer = window.setTimeout(() => {
      compressImageToTargetKb(
        processedImage,
        Math.max(100, Math.min(2000, customWidth || 350)),
        Math.max(100, Math.min(2000, customHeight || 450)),
        Math.max(10, Math.min(2000, targetKb || 50)),
        format,
        autoFitForKb
      )
        .then((res) => {
          if (active) {
            setResult(res);
            setIsCompressing(false);
          }
        })
        .catch((err) => {
          console.error("Single photo compression failed:", err);
          if (active) setIsCompressing(false);
        });
    }, 140);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [processedImage, customWidth, customHeight, targetKb, format, autoFitForKb]);

  useEffect(() => {
    let active = true;
    if (!rawSignatureUrl) {
      setSigResult(null);
      return;
    }

    setIsProcessingSig(true);
    const timer = window.setTimeout(() => {
      processSignatureToTargetKb(
        rawSignatureUrl,
        Math.max(80, Math.min(1200, sigWidth || 400)),
        Math.max(40, Math.min(600, sigHeight || 160)),
        Math.max(5, Math.min(300, sigMaxKb || 20)),
        sigInkTone,
        sigThreshold
      )
        .then((res) => {
          if (active) {
            setSigResult(res);
            setIsProcessingSig(false);
          }
        })
        .catch((err) => {
          console.error("Signature processing failed:", err);
          if (active) setIsProcessingSig(false);
        });
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [rawSignatureUrl, sigWidth, sigHeight, sigMaxKb, sigInkTone, sigThreshold]);

  const handleUploadSignature = (file: File | null) => {
    if (!file) return;
    setSigUploadError(null);
    if (file.type && !file.type.startsWith("image/")) {
      setSigUploadError("Please choose an image file (PNG, JPG or WEBP) for the signature.");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setSigUploadError("Signature image is too large (maximum 20 MB). Please use a smaller image.");
      return;
    }
    const reader = new FileReader();
    const handleReadFailure = () => {
      setSigUploadError("Could not read that signature image from this device. Please try again.");
    };
    reader.onerror = handleReadFailure;
    reader.onabort = handleReadFailure;
    reader.onload = () => {
      const result = String(reader.result || "");
      if (!result) {
        setSigUploadError("Could not read that signature image from this device. Please try again.");
        return;
      }
      setRawSignatureUrl(result);
      setSigUploadError(null);
      setExportSubTab("signature");
    };
    reader.readAsDataURL(file);
  };

  const handleDownloadPhoto = () => {
    if (!result) return;
    const ext = format === "image/png" ? "png" : "jpg";
    const link = document.createElement("a");
    link.download = `PortalPhoto_${selectedPresetId}_${result.widthPx}x${result.heightPx}_${Math.round(result.sizeKb)}KB.${ext}`;
    link.href = result.dataUrl;
    link.click();
  };

  const handleDownloadSignature = () => {
    if (!sigResult) return;
    const link = document.createElement("a");
    link.download = `PortalSign_${selectedPresetId}_${sigResult.widthPx}x${sigResult.heightPx}_${Math.round(sigResult.sizeKb)}KB.jpg`;
    link.href = sigResult.dataUrl;
    link.click();
  };

  const handleDownloadComboZip = async () => {
    if (!result || !sigResult) return;
    try {
      const zip = new JSZip();
      const photoExt = format === "image/png" ? "png" : "jpg";
      const photoBase64 = result.dataUrl.split(",")[1] || "";
      const sigBase64 = sigResult.dataUrl.split(",")[1] || "";
      zip.file(
        `Photo_${selectedPresetId}_${result.widthPx}x${result.heightPx}_${Math.round(result.sizeKb)}KB.${photoExt}`,
        photoBase64,
        { base64: true }
      );
      zip.file(
        `Signature_${selectedPresetId}_${sigResult.widthPx}x${sigResult.heightPx}_${Math.round(sigResult.sizeKb)}KB.jpg`,
        sigBase64,
        { base64: true }
      );
      const blob = await zip.generateAsync({ type: "blob" });
      triggerFileDownload(blob, `GovtForm_Photo_Sign_Combo_${selectedPresetId}.zip`);
    } catch (err) {
      console.error("Combo ZIP export failed:", err);
    }
  };

  const handleShareActive = async () => {
    if (exportSubTab === "signature" && sigResult) {
      await shareOrDownloadDataUrl(
        sigResult.dataUrl,
        `PortalSign_${selectedPresetId}_${Math.round(sigResult.sizeKb)}KB.jpg`,
        "Portal Signature"
      );
      return;
    }
    if (result) {
      const ext = format === "image/png" ? "png" : "jpg";
      await shareOrDownloadDataUrl(
        result.dataUrl,
        `PortalPhoto_${selectedPresetId}_${Math.round(result.sizeKb)}KB.${ext}`,
        "Passport Portal Photo"
      );
    }
  };

  const withinLimit = result ? result.sizeKb <= targetKb || format === "image/png" : true;
  const sigWithinLimit = sigResult ? sigResult.sizeKb <= sigMaxKb : true;

  return (
    <div className="flex flex-col md:flex-row gap-1.5 md:gap-3 w-full flex-1 h-full min-h-0 overflow-hidden">
      {/* Left Controls Sidebar (Collapsible bottom drawer on mobile so Photo/Signature Preview stays pinned on top) */}
      <div
        className={`${
          mobileToolsOpen ? "flex" : "hidden md:flex"
        } order-2 md:order-1 max-h-[44dvh] md:max-h-none md:w-[270px] lg:w-[330px] xl:w-[370px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
      >
        <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
          <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
            Govt Presets · KB &amp; Signature Settings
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
          {/* 4 Pinned Govt & Exam Category Switcher */}
          <div className="space-y-2">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
              <FileImage className="w-3.5 h-3.5 text-amber-600" />
              Govt Exam &amp; Portal Presets (4 Packs)
            </span>

            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
              {GOVT_PRESET_CATEGORIES.map((cat) => {
                const active = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setActiveCategory(cat.id);
                      const first = GOVT_FORM_PRESETS.find((p) => p.category === cat.id);
                      if (first) applyPreset(first);
                    }}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer truncate ${
                      active
                        ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    {cat.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5">
              {categoryPresets.map((preset) => {
                const active = selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={`w-full px-2.5 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                      active
                        ? "border-amber-600 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300"
                        : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/60 hover:border-slate-300 dark:hover:border-zinc-700 text-slate-700 dark:text-zinc-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold truncate">{preset.name}</span>
                      {preset.requiresDopStrip && (
                        <span className="text-[11px] font-mono text-amber-700 dark:text-amber-400 shrink-0">
                          DOP
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono tabular-nums mt-0.5 truncate">
                      {preset.subtitle}
                      {preset.signatureSpec ? ` · Sign ≤${preset.signatureSpec.maxKb}KB` : ""}
                    </div>
                  </button>
                );
              })}
            </div>

            {activePreset?.requiresDopStrip && !dopStripEnabled && onRequestEnableDopStrip && (
              <div className="px-2.5 py-2 rounded-xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-300/70 dark:border-amber-800/60 flex items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-300">
                <span>This exam often requires Name + Date of Photo (DOP) strip.</span>
                <button
                  type="button"
                  onClick={onRequestEnableDopStrip}
                  className="px-2 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-semibold shrink-0 cursor-pointer transition-colors"
                >
                  Add DOP
                </button>
              </div>
            )}
          </div>

          {/* Photo vs Companion Signature Switcher */}
          <div className="pt-2.5 border-t border-slate-100 dark:border-zinc-800 space-y-3">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setExportSubTab("photo")}
                className={`py-1.5 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  exportSubTab === "photo"
                    ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                    : "text-slate-500 dark:text-zinc-400"
                }`}
              >
                <FileImage className="w-3.5 h-3.5 text-amber-600" />
                <span>Photo ({targetKb} KB)</span>
              </button>
              <button
                type="button"
                onClick={() => setExportSubTab("signature")}
                className={`py-1.5 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  exportSubTab === "signature"
                    ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                    : "text-slate-500 dark:text-zinc-400"
                }`}
              >
                <PenTool className="w-3.5 h-3.5 text-emerald-600" />
                <span>Signature ({sigMaxKb} KB)</span>
              </button>
            </div>

            {exportSubTab === "photo" ? (
              <div className="space-y-3">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-amber-600" />
                  Photo Pixels &amp; Exact KB Limit
                </span>

                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label htmlFor="single-export-width" className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 block mb-0.5">
                      Width (px)
                    </label>
                    <input
                      id="single-export-width"
                      type="number"
                      min={100}
                      max={2000}
                      value={customWidth}
                      onChange={(e) => {
                        setSelectedPresetId("custom");
                        const parsed = parseInt(e.target.value, 10);
                        if (Number.isFinite(parsed) && parsed > 0) setCustomWidth(parsed);
                      }}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="single-export-height" className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 block mb-0.5">
                      Height (px)
                    </label>
                    <input
                      id="single-export-height"
                      type="number"
                      min={100}
                      max={2000}
                      value={customHeight}
                      onChange={(e) => {
                        setSelectedPresetId("custom");
                        const parsed = parseInt(e.target.value, 10);
                        if (Number.isFinite(parsed) && parsed > 0) setCustomHeight(parsed);
                      }}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="single-export-format" className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 block mb-0.5">
                      Format
                    </label>
                    <select
                      id="single-export-format"
                      value={format}
                      onChange={(e) => setFormat(e.target.value as "image/jpeg" | "image/png")}
                      className="w-full px-2 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                    >
                      <option value="image/jpeg">JPEG</option>
                      <option value="image/png">PNG</option>
                    </select>
                  </div>
                </div>

                {format === "image/jpeg" && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
                      <span>Max File Size</span>
                      <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
                        ≤ {targetKb} KB
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Maximum file size in KB"
                      min={15}
                      max={300}
                      step={5}
                      value={targetKb}
                      onChange={(e) => {
                        setSelectedPresetId("custom");
                        setTargetKb(Number(e.target.value));
                      }}
                      className="w-full h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
                    />
                    <label className="flex items-start gap-2 pt-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoFitForKb}
                        onChange={(e) => setAutoFitForKb(e.target.checked)}
                        className="mt-0.5 w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
                      />
                      <span className="text-[11px] leading-snug text-slate-600 dark:text-zinc-400">
                        Auto-fit pixels only if JPEG quality still exceeds ≤ {targetKb} KB.
                      </span>
                    </label>
                  </div>
                )}
              </div>
            ) : (
              /* SIGNATURE CLEANER & KB SIZER CONTROLS */
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                    Signature Auto-Cleaner
                  </span>
                  {rawSignatureUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setRawSignatureUrl(null);
                        setSigUploadError(null);
                      }}
                      className="min-h-[32px] text-[11px] font-semibold text-red-700 hover:underline dark:text-red-300 flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 rounded"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" /> Clear
                    </button>
                  )}
                </div>

                <label className="w-full py-2 px-3 rounded-xl border border-dashed border-emerald-500/70 bg-emerald-50/50 dark:bg-emerald-950/20 hover:bg-emerald-50 dark:hover:bg-emerald-950/35 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{rawSignatureUrl ? "Replace Signature Photo" : "Upload Paper Signature Photo"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      handleUploadSignature(e.target.files?.[0] || null);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>

                {sigUploadError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[11px] font-semibold text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
                  >
                    {sigUploadError}
                  </p>
                )}

                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label htmlFor="single-export-sig-width" className="text-[11px] text-slate-500 block mb-0.5">Width (px)</label>
                    <input
                      id="single-export-sig-width"
                      type="number"
                      min={80}
                      max={1200}
                      value={sigWidth}
                      onChange={(e) => {
                        const parsed = parseInt(e.target.value, 10);
                        if (Number.isFinite(parsed) && parsed > 0) setSigWidth(parsed);
                      }}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                    />
                  </div>
                  <div>
                    <label htmlFor="single-export-sig-height" className="text-[11px] text-slate-500 block mb-0.5">Height (px)</label>
                    <input
                      id="single-export-sig-height"
                      type="number"
                      min={40}
                      max={600}
                      value={sigHeight}
                      onChange={(e) => {
                        const parsed = parseInt(e.target.value, 10);
                        if (Number.isFinite(parsed) && parsed > 0) setSigHeight(parsed);
                      }}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-0.5">Max KB</label>
                    <input
                      type="number"
                      min={5}
                      max={200}
                      value={sigMaxKb}
                      onChange={(e) => setSigMaxKb(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                    />
                  </div>
                </div>

                {/* Quick Indian Exam Signature Size Presets */}
                <div className="grid grid-cols-2 gap-1 text-[11px]">
                  {[
                    { label: "SSC / RRB (140×60)", w: 140, h: 60, kb: 20 },
                    { label: "UPSC (350×350)", w: 350, h: 350, kb: 40 },
                    { label: "IBPS / SBI (140×60)", w: 140, h: 60, kb: 20 },
                    { label: "PAN / NSDL (213×213)", w: 213, h: 213, kb: 30 },
                  ].map((sp) => (
                    <button
                      key={sp.label}
                      type="button"
                      onClick={() => {
                        setSigWidth(sp.w);
                        setSigHeight(sp.h);
                        setSigMaxKb(sp.kb);
                      }}
                      className={`py-1 px-1.5 rounded-md border font-medium truncate cursor-pointer transition-colors ${
                        sigWidth === sp.w && sigHeight === sp.h && sigMaxKb === sp.kb
                          ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300"
                          : "border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
                      }`}
                    >
                      {sp.label}
                    </button>
                  ))}
                </div>

                {/* Ink Color Boost */}
                <div className="grid grid-cols-3 gap-1 text-[11px]">
                  {(
                    [
                      { id: "black", label: "Jet Black" },
                      { id: "blue", label: "Royal Blue" },
                      { id: "original", label: "Original Ink" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSigInkTone(t.id)}
                      className={`py-1.5 rounded-lg border font-semibold cursor-pointer ${
                        sigInkTone === t.id
                          ? "bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-slate-900 dark:border-zinc-100"
                          : "border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {/* White paper wipe threshold */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-zinc-400">
                    <span className="font-sans">Paper Background Wipe</span>
                    <span>{sigThreshold}</span>
                  </div>
                  <input
                    type="range"
                    min={110}
                    max={240}
                    value={sigThreshold}
                    onChange={(e) => setSigThreshold(Number(e.target.value))}
                    className="w-full h-1.5 accent-emerald-600"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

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

      {/* Right Dominant Preview Stage (Pinned on top on mobile for zero-scroll viewing) */}
      <div className="order-1 md:order-2 flex-1 min-w-0 min-h-0 h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex flex-col">
        <div className="px-2.5 sm:px-4 py-1.5 sm:py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 shrink-0 min-h-[40px] sm:min-h-[44px]">
          <div className="flex items-center gap-1.5 sm:gap-2.5 flex-wrap">
            {headerSwitcher}
            <button
              type="button"
              onClick={() => setMobileToolsOpen(!mobileToolsOpen)}
              className={`md:hidden px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                mobileToolsOpen
                  ? "bg-amber-700 border-amber-700 text-white"
                  : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200"
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>{mobileToolsOpen ? "Hide" : "Presets & KB"}</span>
              {mobileToolsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
            </button>
            {!headerSwitcher && (
              <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100">
                Online Portal Ready Preview
              </h2>
            )}
          </div>

          {exportSubTab === "photo" && result && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
              <span>
                {result.widthPx}×{result.heightPx} px
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  withinLimit
                    ? "text-emerald-600 dark:text-emerald-400 font-bold"
                    : "text-amber-600 font-bold"
                }
              >
                {result.sizeKb} KB
              </span>
              <span aria-hidden="true">·</span>
              <span>Q{result.quality}%</span>
            </div>
          )}

          {exportSubTab === "signature" && sigResult && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
              <span>
                {sigResult.widthPx}×{sigResult.heightPx} px
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  sigWithinLimit
                    ? "text-emerald-600 dark:text-emerald-400 font-bold"
                    : "text-amber-600 font-bold"
                }
              >
                {sigResult.sizeKb} KB
              </span>
            </div>
          )}
        </div>

        <div className="flex-1 min-h-0 md:min-h-[340px] flex flex-col items-center justify-center p-5 bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] overflow-hidden">
          {exportSubTab === "photo" ? (
            <>
              <div className="bg-white p-2 rounded-lg shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] ring-1 ring-slate-900/10 max-h-full flex items-center justify-center">
                {result ? (
                  <img
                    src={result.dataUrl}
                    alt="Compressed single passport photo"
                    className="max-h-full md:max-h-[calc(100dvh-215px)] min-h-0 md:min-h-[220px] w-auto object-contain rounded-xs block"
                  />
                ) : (
                  <div className="w-52 h-64 bg-slate-200 dark:bg-zinc-800 animate-pulse rounded" />
                )}
              </div>

              {result && withinLimit && (
                <div className="mt-3 flex flex-col items-center gap-1 text-center">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Ready for {activePreset ? activePreset.name : "Govt / Exam portal"} upload
                    </span>
                  </div>
                  {result.wasAutoFitted && (
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                      Auto-fitted from {result.requestedWidthPx}×{result.requestedHeightPx} to{" "}
                      {result.widthPx}×{result.heightPx} px to fit under ≤ {targetKb} KB.
                    </div>
                  )}
                </div>
              )}

              {result && !withinLimit && (
                <div className="mt-3 max-w-md px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/35 text-xs text-amber-900 dark:text-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-start gap-1.5 leading-snug">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <span>
                      Output is <strong className="font-mono tabular-nums">{result.sizeKb} KB</strong>{" "}
                      (exceeds ≤ {targetKb} KB).
                    </span>
                  </div>
                  {!autoFitForKb && (
                    <button
                      type="button"
                      onClick={() => setAutoFitForKb(true)}
                      className="px-2.5 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Auto-Fit to ≤ {targetKb} KB</span>
                    </button>
                  )}
                </div>
              )}
            </>
          ) : sigResult ? (
            <div className="flex flex-col items-center gap-3 max-w-lg w-full">
              <div className="bg-white p-4 rounded-xl shadow-[0_20px_50px_-14px_rgba(15,23,42,0.28)] border border-slate-200 flex items-center justify-center w-full">
                <img
                  src={sigResult.dataUrl}
                  alt="Cleaned portal signature"
                  className="max-h-52 max-w-full object-contain block border border-slate-200/70"
                />
              </div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Cleaned pure-white background · {sigResult.widthPx}×{sigResult.heightPx} px ·{" "}
                  {sigResult.sizeKb} KB (limit ≤ {sigMaxKb} KB)
                </span>
              </div>
            </div>
          ) : (
            <div className="text-center space-y-2.5 max-w-sm">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60 flex items-center justify-center mx-auto">
                <PenTool className="w-6 h-6 text-emerald-600" />
              </div>
              <div className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                Govt Portal Signature Auto-Cleaner
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                Upload a photo of a signature on white paper. We automatically wipe paper shadows, boost black/blue ink, trim empty borders, and size it under {sigMaxKb} KB.
              </p>
              <label className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Signature Image</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    handleUploadSignature(e.target.files?.[0] || null);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
              </label>
            </div>
          )}
        </div>

        {/* Pinned Download Footer */}
        <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!result || isCompressing}
            onClick={handleDownloadPhoto}
            className="flex-1 py-2.5 px-4 bg-amber-700 hover:bg-amber-800 active:scale-[0.99] text-white font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>
              {isCompressing
                ? "Optimizing Photo..."
                : `Download Photo (${result ? `${result.sizeKb} KB` : ""})`}
            </span>
          </button>

          {sigResult && (
            <button
              type="button"
              disabled={isProcessingSig}
              onClick={handleDownloadSignature}
              className="py-2.5 px-3.5 bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 whitespace-nowrap"
            >
              <PenTool className="w-3.5 h-3.5 shrink-0" />
              <span>Sign ({sigResult.sizeKb} KB)</span>
            </button>
          )}

          {result && sigResult && (
            <button
              type="button"
              disabled={isCompressing || isProcessingSig}
              onClick={handleDownloadComboZip}
              data-tip="Download Photo + Signature together in 1 ZIP"
              data-tip-pos="top"
              className="py-2.5 px-3.5 bg-slate-900 hover:bg-slate-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900 font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 whitespace-nowrap"
            >
              <Archive className="w-3.5 h-3.5 shrink-0" />
              <span>Combo ZIP</span>
            </button>
          )}

          <button
            type="button"
            disabled={(exportSubTab === "signature" ? !sigResult : !result) || isCompressing}
            onClick={handleShareActive}
            data-tip="Share to WhatsApp / Apps"
            data-tip-pos="top"
            data-tip-align="right"
            aria-label="Share portal image"
            className="py-2.5 px-3 border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Share2 className="w-3.5 h-3.5 shrink-0" />
            <span>Share</span>
          </button>
        </div>
      </div>
    </div>
  );
};

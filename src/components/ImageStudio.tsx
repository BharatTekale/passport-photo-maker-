/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useId } from "react";
import {
  Sparkles,
  Upload,
  Download,
  ImagePlus,
  Wand2,
  RefreshCcw,
  Columns2,
  ArrowRight,
  Trash2,
  Layers,
  Check,
  Printer,
  X,
  ChevronUp,
  ChevronDown,
  Share2,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from "lucide-react";
import { useRegisterStudioHistory } from "../utils/studioUndoBus";
import { shareOrDownloadDataUrl } from "../utils/shareOutput";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import { useZoomGestures } from "../hooks/useZoomGestures";
import { buildAiFallbackNotice, classifyAiFailure } from "../utils/aiFallback";
import {
  AI_IMAGE_TOO_LARGE_MESSAGE,
  getImageExtensionFromDataUrl,
  isAiImageDataUrlOversized,
} from "../utils/imageDataUrl";

interface ImageStudioProps {
  currentPassportImage?: string | null;
  onSendToPassport?: (dataUrl: string) => void;
}

interface GeneratedItem {
  id: string;
  image: string;
  prompt: string;
  mode: "create" | "edit";
  aspectRatio: string;
  imageSize: string;
  createdAt: string;
}

const ASPECT_RATIOS = [
  { id: "1:1", label: "1:1 Square" },
  { id: "3:4", label: "3:4 Portrait" },
  { id: "4:3", label: "4:3 Landscape" },
  { id: "9:16", label: "9:16 Story" },
  { id: "16:9", label: "16:9 Wide" },
] as const;

const IMAGE_SIZES = ["1K", "2K", "4K"] as const;

const CREATE_PRESETS = [
  {
    label: "Studio Headshot",
    prompt:
      "Professional corporate studio headshot portrait, neutral soft grey background, crisp 85mm lens lighting, natural skin texture",
  },
  {
    label: "Product Photo",
    prompt:
      "Minimalist luxury ceramic coffee mug on warm sandstone pedestal, soft morning sunlight shadows, commercial studio photography",
  },
  {
    label: "Architecture",
    prompt:
      "Modern minimalist sunlit courtyard home in Udaipur with sandstone arches, warm afternoon shadows, architectural magazine photo",
  },
  {
    label: "Clean Emblem",
    prompt:
      "Flat modern geometric emblem of a mountain sunrise in warm amber and deep slate tones on a clean white background",
  },
];

const EDIT_PRESETS = [
  {
    label: "Formal Blazer & Tie",
    prompt:
      "Keep the person's face, hair, skin tone, and expression completely identical. Change only their clothing to a tailored dark navy formal blazer, crisp white dress shirt, and burgundy tie on a clean white passport studio background.",
  },
  {
    label: "Studio White BG",
    prompt:
      "Replace the background with a completely pure uniform studio white background (#FFFFFF) with soft balanced studio lighting on the face. Keep the person's face, hair, and clothes strictly unchanged.",
  },
  {
    label: "Restore & Sharpen",
    prompt:
      "Restore and enhance this photograph: remove blur, grain, scratches, and harsh shadows while preserving natural skin texture and the exact facial identity.",
  },
  {
    label: "Golden Hour Light",
    prompt:
      "Transform the lighting of this photo into warm golden hour sunset light with gentle cinematic bokeh in the background, keeping the main subject faithful.",
  },
];

export const ImageStudio: React.FC<ImageStudioProps> = ({
  currentPassportImage,
  onSendToPassport,
}) => {
  const [mode, setMode] = useState<"create" | "edit">(
    currentPassportImage ? "edit" : "create"
  );
  const [prompt, setPrompt] = useState("");
  const [sourceImage, setSourceImage] = useState<string | null>(
    currentPassportImage || null
  );
  const [resultImage, setResultImage] = useState<string | null>(null);
  const [resultText, setResultText] = useState<string | null>(null);
  const [aspectRatio, setAspectRatio] = useState<string>("3:4");
  const [imageSize, setImageSize] = useState<"1K" | "2K" | "4K">("1K");
  const isOnline = useOnlineStatus();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isRecoverableAiError, setIsRecoverableAiError] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [comparePct, setComparePct] = useState(50);
  const [history, setHistory] = useState<GeneratedItem[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [mobileToolsOpen, setMobileToolsOpen] = useState<boolean>(true);
  const [sentNotice, setSentNotice] = useState(false);
  const [previewZoom, setPreviewZoom] = useState<"fit" | number>("fit");
  const [resultNatDims, setResultNatDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [showMoreOutputActions, setShowMoreOutputActions] = useState(false);

  const promptId = useId();
  const promptHintId = useId();
  const aspectRatioId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const dragDepthRef = useRef<number>(0);
  const moreOutputActionsRef = useRef<HTMLDivElement | null>(null);
  const sentNoticeTimerRef = useRef<number | null>(null);
  const attachPreviewZoomGestures = useZoomGestures({
    min: 0.5,
    max: 3.0,
    getZoom: () => (previewZoom === "fit" ? 1 : previewZoom),
    onChange: (next) => setPreviewZoom(Math.round(next * 100) / 100),
  });

  useEffect(() => {
    if (!showMoreOutputActions) return;
    const onPointerDown = (event: MouseEvent) => {
      if (moreOutputActionsRef.current && !moreOutputActionsRef.current.contains(event.target as Node)) {
        setShowMoreOutputActions(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowMoreOutputActions(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showMoreOutputActions]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (sentNoticeTimerRef.current !== null) {
        window.clearTimeout(sentNoticeTimerRef.current);
        sentNoticeTimerRef.current = null;
      }
    };
  }, []);

  const fileReadSeqRef = useRef(0);
  const loadFile = (file: File) => {
    const allowedMimes = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
    const lowerType = (file.type || "").toLowerCase();
    if (lowerType && !allowedMimes.includes(lowerType)) {
      setError("Unsupported image format. Please upload a JPEG, PNG, or WEBP photo.");
      return;
    }
    const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("Image is too large (maximum 20 MB). Compress or resize the photo and try again.");
      return;
    }
    const seq = ++fileReadSeqRef.current;
    const reader = new FileReader();
    const handleReadFailure = () => {
      if (seq !== fileReadSeqRef.current) return;
      setError("Could not read that image file from your device. Please try again.");
    };
    reader.onerror = handleReadFailure;
    reader.onabort = handleReadFailure;
    reader.onload = (ev) => {
      if (seq !== fileReadSeqRef.current) return;
      if (typeof ev.target?.result === "string" && ev.target.result) {
        setSourceImage(ev.target.result);
        setMode("edit");
        setShowCompare(false);
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  // Support Ctrl+V clipboard image paste directly into Edit Photo mode
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      let file =
        Array.from(clipboard.files).find((f) => f.type.startsWith("image/")) || null;
      if (!file) {
        for (const item of Array.from(clipboard.items)) {
          if (item.kind === "file" && item.type.startsWith("image/")) {
            file = item.getAsFile();
            if (file) break;
          }
        }
      }
      if (!file) return;
      event.preventDefault();
      loadFile(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const handleGenerate = async () => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      setError("Please enter a text prompt describing what you want to create or edit.");
      return;
    }
    if (mode === "edit" && !sourceImage) {
      setError("Please upload an image to edit, or switch to Create Image mode.");
      return;
    }
    if (mode === "edit" && isAiImageDataUrlOversized(sourceImage)) {
      setError(AI_IMAGE_TOO_LARGE_MESSAGE);
      return;
    }

    if (!isOnline || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      setIsRecoverableAiError(true);
      setError(
        buildAiFallbackNotice(
          "offline",
          mode === "edit"
            ? "use Offline Passport Studio for instant background & lighting edits, or retry once connected"
            : "reconnect to the internet and tap Retry to generate"
        )
      );
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 50_000);

    setIsLoading(true);
    setError(null);
    setIsRecoverableAiError(false);
    setResultText(null);
    setSentNotice(false);

    try {
      const response = await fetch("/api/gemini/image-studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: trimmed,
          image: mode === "edit" ? sourceImage : undefined,
          aspectRatio,
          imageSize,
        }),
      });

      const rawText = await response.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = { error: `Server returned an unexpected response (${response.status}). Please try again.` };
      }
      if (response.ok && data.success && data.image) {
        setResultImage(data.image);
        setResultText(data.text || null);
        setShowCompare(false);
        setPreviewZoom("fit");
        setMobileToolsOpen(false);
        setHistory((prev) => [
          {
            id: `${Date.now()}`,
            image: data.image,
            prompt: trimmed,
            mode,
            aspectRatio,
            imageSize,
            createdAt: new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
          },
          ...prev.slice(0, 7),
        ]);
        setHistoryIdx(0);
      } else {
        const errMsg = data.error || "Image generation failed. Please try again.";
        const errorCode = typeof data.code === "string" ? data.code : undefined;
        const classification = classifyAiFailure({
          status: response.status,
          message: errMsg,
          code: errorCode,
        });
        setIsRecoverableAiError(classification.shouldFallback);
        setError(
          classification.reason === "billing" ||
            errorCode === "INVALID_API_KEY" ||
            errorCode === "DAILY_QUOTA_EXCEEDED"
            ? errMsg
            : classification.shouldFallback
            ? buildAiFallbackNotice(
                classification.reason,
                mode === "edit"
                  ? "retry in a moment or finish retouching offline in Passport Studio"
                  : "tap Retry in a moment"
              )
            : errMsg
        );
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        if (timedOut) {
          setIsRecoverableAiError(true);
          setError("AI request timed out after 50s. Please tap Retry or use offline Passport Studio tools.");
        }
        return;
      }
      const errMsg = err?.message || "Network error while contacting server.";
      const classification = classifyAiFailure({ message: errMsg });
      setIsRecoverableAiError(classification.shouldFallback);
      setError(
        classification.shouldFallback
          ? buildAiFallbackNotice(
              classification.reason,
              mode === "edit"
                ? "tap Retry or continue editing offline in Passport Studio"
                : "check your connection and tap Retry"
            )
          : errMsg
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (abortControllerRef.current === controller) {
        setIsLoading(false);
      }
    }
  };

  const resultExtension = resultImage ? getImageExtensionFromDataUrl(resultImage) : "png";

  const handleDownload = (imgUrl: string) => {
    const extension = getImageExtensionFromDataUrl(imgUrl);
    const link = document.createElement("a");
    link.href = imgUrl;
    link.download = `ai-studio-${Date.now()}.${extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleUseResultAsSource = () => {
    if (!resultImage) return;
    setSourceImage(resultImage);
    setMode("edit");
    setShowCompare(false);
    setPrompt("");
  };

  const handleSendToPassport = () => {
    if (!resultImage || !onSendToPassport) return;
    setShowMoreOutputActions(false);
    setSentNotice(true);
    if (sentNoticeTimerRef.current !== null) {
      window.clearTimeout(sentNoticeTimerRef.current);
    }
    sentNoticeTimerRef.current = window.setTimeout(() => {
      setSentNotice(false);
      sentNoticeTimerRef.current = null;
    }, 2600);
    onSendToPassport(resultImage);
  };

  const activePresets = mode === "edit" ? EDIT_PRESETS : CREATE_PRESETS;

  // Register AI Studio result history Undo/Redo with the universal top navbar bus
  useRegisterStudioHistory({
    canUndo: history.length > 1 && historyIdx >= 0 && historyIdx < history.length - 1,
    canRedo: historyIdx > 0,
    undo: () => {
      if (historyIdx >= 0 && historyIdx < history.length - 1) {
        const nextIdx = historyIdx + 1;
        setHistoryIdx(nextIdx);
        setResultImage(history[nextIdx].image);
        setShowCompare(false);
        setPreviewZoom("fit");
      }
    },
    redo: () => {
      if (historyIdx > 0) {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setResultImage(history[nextIdx].image);
        setShowCompare(false);
        setPreviewZoom("fit");
      }
    },
    label: "AI Generation",
  });

  return (
    <div className="flex flex-col md:flex-row gap-1.5 md:gap-3 w-full flex-1 min-h-0 overflow-hidden">
      {/* LEFT COMPACT CONTROL SIDEBAR (Natural height on mobile when empty so Generate CTA sits right below controls; collapsible bottom drawer once image is generated) */}
      <div
        className={`${
          !resultImage || mobileToolsOpen ? "flex" : "hidden md:flex"
        } order-2 md:order-1 ${
          resultImage ? "max-h-[46dvh] md:max-h-none" : "max-h-full md:flex-none"
        } md:w-[280px] lg:w-[316px] xl:w-[348px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
      >
        {resultImage && (
          <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
            <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
              AI Prompt &amp; Settings
            </span>
            <button
              type="button"
              onClick={() => setMobileToolsOpen(false)}
              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-200/80 dark:bg-zinc-800 text-[11px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Hide</span>
            </button>
          </div>
        )}
        <div className="p-3 sm:p-3.5 space-y-3 md:flex-1 overflow-y-auto">
          {/* Header & Mode Switch */}
          <div className="space-y-2.5">
            <div className="hidden md:flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="rounded-lg bg-amber-700 p-1.5 text-white shadow-xs">
                  <Wand2 className="h-3.5 w-3.5" />
                </div>
                <div>
                  <h2 className="text-xs font-bold leading-tight text-slate-900 dark:text-white">
                    Create &amp; Edit Images
                  </h2>
                  <p className="text-[11px] font-medium text-slate-600 dark:text-zinc-300">
                    Text-to-Image &amp; AI Retouching · 1K–4K
                  </p>
                </div>
              </div>
            </div>

            <div
              role="group"
              aria-label="AI Studio mode"
              className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-zinc-950 rounded-xl border border-slate-200 dark:border-zinc-800"
            >
              <button
                type="button"
                aria-pressed={mode === "create"}
                onClick={() => {
                  setMode("create");
                  setError(null);
                  setShowCompare(false);
                }}
                className={`min-h-[44px] md:min-h-[36px] py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  mode === "create"
                    ? "bg-white dark:bg-zinc-800 text-amber-700 dark:text-amber-300 shadow-xs"
                    : "text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-100"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Create Image</span>
              </button>
              <button
                type="button"
                aria-pressed={mode === "edit"}
                onClick={() => {
                  setMode("edit");
                  setError(null);
                }}
                className={`min-h-[44px] md:min-h-[36px] py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  mode === "edit"
                    ? "bg-white dark:bg-zinc-800 text-amber-700 dark:text-amber-300 shadow-xs"
                    : "text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-100"
                }`}
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>Edit Photo</span>
              </button>
            </div>
          </div>

          {/* Source Image Picker (Edit Mode) */}
          {mode === "edit" && (
            <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                  Source Image
                </span>
                {currentPassportImage && (
                  <button
                    type="button"
                    onClick={() => {
                      setSourceImage(currentPassportImage);
                      setError(null);
                    }}
                    className="min-h-[32px] text-[11px] font-semibold text-amber-700 hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-200 cursor-pointer flex items-center gap-1 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded"
                  >
                    <Layers className="w-3 h-3" /> Import Passport Photo
                  </button>
                )}
              </div>

              {sourceImage ? (
                <div className="relative flex items-center gap-2.5 p-2 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
                  <img
                    src={sourceImage}
                    alt="Source preview"
                    className="w-12 h-12 rounded-lg object-cover border border-slate-200 dark:border-zinc-700 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] font-semibold text-slate-800 dark:text-zinc-200 truncate">
                      Source Photo Ready
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-zinc-300 truncate">
                      Describe edits in prompt below
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Change source image"
                      className="min-h-[40px] px-2.5 py-1 rounded-md bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-[11px] font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    >
                      Change
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSourceImage(null);
                        setShowCompare(false);
                      }}
                      title="Remove source image"
                      aria-label="Remove source image"
                      className="flex h-9 w-9 items-center justify-center rounded-md bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 hover:bg-red-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onDragEnter={(e) => {
                    e.preventDefault();
                    dragDepthRef.current += 1;
                    setIsDragOver(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
                    if (dragDepthRef.current === 0) setIsDragOver(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    dragDepthRef.current = 0;
                    setIsDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file && file.type.startsWith("image/")) {
                      loadFile(file);
                    }
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`w-full cursor-pointer rounded-xl border-2 border-dashed p-3.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-950 ${
                    isDragOver
                      ? "border-amber-500 bg-amber-50/40 dark:bg-amber-950/20"
                      : "border-slate-200 bg-slate-50/60 hover:border-amber-500 dark:border-zinc-800 dark:bg-zinc-950"
                  }`}
                >
                  <Upload className="mx-auto mb-1 h-5 w-5 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                  <span className="block text-xs sm:text-[11px] font-semibold text-slate-700 dark:text-zinc-200">
                    <span className="sm:hidden">Tap to select a photo to edit</span>
                    <span className="hidden sm:inline">Click, drop, or paste (Ctrl+V) an image</span>
                  </span>
                  <span className="mt-0.5 block text-[11px] text-slate-600 dark:text-zinc-300">
                    PNG, JPG or WEBP supported
                  </span>
                </button>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) loadFile(f);
                  e.target.value = "";
                }}
                className="hidden"
              />
            </div>
          )}

          {/* Text Prompt Input */}
          <div className="space-y-1.5 border-t border-slate-100 pt-2 dark:border-zinc-800">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={promptId}
                className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300"
              >
                {mode === "edit" ? "Edit Instruction" : "Image Prompt"}
              </label>
              <div className="flex items-center gap-2">
                {prompt.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPrompt("")}
                    className="min-h-[32px] cursor-pointer text-[11px] font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-zinc-100"
                  >
                    Clear
                  </button>
                )}
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    prompt.length > 1350
                      ? "font-bold text-amber-700 dark:text-amber-300"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {prompt.length}/1500
                </span>
              </div>
            </div>
            <span id={promptHintId} className="sr-only">
              Enter a prompt up to 1500 characters. Press Ctrl+Enter to generate.
            </span>
            <textarea
              id={promptId}
              rows={3}
              maxLength={1500}
              aria-describedby={promptHintId}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  handleGenerate();
                }
              }}
              placeholder={
                mode === "edit"
                  ? "e.g. Change shirt to dark navy formal suit with tie, clean white studio backdrop, keep face identical..."
                  : "e.g. Studio portrait of a smiling software engineer, soft natural lighting, 85mm lens..."
              }
              className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>

          {/* Quick Prompt Presets */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
              Quick Prompts
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {activePresets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setPrompt(preset.prompt)}
                  className="min-h-[44px] sm:min-h-[36px] px-2.5 sm:px-2 py-2 sm:py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-400 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors text-left truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Aspect Ratio & Resolution Config */}
          <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
            <div className="space-y-1">
              <label
                htmlFor={aspectRatioId}
                className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block"
              >
                Aspect Ratio
              </label>
              <select
                id={aspectRatioId}
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] px-2.5 sm:px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-semibold text-slate-800 dark:text-zinc-200 outline-none focus:border-amber-500 focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer"
              >
                {ASPECT_RATIOS.map((ar) => (
                  <option key={ar.id} value={ar.id}>
                    {ar.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
                Resolution
              </span>
              <div role="group" aria-label="Output resolution" className="grid grid-cols-3 gap-1">
                {IMAGE_SIZES.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    aria-pressed={imageSize === sz}
                    onClick={() => setImageSize(sz)}
                    className={`min-h-[44px] sm:min-h-[38px] py-1.5 rounded-lg text-xs font-mono tabular-nums font-bold border cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                      imageSize === sz
                        ? "bg-amber-700 border-amber-700 text-white"
                        : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 hover:border-amber-500"
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className={`studio-enter relative p-2.5 pr-7 rounded-xl border text-[11px] font-medium leading-relaxed space-y-2 ${
                isRecoverableAiError
                  ? "bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800/60 text-amber-900 dark:text-amber-200"
                  : "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/40 text-red-700 dark:text-red-400"
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setIsRecoverableAiError(false);
                }}
                aria-label="Dismiss error"
                className={`absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  isRecoverableAiError
                    ? "hover:bg-amber-100 dark:hover:bg-amber-900/40 text-amber-700 dark:text-amber-300"
                    : "hover:bg-red-100 dark:hover:bg-red-900/40 text-red-500 dark:text-red-400"
                }`}
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <p>{error}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                {prompt.trim().length > 0 && (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={handleGenerate}
                    className={`inline-flex min-h-[36px] items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-white cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                      isRecoverableAiError
                        ? "bg-amber-700 hover:bg-amber-800"
                        : "bg-red-600 hover:bg-red-700"
                    }`}
                  >
                    <RefreshCcw className="w-3 h-3" />
                    Retry
                  </button>
                )}
                {isRecoverableAiError && mode === "edit" && sourceImage && onSendToPassport && (
                  <button
                    type="button"
                    onClick={() => onSendToPassport(sourceImage)}
                    className="inline-flex min-h-[36px] items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white hover:opacity-90 text-[11px] font-bold cursor-pointer transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:bg-zinc-100 dark:text-zinc-900"
                  >
                    <Wand2 className="w-3 h-3" />
                    Open in Offline Passport Studio
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Pinned Bottom Generate CTA */}
        <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900 shrink-0">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={isLoading || !prompt.trim()}
            className="w-full min-h-[44px] sm:min-h-[40px] py-2.5 px-4 bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            {isLoading ? (
              <>
                <RefreshCcw className="w-4 h-4 animate-spin" />
                <span>
                  {mode === "edit" ? "Applying AI Edit..." : "Generating Image..."}
                </span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>
                  {mode === "edit" ? "Apply Edit with Prompt" : "Generate Image"}
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* RIGHT DOMINANT OUTPUT STAGE (Pinned on top on mobile once generated) */}
      <div
        className={`${
          resultImage || isLoading ? "flex" : "hidden md:flex"
        } order-1 md:order-2 flex-1 min-w-0 min-h-0 h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex-col`}
      >
        {/* Stage Header Bar */}
        <div className="px-3 sm:px-4 py-1.5 sm:py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0 min-h-[40px] sm:min-h-[44px]">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-bold text-slate-900 dark:text-zinc-100">
              Output Preview
            </span>
            <button
              type="button"
              onClick={() => setMobileToolsOpen((v) => !v)}
              aria-expanded={mobileToolsOpen}
              className={`md:hidden min-h-[36px] px-2 py-0.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                mobileToolsOpen
                  ? "bg-amber-700 border-amber-700 text-white"
                  : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200"
              }`}
            >
              {mobileToolsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
              <span>{mobileToolsOpen ? "Hide" : "Prompt"}</span>
            </button>
            <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">
              ·
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
              {aspectRatio} · {imageSize}
            </span>
          </div>

          {sentNotice && (
            <span
              role="status"
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Sent to Passport Maker
            </span>
          )}

          {resultImage && (
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Output Clarity Zoom Controls */}
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono tabular-nums">
                <button
                  type="button"
                  onClick={() =>
                    setPreviewZoom((z) => {
                      const cur = z === "fit" ? 1.0 : z;
                      return Math.max(0.5, Math.round((cur - 0.25) * 100) / 100);
                    })
                  }
                  aria-label="Zoom out AI preview"
                  title="Zoom Out"
                  className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom("fit")}
                  title="Fit Output in View"
                  aria-pressed={previewZoom === "fit"}
                  className={`min-h-[44px] sm:min-h-[32px] px-1.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    previewZoom === "fit"
                      ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs"
                      : "text-slate-600 dark:text-zinc-300"
                  }`}
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>{previewZoom === "fit" ? "Fit" : `${Math.round(previewZoom * 100)}%`}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPreviewZoom((z) => {
                      const cur = z === "fit" ? 1.0 : z;
                      return Math.min(3.0, Math.round((cur + 0.25) * 100) / 100);
                    })
                  }
                  aria-label="Zoom in AI preview"
                  title="Zoom In"
                  className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom(2.0)}
                  title="Zoom to 200%"
                  aria-pressed={previewZoom === 2.0}
                  className={`hidden sm:inline-flex min-h-[32px] items-center px-1.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    previewZoom === 2.0
                      ? "bg-amber-700 text-white"
                      : "text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800"
                  }`}
                >
                  200%
                </button>
              </div>

              {mode === "edit" && sourceImage && (
                <button
                  type="button"
                  onClick={() => {
                    if (!showCompare) setComparePct(50);
                    setShowCompare(!showCompare);
                  }}
                  aria-pressed={showCompare}
                  className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    showCompare
                      ? "bg-amber-700 border-amber-700 text-white"
                      : "bg-slate-50 dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100"
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>Compare</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleDownload(resultImage)}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download {resultExtension.toUpperCase()}</span>
              </button>

              <div ref={moreOutputActionsRef} className="relative">
                <button
                  type="button"
                  onClick={() => setShowMoreOutputActions((v) => !v)}
                  aria-expanded={showMoreOutputActions}
                  aria-haspopup="menu"
                  className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    showMoreOutputActions
                      ? "border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                      : "border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200"
                  }`}
                >
                  <span>Actions</span>
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${
                      showMoreOutputActions ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {showMoreOutputActions && (
                  <div
                    role="menu"
                    aria-label="More output image actions"
                    className="studio-enter absolute right-0 top-full z-50 mt-1.5 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreOutputActions(false);
                        handleUseResultAsSource();
                      }}
                      className="flex min-h-[44px] sm:min-h-[36px] w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    >
                      <Wand2 className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                      <span>Edit Further</span>
                    </button>

                    {onSendToPassport && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowMoreOutputActions(false);
                          handleSendToPassport();
                        }}
                        className="flex min-h-[44px] sm:min-h-[36px] w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                      >
                        {sentNotice ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            <span>Sent to Passport Maker</span>
                          </>
                        ) : (
                          <>
                            <Printer className="h-3.5 w-3.5" />
                            <span>Use in Passport Maker</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreOutputActions(false);
                        void shareOrDownloadDataUrl(
                          resultImage,
                          `ai_studio_${Date.now()}.${resultExtension}`,
                          "AI Studio Image"
                        );
                      }}
                      className="flex min-h-[44px] sm:min-h-[36px] w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    >
                      <Share2 className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                      <span>Share to WhatsApp / Apps</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Center Drafting-Mat Viewport */}
        <div
          ref={attachPreviewZoomGestures}
          className="flex-1 min-h-0 md:min-h-[340px] p-5 bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] relative overflow-auto"
        >
          <div
            className={
              previewZoom === "fit"
                ? "w-full h-full flex flex-col items-center justify-center"
                : "w-max min-w-full min-h-full flex flex-col items-center justify-center"
            }
          >
          {isLoading ? (
            <div className="flex flex-col items-center justify-center text-center py-12">
              <div className="w-11 h-11 border-4 border-amber-500/20 border-t-amber-600 rounded-full animate-spin mb-3" />
              <p className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                {mode === "edit"
                  ? "Editing image with your prompt..."
                  : "Creating your high-resolution image..."}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400 mt-1">
                {imageSize} · {aspectRatio}
              </p>
            </div>
          ) : resultImage ? (
            <div className="relative flex items-center justify-center">
              {showCompare && sourceImage ? (
                <div className="relative rounded-xl overflow-hidden shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] select-none">
                  <img
                    src={resultImage}
                    alt="Edited result"
                    onLoad={(e) =>
                      setResultNatDims({
                        w: e.currentTarget.naturalWidth,
                        h: e.currentTarget.naturalHeight,
                      })
                    }
                    style={
                      previewZoom === "fit"
                        ? undefined
                        : {
                            width: `${Math.round(
                              Math.min(1200, Math.max(380, resultNatDims.w || 560)) * previewZoom
                            )}px`,
                            height: "auto",
                          }
                    }
                    className={
                      previewZoom === "fit"
                        ? "max-h-full md:max-h-[calc(100dvh-195px)] max-w-full block object-contain"
                        : "block max-w-none"
                    }
                  />
                  <img
                    src={sourceImage}
                    alt="Original source"
                    className="absolute inset-0 w-full h-full object-contain bg-zinc-950/90 pointer-events-none"
                    style={{ clipPath: `inset(0 ${100 - comparePct}% 0 0)` }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.6)] pointer-events-none"
                    style={{ left: `${comparePct}%` }}
                  >
                    <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-7 h-7 rounded-full bg-white text-zinc-900 shadow-md flex items-center justify-center">
                      <Columns2 className="w-3.5 h-3.5" />
                    </div>
                  </div>
                  <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 text-white text-[11px] font-semibold pointer-events-none">
                    Before
                  </span>
                  <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-amber-700/95 text-white text-[11px] font-semibold pointer-events-none">
                    After
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={comparePct}
                    onChange={(e) => setComparePct(parseInt(e.target.value, 10))}
                    aria-label="Compare before and after"
                    className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-20"
                  />
                </div>
              ) : (
                <img
                  src={resultImage}
                  alt="Generated studio output"
                  onLoad={(e) =>
                    setResultNatDims({
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  style={
                    previewZoom === "fit"
                      ? undefined
                      : {
                          width: `${Math.round(
                            Math.min(1200, Math.max(380, resultNatDims.w || 560)) * previewZoom
                          )}px`,
                          height: "auto",
                        }
                  }
                  className={
                    previewZoom === "fit"
                      ? "max-h-full md:max-h-[calc(100dvh-195px)] max-w-full rounded-xl shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] object-contain"
                      : "rounded-xl shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] max-w-none block"
                  }
                />
              )}
            </div>
          ) : (
            <div className="text-center max-w-sm space-y-2 py-10">
              <div className="w-11 h-11 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center mx-auto text-amber-700 dark:text-amber-300 shadow-xs">
                <Sparkles className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                Create or Edit Any Image with Text Prompts
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                Type a prompt on the left to generate a new image, or switch to{" "}
                <strong className="text-slate-700 dark:text-zinc-200">Edit Photo</strong> to
                transform outfits, backgrounds, or studio lighting.
              </p>
            </div>
          )}
          </div>
        </div>

        {/* Optional Result Caption + Compact History Strip */}
        {(resultText || history.length > 0) && (
          <div className="px-4 py-2 bg-slate-50/80 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 shrink-0 space-y-2">
            {resultText && (
              <p className="text-[11px] text-slate-600 dark:text-zinc-400 truncate" title={resultText}>
                {resultText}
              </p>
            )}

            {history.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 shrink-0 whitespace-nowrap">
                  History ({history.length})
                </span>
                <div className="flex gap-1.5">
                  {history.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setHistoryIdx(idx);
                        setResultImage(item.image);
                        setShowCompare(false);
                        setPreviewZoom("fit");
                      }}
                      title={item.prompt}
                      className={`relative shrink-0 w-10 h-10 rounded-lg overflow-hidden border-2 cursor-pointer transition-all ${
                        resultImage === item.image
                          ? "border-amber-500 ring-1 ring-amber-500/30"
                          : "border-slate-200 dark:border-zinc-800 hover:border-amber-400"
                      }`}
                    >
                      <img
                        src={item.image}
                        alt={item.prompt}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

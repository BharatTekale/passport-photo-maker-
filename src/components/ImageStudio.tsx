/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from "react";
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
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [comparePct, setComparePct] = useState(50);
  const [history, setHistory] = useState<GeneratedItem[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [mobileToolsOpen, setMobileToolsOpen] = useState<boolean>(true);
  const [sentNotice, setSentNotice] = useState(false);
  const [previewZoom, setPreviewZoom] = useState<"fit" | number>("fit");
  const [resultNatDims, setResultNatDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const loadFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (ev.target?.result) {
        setSourceImage(ev.target.result as string);
        setMode("edit");
        setShowCompare(false);
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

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

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsLoading(true);
    setError(null);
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
        setError(data.error || "Image generation failed. Please try again.");
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      setError(err?.message || "Network error while contacting server.");
    } finally {
      if (abortControllerRef.current === controller) {
        setIsLoading(false);
      }
    }
  };

  const handleDownload = (imgUrl: string) => {
    const link = document.createElement("a");
    link.href = imgUrl;
    link.download = `ai-studio-${Date.now()}.png`;
    link.click();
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
    onSendToPassport(resultImage);
    setSentNotice(true);
    setTimeout(() => setSentNotice(false), 2000);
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
      }
    },
    redo: () => {
      if (historyIdx > 0) {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setResultImage(history[nextIdx].image);
        setShowCompare(false);
      }
    },
    label: "AI Generation",
  });

  return (
    <div className="flex flex-col md:flex-row gap-1.5 md:gap-3 w-full flex-1 min-h-0 overflow-hidden">
      {/* LEFT COMPACT CONTROL SIDEBAR (Collapsible bottom drawer on mobile once image is generated) */}
      <div
        className={`${
          !resultImage || mobileToolsOpen ? "flex" : "hidden md:flex"
        } order-2 md:order-1 ${
          resultImage ? "max-h-[44dvh] md:max-h-none" : "flex-1 md:flex-none"
        } md:w-[265px] lg:w-[310px] xl:w-[350px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
      >
        {resultImage && (
          <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
            <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
              AI Prompt &amp; Settings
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
          {/* Header & Mode Switch */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-purple-100 dark:bg-purple-950/50 text-purple-700 dark:text-purple-400">
                  <Wand2 className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h2 className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
                    Create &amp; Edit Images
                  </h2>
                  <p className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
                    Text-to-Image &amp; AI Retouching · 1K–4K
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 dark:bg-zinc-950 rounded-xl border border-slate-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => {
                  setMode("create");
                  setError(null);
                  setShowCompare(false);
                }}
                className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  mode === "create"
                    ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                    : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Create Image</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("edit");
                  setError(null);
                }}
                className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  mode === "edit"
                    ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                    : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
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
                <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                  Source Image / फोटो चुनें
                </label>
                {currentPassportImage && (
                  <button
                    type="button"
                    onClick={() => {
                      setSourceImage(currentPassportImage);
                      setError(null);
                    }}
                    className="text-[10px] font-semibold text-amber-600 hover:text-amber-500 cursor-pointer flex items-center gap-1 whitespace-nowrap"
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
                    <p className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                      Describe edits in prompt below
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2 py-1 rounded-md bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-[10px] font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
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
                      className="p-1.5 rounded-md bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 hover:bg-red-100 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file && file.type.startsWith("image/")) {
                      loadFile(file);
                    }
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-3 text-center cursor-pointer transition-colors ${
                    isDragOver
                      ? "border-amber-500 bg-amber-50/40 dark:bg-amber-950/20"
                      : "border-slate-200 dark:border-zinc-800 hover:border-amber-500 bg-slate-50/60 dark:bg-zinc-950"
                  }`}
                >
                  <Upload className="w-5 h-5 text-amber-600 mx-auto mb-1" />
                  <p className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200">
                    Click or drop an image to edit
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-zinc-400">
                    PNG, JPG or WEBP supported
                  </p>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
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
          <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                {mode === "edit"
                  ? "Edit Instruction / क्या बदलाव करना है"
                  : "Image Prompt / कैसी इमेज बनानी है"}
              </label>
              <span className="text-[10px] font-mono text-slate-500 dark:text-zinc-400">
                Ctrl+Enter
              </span>
            </div>
            <textarea
              rows={3}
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
              className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 resize-none leading-relaxed"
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
                  className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-400 text-[10px] font-semibold text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors text-left truncate"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Aspect Ratio & Resolution Config */}
          <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
                Aspect Ratio
              </label>
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-semibold text-slate-800 dark:text-zinc-200 outline-none focus:border-amber-500 cursor-pointer"
              >
                {ASPECT_RATIOS.map((ar) => (
                  <option key={ar.id} value={ar.id}>
                    {ar.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
                Resolution
              </label>
              <div className="grid grid-cols-3 gap-1">
                {IMAGE_SIZES.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setImageSize(sz)}
                    className={`py-1.5 rounded-lg text-xs font-mono tabular-nums font-bold border cursor-pointer transition-colors ${
                      imageSize === sz
                        ? "bg-amber-600 border-amber-600 text-white"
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
            <div className="relative p-2.5 pr-7 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/40 text-[11px] text-red-700 dark:text-red-400 font-medium leading-relaxed">
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
                className="absolute top-2 right-2 p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/40 text-red-500 dark:text-red-400 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
              {error}
            </div>
          )}
        </div>

        {/* Pinned Bottom Generate CTA */}
        <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900 shrink-0">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={isLoading || !prompt.trim()}
            className="w-full py-2.5 px-4 bg-amber-700 hover:bg-amber-600 disabled:opacity-50 text-white font-semibold rounded-xl text-xs shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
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
              className={`md:hidden px-2 py-0.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                mobileToolsOpen
                  ? "bg-amber-600 border-amber-600 text-white"
                  : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200"
              }`}
            >
              {mobileToolsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
              <span>{mobileToolsOpen ? "Hide" : "Prompt"}</span>
            </button>
            <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">
              ·
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-zinc-400">
              {aspectRatio} · {imageSize}
            </span>
          </div>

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
                  className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom("fit")}
                  title="Fit Output in View"
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer flex items-center gap-1 ${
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
                  className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom(2.0)}
                  title="Zoom to 200%"
                  className={`hidden sm:inline-flex px-1.5 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                    previewZoom === 2.0
                      ? "bg-amber-600 text-white"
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
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                    showCompare
                      ? "bg-amber-600 border-amber-600 text-white"
                      : "bg-slate-50 dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100"
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>Compare</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleUseResultAsSource}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Edit Further</span>
              </button>

              {onSendToPassport && (
                <button
                  type="button"
                  onClick={handleSendToPassport}
                  className="px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 text-[11px] font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1 cursor-pointer transition-colors"
                >
                  {sentNotice ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Sent</span>
                    </>
                  ) : (
                    <>
                      <Printer className="w-3.5 h-3.5" />
                      <span>Use in Passport Maker</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  shareOrDownloadDataUrl(
                    resultImage,
                    `ai_studio_${Date.now()}.png`,
                    "AI Studio Image"
                  )
                }
                data-tip="Share to WhatsApp / Apps"
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>

              <button
                type="button"
                onClick={() => handleDownload(resultImage)}
                className="px-3 py-1 rounded-lg bg-amber-700 hover:bg-amber-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PNG</span>
              </button>
            </div>
          )}
        </div>

        {/* Center Drafting-Mat Viewport */}
        <div
          className="flex-1 min-h-0 md:min-h-[340px] p-5 bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] relative overflow-auto"
          onWheel={(e) => {
            if (resultImage && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.2 : -0.2;
              setPreviewZoom((z) => {
                const cur = z === "fit" ? 1.0 : z;
                return Math.max(0.5, Math.min(3.0, Math.round((cur + delta) * 100) / 100));
              });
            }
          }}
        >
          <div className="w-max min-w-full min-h-full flex flex-col items-center justify-center">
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
                  <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 text-white text-[10px] font-semibold pointer-events-none">
                    Before
                  </span>
                  <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-amber-600/90 text-white text-[10px] font-semibold pointer-events-none">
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
              <div className="w-11 h-11 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center mx-auto text-amber-600 shadow-xs">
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

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, ChevronDown, Upload } from "lucide-react";
import { PASSPORT_SIZES, PassportSize } from "../../types";

interface PassportUploadStageProps {
  selectedSize: PassportSize;
  isDragOverUpload: boolean;
  onSelectSize: (size: PassportSize) => void;
  onSetDragOver: (over: boolean) => void;
  onLoadImageFile: (file: File) => void;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenCamera: () => void;
}

export function PassportUploadStage({
  selectedSize,
  isDragOverUpload,
  onSelectSize,
  onSetDragOver,
  onLoadImageFile,
  onFileChange,
  onOpenCamera,
}: PassportUploadStageProps) {
  const [showAllSizes, setShowAllSizes] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const dragDepthRef = useRef(0);

  const pxWidth = Math.round((selectedSize.widthMm / 25.4) * 300);
  const pxHeight = Math.round((selectedSize.heightMm / 25.4) * 300);
  const visibleSizes = showAllSizes ? PASSPORT_SIZES : PASSPORT_SIZES.slice(0, 5);

  // Support Ctrl+V clipboard image paste directly on the Passport Upload stage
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

      let imageFile =
        Array.from(clipboard.files).find(
          (f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp)$/i.test(f.name)
        ) || null;

      if (!imageFile) {
        for (const item of Array.from(clipboard.items)) {
          if (item.kind === "file" && item.type.startsWith("image/")) {
            const candidate = item.getAsFile();
            if (candidate) {
              imageFile = candidate;
              break;
            }
          }
        }
      }

      if (!imageFile) return;
      event.preventDefault();
      setUploadError(null);
      onLoadImageFile(imageFile);
    };

    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [onLoadImageFile]);

  return (
    <div className="studio-enter flex w-full max-w-full min-w-0 flex-1 flex-col justify-center py-1 sm:py-2">
      <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col items-center">
        <div className="mb-3.5 space-y-1.5 px-2 text-center sm:mb-6 sm:space-y-2.5">
          <p className="text-[11.5px] font-semibold text-amber-700 dark:text-amber-400 sm:text-xs">
            100% Private &amp; Offline · 300 DPI Print &amp; Govt KB Ready
          </p>
          <h2 className="mx-auto max-w-2xl text-xl font-extrabold leading-[1.15] tracking-tight text-slate-900 dark:text-white sm:text-4xl">
            Create Studio-Quality Passport Photos Instantly
          </h2>
          <p className="mx-auto max-w-xl text-xs leading-relaxed text-slate-500 dark:text-zinc-400 sm:text-sm">
            Auto HD deblur, clean studio backdrop replacement, exact-mm A6/A4 print sheets, and Govt form KB compression.
          </p>
        </div>

        {/* Target Size Selector before Upload — 1-row horizontal scroll on mobile so CTAs stay above the fold */}
        <div className="mb-3 w-full max-w-full min-w-0 space-y-1.5 sm:mb-3.5 sm:space-y-2">
          <div className="flex w-full max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto px-0.5 pb-1 no-scrollbar sm:flex-wrap sm:justify-center sm:overflow-visible sm:pb-0">
            {visibleSizes.map((sz) => {
              const isActive = selectedSize.id === sz.id;
              return (
                <button
                  key={sz.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onSelectSize(sz)}
                  className={`min-h-[38px] shrink-0 cursor-pointer whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 sm:min-h-0 ${
                    isActive
                      ? "border-amber-600 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                      : "border-slate-200 bg-white text-slate-600 hover:border-amber-400 hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:text-zinc-200"
                  }`}
                >
                  <span>{sz.name}</span>
                  <span className="ml-1.5 font-mono text-[11px] tabular-nums opacity-80">
                    {sz.widthMm}×{sz.heightMm}mm
                  </span>
                </button>
              );
            })}

            {PASSPORT_SIZES.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllSizes((v) => !v)}
                className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-200 sm:min-h-0 sm:px-2.5"
              >
                <span>{showAllSizes ? "Less" : `+${PASSPORT_SIZES.length - 5} more`}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showAllSizes ? "rotate-180" : ""}`}
                />
              </button>
            )}
          </div>

          <p className="text-center font-mono text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
            {selectedSize.name} · {selectedSize.widthMm}×{selectedSize.heightMm} mm ·{" "}
            {pxWidth}×{pxHeight} px @ 300 DPI
          </p>
        </div>

        {/* Studio Upload Dropzone */}
        <div
          onDragEnter={(e) => {
            e.preventDefault();
            dragDepthRef.current += 1;
            onSetDragOver(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            onSetDragOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) onSetDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            dragDepthRef.current = 0;
            onSetDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (!file) return;
            if (file.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp)$/i.test(file.name)) {
              setUploadError(null);
              onLoadImageFile(file);
            } else {
              setUploadError("Please drop an image file (JPG, PNG, or WEBP).");
            }
          }}
          className={`group flex min-h-[210px] w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed bg-white p-5 text-center transition-all dark:bg-zinc-900 sm:min-h-[270px] sm:p-9 ${
            isDragOverUpload
              ? "border-amber-500 bg-amber-50/50 ring-4 ring-amber-500/15 dark:bg-amber-950/20"
              : "border-slate-300 hover:border-amber-500 dark:border-zinc-800 dark:hover:border-amber-500"
          }`}
        >
          <div className="mb-2.5 rounded-xl border border-amber-200/80 bg-amber-50 p-3 transition-transform duration-200 group-hover:scale-105 dark:border-zinc-700 dark:bg-zinc-800/90 sm:mb-3 sm:p-3.5">
            <Upload className="h-6 w-6 text-amber-600 sm:h-8 sm:w-8" />
          </div>

          <h3 className="px-2 text-[15px] font-bold text-slate-900 dark:text-zinc-100 sm:text-lg">
            {isDragOverUpload ? (
              "Release to open in Crop & Ready"
            ) : (
              <>
                <span className="sm:hidden">Upload or Take Photo</span>
                <span className="hidden sm:inline">Drop photo, browse, or press Ctrl+V</span>
              </>
            )}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
            Supports JPEG, PNG, and WEBP. Blurry or tilted photos are automatically straightened and sharpened in one click.
          </p>

          <div className="mt-4 flex w-full max-w-md flex-col justify-center gap-2.5 sm:mt-5 sm:flex-row">
            <label className="flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-amber-700 focus-within:ring-2 focus-within:ring-amber-500 focus-within:ring-offset-2 dark:focus-within:ring-offset-zinc-900 sm:py-3">
              <Upload className="h-4 w-4 shrink-0" />
              <span>Upload from Device</span>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  setUploadError(null);
                  onFileChange(e);
                }}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={onOpenCamera}
              className="flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-semibold text-slate-800 transition-colors hover:border-amber-500 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800 sm:py-3"
            >
              <Camera className="h-4 w-4 shrink-0 text-amber-600" />
              <span>Take Live Photo</span>
            </button>
          </div>

          {uploadError && (
            <div className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}
        </div>

        {/* Quiet single-line capability strip on desktop (keeps mobile upload stage cleanly above the fold) */}
        <div className="mt-4 hidden w-full flex-wrap items-center justify-center gap-x-6 gap-y-1.5 text-[11.5px] font-medium text-slate-500 dark:text-zinc-400 sm:flex">
          <span>
            <strong className="font-mono text-amber-700 dark:text-amber-400">01</strong> Straighten &amp; HD Deblur
          </span>
          <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">·</span>
          <span>
            <strong className="font-mono text-amber-700 dark:text-amber-400">02</strong> 14 Official Studio Backdrops
          </span>
          <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">·</span>
          <span>
            <strong className="font-mono text-amber-700 dark:text-amber-400">03</strong> 300 DPI Sheet &amp; Govt KB Export
          </span>
        </div>
      </div>
    </div>
  );
}

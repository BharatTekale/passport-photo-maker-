import React from "react";
import { Camera, Upload } from "lucide-react";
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
  return (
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
                onClick={() => onSelectSize(sz)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  isActive
                    ? "border-amber-600 bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300"
                    : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-400 hover:border-slate-300 dark:hover:border-zinc-700"
                }`}
              >
                <span>{sz.name}</span>
                <span className="ml-1.5 font-mono tabular-nums text-[10px]">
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
            onSetDragOver(true);
          }}
          onDragLeave={() => onSetDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            onSetDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file && file.type.startsWith("image/")) {
              onLoadImageFile(file);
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
                onChange={onFileChange}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={onOpenCamera}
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
  );
}

import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  Check,
  Crop,
  Loader2,
  Lock,
  Maximize2,
  Minus,
  Plus,
  ScanFace,
  Sparkles,
  Undo2,
  Unlock,
  Wand2,
} from "lucide-react";
import type { PassportSize } from "../../types";
import { detectPortraitFramingBox } from "../../utils/neuralSegmentation";
import type { OfflineEnhanceMode } from "../../utils/imageEnhance";
import type { FullImageCropStageHandle } from "../FullImageCropStage";

interface CropControlsPanelProps {
  aiError: string | null;
  autoEnhance: boolean;
  cropRotate: number;
  cropScale: number;
  cropViewMode: "mouse-crop" | "passport-frame";
  cropX: number;
  cropY: number;
  customSize: { widthMm: number; heightMm: number };
  enhanceMode: OfflineEnhanceMode;
  enhanceStrength: number;
  faceCenterNotice: string | null;
  fullCropLockAspect: boolean;
  fullCropRotation90: 0 | 90 | 180 | 270;
  fullCropStageRef: RefObject<FullImageCropStageHandle | null>;
  imageBase64: string | null;
  isAiLoading: boolean;
  isAutoCenteringFace: boolean;
  originalImgRef: RefObject<HTMLImageElement | null>;
  originalUploadedImage: string | null;
  selectedSize: PassportSize;
  showArGuides: boolean;
  setAutoEnhance: Dispatch<SetStateAction<boolean>>;
  setCropRotate: Dispatch<SetStateAction<number>>;
  setCropScale: Dispatch<SetStateAction<number>>;
  setCropViewMode: Dispatch<SetStateAction<"mouse-crop" | "passport-frame">>;
  setCropX: Dispatch<SetStateAction<number>>;
  setCropY: Dispatch<SetStateAction<number>>;
  setEnhanceMode: Dispatch<SetStateAction<OfflineEnhanceMode>>;
  setEnhanceStrength: Dispatch<SetStateAction<number>>;
  setFaceCenterNotice: Dispatch<SetStateAction<string | null>>;
  setFullCropLockAspect: Dispatch<SetStateAction<boolean>>;
  setFullCropRotation90: Dispatch<SetStateAction<0 | 90 | 180 | 270>>;
  setIsAutoCenteringFace: Dispatch<SetStateAction<boolean>>;
  setShowArGuides: Dispatch<SetStateAction<boolean>>;
  revertToOriginalImage: () => void;
  handleAiStudioEnhance: () => void;
}

export function CropControlsPanel({
  aiError,
  autoEnhance,
  cropRotate,
  cropScale,
  cropViewMode,
  cropX,
  cropY,
  customSize,
  enhanceMode,
  enhanceStrength,
  faceCenterNotice,
  fullCropLockAspect,
  fullCropRotation90,
  fullCropStageRef,
  imageBase64,
  isAiLoading,
  isAutoCenteringFace,
  originalImgRef,
  originalUploadedImage,
  selectedSize,
  showArGuides,
  setAutoEnhance,
  setCropRotate,
  setCropScale,
  setCropViewMode,
  setCropX,
  setCropY,
  setEnhanceMode,
  setEnhanceStrength,
  setFaceCenterNotice,
  setFullCropLockAspect,
  setFullCropRotation90,
  setIsAutoCenteringFace,
  setShowArGuides,
  revertToOriginalImage,
  handleAiStudioEnhance,
}: CropControlsPanelProps) {
  return (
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
  );
}

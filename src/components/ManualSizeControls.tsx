import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Lock, RotateCcw, Save, Unlock } from "lucide-react";
import type { ManualSizePreset } from "../types";

export interface ManualSizeControlsProps {
  kind: "photo" | "sheet";
  widthMm: number;
  heightMm: number;
  minWidthMm: number;
  maxWidthMm: number;
  minHeightMm: number;
  maxHeightMm: number;
  /** Common presets shown in the dropdown. */
  presets: ManualSizePreset[];
  /** User-saved custom presets shown alongside the common presets. */
  savedPresets: ManualSizePreset[];
  aspectLocked: boolean;
  onToggleAspectLock: () => void;
  onChangeDimensions: (next: { widthMm: number; heightMm: number }) => void;
  onSelectPreset: (preset: ManualSizePreset) => void;
  onSavePreset: (preset: { name: string; widthMm: number; heightMm: number }) => void;
  onReset: () => void;
  livePreview: React.ReactNode;
  widthInputAriaLabel: string;
  heightInputAriaLabel: string;
  testIdPrefix: string;
  compact?: boolean;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatInput(value: number): string {
  if (!Number.isFinite(value)) return "";
  return String(round2(value));
}

function parseNumber(raw: string): number {
  return Number(raw.trim().replace(",", "."));
}

export function validateManualDimension(
  raw: string,
  min: number,
  max: number,
  label: string
): string | null {
  if (!raw.trim()) return `${label} is required.`;
  const value = parseNumber(raw);
  if (!Number.isFinite(value)) return `${label} must be a valid number.`;
  if (value < min) return `${label} must be at least ${min} mm.`;
  if (value > max) return `${label} cannot exceed ${max} mm.`;
  return null;
}

/**
 * Shared Manual Size UX: custom Width × Height mm inputs, common + saved
 * preset dropdown, aspect-ratio lock, min/max validation, save/apply custom
 * preset, reset and a live geometry preview. Used for both the target passport
 * photo size (StudioHeader) and the print-sheet paper size (PrintLayoutPreview).
 */
export const ManualSizeControls: React.FC<ManualSizeControlsProps> = ({
  kind,
  widthMm,
  heightMm,
  minWidthMm,
  maxWidthMm,
  minHeightMm,
  maxHeightMm,
  presets,
  savedPresets,
  aspectLocked,
  onToggleAspectLock,
  onChangeDimensions,
  onSelectPreset,
  onSavePreset,
  onReset,
  livePreview,
  widthInputAriaLabel,
  heightInputAriaLabel,
  testIdPrefix,
  compact = false,
}) => {
  const [widthText, setWidthText] = useState(() => formatInput(widthMm));
  const [heightText, setHeightText] = useState(() => formatInput(heightMm));
  const [errors, setErrors] = useState<{ width?: string; height?: string }>({});
  const [presetKey, setPresetKey] = useState("");
  const [presetName, setPresetName] = useState("");
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const widthFocusedRef = useRef(false);
  const heightFocusedRef = useRef(false);

  useEffect(() => {
    if (!widthFocusedRef.current) setWidthText(formatInput(widthMm));
  }, [widthMm]);

  useEffect(() => {
    if (!heightFocusedRef.current) setHeightText(formatInput(heightMm));
  }, [heightMm]);

  useEffect(() => {
    setErrors({});
  }, [widthMm, heightMm]);

  const presetGroups = useMemo(
    () => ({
      common: presets.filter((p) => !savedPresets.some((s) => s.id === p.id)),
      saved: savedPresets,
    }),
    [presets, savedPresets]
  );

  const applyPreset = (id: string) => {
    setPresetKey(id);
    if (!id) return;
    const preset =
      presets.find((p) => p.id === id) || savedPresets.find((p) => p.id === id);
    if (!preset) return;
    setErrors({});
    setSavedNotice(null);
    setWidthText(formatInput(preset.widthMm));
    setHeightText(formatInput(preset.heightMm));
    onSelectPreset(preset);
  };

  const commitDimensions = (nextW: number, nextH: number) => {
    setSavedNotice(null);
    onChangeDimensions({ widthMm: round2(nextW), heightMm: round2(nextH) });
  };

  const handleWidthChange = (raw: string) => {
    setWidthText(raw);
    setPresetKey("");
    setSavedNotice(null);
    const widthError = validateManualDimension(raw, minWidthMm, maxWidthMm, "Width");
    if (widthError) {
      setErrors((prev) => ({ ...prev, width: widthError }));
      return;
    }
    const w = round2(parseNumber(raw));
    let h = heightMm;
    if (aspectLocked && widthMm > 0 && heightMm > 0) {
      h = round2((w * heightMm) / widthMm);
      const lockedHeightError = validateManualDimension(
        String(h),
        minHeightMm,
        maxHeightMm,
        "Height"
      );
      if (lockedHeightError) {
        setErrors((prev) => ({
          ...prev,
          width: undefined,
          height: `Aspect lock: ${lockedHeightError}`,
        }));
        return;
      }
    }
    setErrors({});
    commitDimensions(w, h);
  };

  const handleHeightChange = (raw: string) => {
    setHeightText(raw);
    setPresetKey("");
    setSavedNotice(null);
    const heightError = validateManualDimension(raw, minHeightMm, maxHeightMm, "Height");
    if (heightError) {
      setErrors((prev) => ({ ...prev, height: heightError }));
      return;
    }
    const h = round2(parseNumber(raw));
    let w = widthMm;
    if (aspectLocked && widthMm > 0 && heightMm > 0) {
      w = round2((h * widthMm) / heightMm);
      const lockedWidthError = validateManualDimension(
        String(w),
        minWidthMm,
        maxWidthMm,
        "Width"
      );
      if (lockedWidthError) {
        setErrors((prev) => ({
          ...prev,
          height: undefined,
          width: `Aspect lock: ${lockedWidthError}`,
        }));
        return;
      }
    }
    setErrors({});
    commitDimensions(w, h);
  };

  const handleSavePreset = () => {
    if (errors.width || errors.height) return;
    const autoName = `Custom ${formatInput(widthMm)} × ${formatInput(heightMm)} mm`;
    const name = presetName.trim() || autoName;
    onSavePreset({ name, widthMm, heightMm });
    setPresetName("");
    setSavedNotice(`Saved preset “${name}”.`);
  };

  const handleReset = () => {
    setErrors({});
    setPresetKey("");
    setSavedNotice(null);
    setPresetName("");
    onReset();
  };

  const hasError = Boolean(errors.width || errors.height);

  return (
    <div
      data-testid={`${testIdPrefix}-manual-size`}
      className={`rounded-xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 ${
        compact ? "p-2.5 space-y-2" : "p-3 space-y-2.5"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-700 dark:text-zinc-200">
            Manual Size
          </span>
          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500 dark:bg-zinc-800 dark:text-zinc-400">
            {kind === "photo" ? "Photo" : "Paper"} Width × Height mm
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={aspectLocked}
          aria-label="Lock aspect ratio"
          onClick={() => {
            setSavedNotice(null);
            onToggleAspectLock();
          }}
          title="Lock aspect ratio while editing Width or Height"
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
            aspectLocked
              ? "border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
          }`}
        >
          {aspectLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
          <span>Aspect Lock {aspectLocked ? "ON" : "OFF"}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
          <span>Common Presets</span>
          <select
            aria-label="Manual size preset"
            value={presetKey}
            onChange={(e) => applyPreset(e.target.value)}
            className="h-8 w-full cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-800 outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          >
            <option value="">Choose a preset…</option>
            <optgroup label="Common presets">
              {presetGroups.common.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
            {presetGroups.saved.length > 0 && (
              <optgroup label="Saved custom presets">
                {presetGroups.saved.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>

        <div className="flex flex-col gap-1 text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
          <span>Custom Width × Height</span>
          <div className="flex items-center gap-1">
            <input
              type="number"
              inputMode="decimal"
              step={0.1}
              min={minWidthMm}
              max={maxWidthMm}
              aria-label={widthInputAriaLabel}
              aria-invalid={Boolean(errors.width)}
              value={widthText}
              onFocus={() => {
                widthFocusedRef.current = true;
              }}
              onBlur={() => {
                widthFocusedRef.current = false;
                if (!errors.width) setWidthText(formatInput(widthMm));
              }}
              onChange={(e) => handleWidthChange(e.target.value)}
              className={`h-8 min-w-0 flex-1 rounded-lg border px-2 text-center font-mono text-[11px] font-bold tabular-nums outline-none focus:ring-1 dark:bg-zinc-950 dark:text-zinc-100 ${
                errors.width
                  ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                  : "border-slate-200 focus:border-amber-500 focus:ring-amber-500 dark:border-zinc-700"
              }`}
            />
            <span className="text-slate-400">×</span>
            <input
              type="number"
              inputMode="decimal"
              step={0.1}
              min={minHeightMm}
              max={maxHeightMm}
              aria-label={heightInputAriaLabel}
              aria-invalid={Boolean(errors.height)}
              value={heightText}
              onFocus={() => {
                heightFocusedRef.current = true;
              }}
              onBlur={() => {
                heightFocusedRef.current = false;
                if (!errors.height) setHeightText(formatInput(heightMm));
              }}
              onChange={(e) => handleHeightChange(e.target.value)}
              className={`h-8 min-w-0 flex-1 rounded-lg border px-2 text-center font-mono text-[11px] font-bold tabular-nums outline-none focus:ring-1 dark:bg-zinc-950 dark:text-zinc-100 ${
                errors.height
                  ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                  : "border-slate-200 focus:border-amber-500 focus:ring-amber-500 dark:border-zinc-700"
              }`}
            />
            <span className="text-[10px] font-mono text-slate-400">mm</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="text"
          aria-label="Custom preset name"
          placeholder="Preset name (optional)"
          value={presetName}
          onChange={(e) => setPresetName(e.target.value)}
          className="h-8 min-w-[130px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-800 outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
        />
        <button
          type="button"
          onClick={handleSavePreset}
          disabled={hasError}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-500/60 bg-amber-50 px-2.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-40 cursor-pointer dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
        >
          <Save className="h-3 w-3" />
          <span>Save Custom Preset</span>
        </button>
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Reset</span>
        </button>
      </div>

      {(errors.width || errors.height) && (
        <div className="space-y-1">
          {errors.width && (
            <p
              role="alert"
              data-testid={`${testIdPrefix}-width-error`}
              className="flex items-start gap-1 text-[11px] font-semibold text-red-600 dark:text-red-400"
            >
              <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{errors.width}</span>
            </p>
          )}
          {errors.height && (
            <p
              role="alert"
              data-testid={`${testIdPrefix}-height-error`}
              className="flex items-start gap-1 text-[11px] font-semibold text-red-600 dark:text-red-400"
            >
              <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{errors.height}</span>
            </p>
          )}
        </div>
      )}

      {savedNotice && (
        <p
          role="status"
          data-testid={`${testIdPrefix}-saved-notice`}
          className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400"
        >
          <Check className="h-3 w-3 shrink-0" />
          <span>{savedNotice}</span>
        </p>
      )}

      <div
        data-testid={`${testIdPrefix}-live-preview`}
        className="rounded-lg border border-slate-100 bg-slate-50/80 px-2 py-1.5 text-[11px] font-medium text-slate-600 dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-300"
      >
        {livePreview}
      </div>
    </div>
  );
};

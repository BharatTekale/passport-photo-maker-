/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from "react";
import { Crosshair, RotateCcw, Plus, Check } from "lucide-react";
import { usePrinterCalibration } from "../utils/printerCalibration";

interface PrinterCalibrationControlProps {
  compact?: boolean;
  align?: "left" | "right";
}

export const PrinterCalibrationControl: React.FC<PrinterCalibrationControlProps> = ({
  compact = false,
  align = "right",
}) => {
  const {
    profiles,
    activeProfile,
    selectProfile,
    updateActiveProfile,
    addProfile,
    resetActiveProfile,
  } = usePrinterCalibration();

  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onOutside);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const hasOffset =
    Math.abs(activeProfile.offsetXmm) > 0.01 ||
    Math.abs(activeProfile.offsetYmm) > 0.01 ||
    Math.abs(activeProfile.scalePct - 100) > 0.01;

  const fmtShift = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}mm`;

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Printer X/Y Millimeter Calibration Offset (fixes tray & margin shift)"
        className={`rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
          compact ? "px-2 py-1" : "px-2.5 py-1.5"
        } ${
          hasOffset
            ? "border-amber-500/70 bg-amber-50/80 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300"
            : "border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200"
        }`}
      >
        <Crosshair className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        <span>
          {hasOffset
            ? `Calib: ${fmtShift(activeProfile.offsetXmm)}, ${fmtShift(activeProfile.offsetYmm)}${
                Math.abs(activeProfile.scalePct - 100) > 0.05 ? ` · ${activeProfile.scalePct.toFixed(1)}%` : ""
              }`
            : "Printer ±mm"}
        </span>
      </button>

      {open && (
        <div
          className={`absolute top-full mt-1.5 z-50 w-72 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl shadow-xl p-3 space-y-2.5 text-xs ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900 dark:text-zinc-100">
              Printer Calibration (±mm &amp; %)
            </span>
            <button
              type="button"
              onClick={resetActiveProfile}
              className="text-[11px] font-semibold text-slate-500 hover:text-amber-600 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> Reset 0
            </button>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-zinc-400 leading-snug">
            Fix 1–3 mm tray shift or 1–2% print shrink on your printer. Saved automatically per printer profile.
          </p>

          {/* Profile selector */}
          <select
            value={activeProfile.id}
            onChange={(e) => selectProfile(e.target.value)}
            aria-label="Select printer calibration profile"
            className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-[11px] font-semibold text-slate-800 dark:text-zinc-100"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {/* X Offset */}
          <div className="space-y-1 font-mono tabular-nums">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-sans text-slate-600 dark:text-zinc-300">
                X Shift (Left / Right)
              </span>
              <span className="font-bold text-amber-600 dark:text-amber-400">
                {fmtShift(activeProfile.offsetXmm)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => updateActiveProfile({ offsetXmm: activeProfile.offsetXmm - 0.2 })}
                className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer text-[11px]"
              >
                -0.2
              </button>
              <input
                type="range"
                aria-label="X shift in millimeters"
                min={-5}
                max={5}
                step={0.2}
                value={activeProfile.offsetXmm}
                onChange={(e) => updateActiveProfile({ offsetXmm: Number(e.target.value) })}
                className="flex-1 accent-amber-600"
              />
              <button
                type="button"
                onClick={() => updateActiveProfile({ offsetXmm: activeProfile.offsetXmm + 0.2 })}
                className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer text-[11px]"
              >
                +0.2
              </button>
            </div>
          </div>

          {/* Y Offset */}
          <div className="space-y-1 font-mono tabular-nums">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-sans text-slate-600 dark:text-zinc-300">
                Y Shift (Up / Down)
              </span>
              <span className="font-bold text-amber-600 dark:text-amber-400">
                {fmtShift(activeProfile.offsetYmm)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => updateActiveProfile({ offsetYmm: activeProfile.offsetYmm - 0.2 })}
                className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer text-[11px]"
              >
                -0.2
              </button>
              <input
                type="range"
                aria-label="Y shift in millimeters"
                min={-5}
                max={5}
                step={0.2}
                value={activeProfile.offsetYmm}
                onChange={(e) => updateActiveProfile({ offsetYmm: Number(e.target.value) })}
                className="flex-1 accent-amber-600"
              />
              <button
                type="button"
                onClick={() => updateActiveProfile({ offsetYmm: activeProfile.offsetYmm + 0.2 })}
                className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer text-[11px]"
              >
                +0.2
              </button>
            </div>
          </div>

          {/* Fine Print Scale % */}
          <div className="space-y-1 font-mono tabular-nums">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-sans text-slate-600 dark:text-zinc-300">
                Fine Scale (Fix Shrink / Stretch)
              </span>
              <span className="font-bold text-amber-600 dark:text-amber-400">
                {activeProfile.scalePct.toFixed(1)}%
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => updateActiveProfile({ scalePct: activeProfile.scalePct - 0.2 })}
                className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer text-[11px]"
              >
                -0.2%
              </button>
              <input
                type="range"
                aria-label="Fine print scale percentage"
                min={96}
                max={104}
                step={0.2}
                value={activeProfile.scalePct}
                onChange={(e) => updateActiveProfile({ scalePct: Number(e.target.value) })}
                className="flex-1 accent-amber-600"
              />
              <button
                type="button"
                onClick={() => updateActiveProfile({ scalePct: activeProfile.scalePct + 0.2 })}
                className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer text-[11px]"
              >
                +0.2%
              </button>
            </div>
          </div>

          {/* Add new printer profile */}
          <div className="pt-2 border-t border-slate-100 dark:border-zinc-800 flex items-center gap-1.5">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Save new printer name..."
              className="flex-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[11px]"
            />
            <button
              type="button"
              disabled={!newName.trim()}
              onClick={() => {
                addProfile(newName);
                setNewName("");
              }}
              className="px-2 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
          </div>

          <button
            type="button"
            onClick={() => setOpen(false)}
            className="w-full py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-[11px] font-semibold text-slate-800 dark:text-zinc-100 flex items-center justify-center gap-1 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5 text-emerald-600" /> Apply Calibration
          </button>
        </div>
      )}
    </div>
  );
};

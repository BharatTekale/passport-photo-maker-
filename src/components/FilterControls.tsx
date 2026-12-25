/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { PhotoFilters } from "../types";
import { Sun, Contrast, Droplet, Thermometer, Minus, Plus } from "lucide-react";

interface FilterControlsProps {
  filters: PhotoFilters;
  onChangeFilters: (filters: PhotoFilters) => void;
}

interface FilterPreset {
  name: string;
  filters: PhotoFilters;
}

const PRESETS: FilterPreset[] = [
  {
    name: "Studio Light",
    filters: {
      brightness: 115,
      contrast: 108,
      saturation: 105,
      warmth: 5,
      sharpen: true,
      greyscale: false,
    },
  },
  {
    name: "Cool Tone",
    filters: {
      brightness: 105,
      contrast: 105,
      saturation: 90,
      warmth: -10,
      sharpen: true,
      greyscale: false,
    },
  },
  {
    name: "Warm Glow",
    filters: {
      brightness: 110,
      contrast: 100,
      saturation: 110,
      warmth: 15,
      sharpen: false,
      greyscale: false,
    },
  },
  {
    name: "B&W Print",
    filters: {
      brightness: 105,
      contrast: 125,
      saturation: 0,
      warmth: 0,
      sharpen: true,
      greyscale: true,
    },
  },
  {
    name: "Original",
    filters: {
      brightness: 100,
      contrast: 100,
      saturation: 100,
      warmth: 0,
      sharpen: false,
      greyscale: false,
    },
  },
];

export const FilterControls: React.FC<FilterControlsProps> = ({ filters, onChangeFilters }) => {
  const handleSliderChange = (key: keyof PhotoFilters, value: number | boolean) => {
    onChangeFilters({
      ...filters,
      [key]: value,
    });
  };

  return (
    <div id="filter-controls-panel" className="space-y-3">
      {/* Compact Preset Buttons Row */}
      <div className="space-y-1.5">
        <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
          Studio Presets / प्रीसेट फ़िल्टर
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          {PRESETS.map((p, idx) => {
            const isSelected =
              filters.brightness === p.filters.brightness &&
              filters.contrast === p.filters.contrast &&
              filters.saturation === p.filters.saturation &&
              filters.warmth === p.filters.warmth &&
              filters.greyscale === p.filters.greyscale;

            return (
              <button
                key={idx}
                type="button"
                onClick={() => onChangeFilters({ ...p.filters })}
                className={`py-1.5 px-2 text-center rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap truncate ${
                  isSelected
                    ? "bg-amber-700 text-white border-amber-700"
                    : "bg-slate-50 dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
                }`}
              >
                {p.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Compact Sliders Block */}
      <div className="border-t border-slate-100 dark:border-zinc-800 pt-2.5 space-y-2.5">
        {/* Brightness */}
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
            <span className="flex items-center gap-1">
              <Sun className="w-3 h-3 text-slate-400" /> Brightness (चमक)
            </span>
            <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
              {filters.brightness}%
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleSliderChange("brightness", Math.max(50, filters.brightness - 5))}
              className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              aria-label="Decrease Brightness"
              title="Decrease Brightness"
            >
              <Minus className="w-3 h-3" />
            </button>
            <input
              type="range"
              aria-label="Brightness"
              min="50"
              max="180"
              value={filters.brightness}
              onChange={(e) => handleSliderChange("brightness", parseInt(e.target.value, 10))}
              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
            />
            <button
              type="button"
              onClick={() => handleSliderChange("brightness", Math.min(180, filters.brightness + 5))}
              className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              aria-label="Increase Brightness"
              title="Increase Brightness"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Contrast */}
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
            <span className="flex items-center gap-1">
              <Contrast className="w-3 h-3 text-slate-400" /> Contrast (कंट्रास्ट)
            </span>
            <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
              {filters.contrast}%
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleSliderChange("contrast", Math.max(50, filters.contrast - 5))}
              className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              aria-label="Decrease Contrast"
              title="Decrease Contrast"
            >
              <Minus className="w-3 h-3" />
            </button>
            <input
              type="range"
              aria-label="Contrast"
              min="50"
              max="180"
              value={filters.contrast}
              onChange={(e) => handleSliderChange("contrast", parseInt(e.target.value, 10))}
              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
            />
            <button
              type="button"
              onClick={() => handleSliderChange("contrast", Math.min(180, filters.contrast + 5))}
              className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              aria-label="Increase Contrast"
              title="Increase Contrast"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Saturation */}
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
            <span className="flex items-center gap-1">
              <Droplet className="w-3 h-3 text-slate-400" /> Saturation (रंग)
            </span>
            <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
              {filters.saturation}%
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleSliderChange("saturation", Math.max(0, filters.saturation - 5))}
              className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              aria-label="Decrease Saturation"
              title="Decrease Saturation"
            >
              <Minus className="w-3 h-3" />
            </button>
            <input
              type="range"
              aria-label="Saturation"
              min="0"
              max="200"
              value={filters.saturation}
              onChange={(e) => handleSliderChange("saturation", parseInt(e.target.value, 10))}
              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
            />
            <button
              type="button"
              onClick={() => handleSliderChange("saturation", Math.min(200, filters.saturation + 5))}
              className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              aria-label="Increase Saturation"
              title="Increase Saturation"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Warmth */}
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
            <span className="flex items-center gap-1">
              <Thermometer className="w-3 h-3 text-slate-400" /> Warmth (टोन)
            </span>
            <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
              {filters.warmth > 0 ? `+${filters.warmth}` : filters.warmth}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleSliderChange("warmth", Math.max(-50, filters.warmth - 2))}
              className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              aria-label="Decrease Warmth"
              title="Decrease Warmth"
            >
              <Minus className="w-3 h-3" />
            </button>
            <input
              type="range"
              aria-label="Warmth"
              min="-50"
              max="50"
              value={filters.warmth}
              onChange={(e) => handleSliderChange("warmth", parseInt(e.target.value, 10))}
              className="flex-1 h-1.5 bg-slate-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-600"
            />
            <button
              type="button"
              onClick={() => handleSliderChange("warmth", Math.min(50, filters.warmth + 2))}
              className="w-6 h-6 flex items-center justify-center bg-slate-50 hover:bg-slate-100 dark:bg-zinc-950 dark:hover:bg-zinc-800 rounded-md text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 cursor-pointer shrink-0"
              aria-label="Increase Warmth"
              title="Increase Warmth"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Inline 2-Column Toggles */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <label className="flex items-center gap-2 px-2.5 py-2 bg-slate-50 dark:bg-zinc-950 rounded-lg border border-slate-200 dark:border-zinc-800 cursor-pointer hover:border-slate-300 dark:hover:border-zinc-700 transition-colors">
            <input
              type="checkbox"
              checked={filters.sharpen}
              onChange={(e) => handleSliderChange("sharpen", e.target.checked)}
              className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
            />
            <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200 whitespace-nowrap">
              Sharpen HD
            </span>
          </label>

          <label className="flex items-center gap-2 px-2.5 py-2 bg-slate-50 dark:bg-zinc-950 rounded-lg border border-slate-200 dark:border-zinc-800 cursor-pointer hover:border-slate-300 dark:hover:border-zinc-700 transition-colors">
            <input
              type="checkbox"
              checked={filters.greyscale}
              onChange={(e) => handleSliderChange("greyscale", e.target.checked)}
              className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
            />
            <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200 whitespace-nowrap">
              B&amp;W Mode
            </span>
          </label>
        </div>
      </div>
    </div>
  );
};

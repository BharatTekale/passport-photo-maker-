import type { Dispatch, SetStateAction } from "react";
import { Calendar, RotateCcw, Sparkles, Wand2, X } from "lucide-react";
import { FilterControls } from "../FilterControls";
import { getTodayDDMMYYYY } from "../../constants/passportStudio";
import type { NameDateStripConfig, PhotoFilters } from "../../types";

interface AdjustControlsPanelProps {
  aiError: string | null;
  aiFallbackNotice: { kind: "bg" | "enhance"; message: string } | null;
  autoEnhance: boolean;
  filters: PhotoFilters;
  isAiLoading: boolean;
  nameDateStrip: NameDateStripConfig;
  setAiError: Dispatch<SetStateAction<string | null>>;
  setAiFallbackNotice: Dispatch<SetStateAction<{ kind: "bg" | "enhance"; message: string } | null>>;
  setAutoEnhance: Dispatch<SetStateAction<boolean>>;
  setFilters: Dispatch<SetStateAction<PhotoFilters>>;
  setNameDateStrip: Dispatch<SetStateAction<NameDateStripConfig>>;
  handleAiStudioEnhance: () => void;
}

export function AdjustControlsPanel({
  aiError,
  aiFallbackNotice,
  autoEnhance,
  filters,
  isAiLoading,
  nameDateStrip,
  setAiError,
  setAiFallbackNotice,
  setAutoEnhance,
  setFilters,
  setNameDateStrip,
  handleAiStudioEnhance,
}: AdjustControlsPanelProps) {
  return (
                  <div className="space-y-3">
                    {/* Compact 1-Click Enhance Row (Offline HD Deblur | AI Studio Light) */}
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setAutoEnhance((prev) => !prev)}
                          className={`py-2 px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap border ${
                            autoEnhance
                              ? "bg-emerald-700 hover:bg-emerald-800 border-emerald-700 text-white"
                              : "bg-emerald-50/70 hover:bg-emerald-100/80 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50 border-emerald-300/70 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          <Sparkles className="w-3.5 h-3.5 shrink-0" />
                          <span>{autoEnhance ? "HD Enhance: ON" : "Auto HD Enhance"}</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleAiStudioEnhance}
                          disabled={isAiLoading}
                          className="py-2 px-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <Wand2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{isAiLoading ? "Enhancing..." : "AI Studio Light"}</span>
                        </button>
                      </div>
                      {aiFallbackNotice?.kind === "enhance" && (
                        <div
                          role="status"
                          className="studio-enter p-2.5 pr-7 relative bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/60 rounded-lg text-[11px] text-amber-900 dark:text-amber-200 font-medium leading-snug space-y-1.5"
                        >
                          <p>{aiFallbackNotice.message}</p>
                          <button
                            type="button"
                            disabled={isAiLoading}
                            onClick={handleAiStudioEnhance}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Retry AI
                          </button>
                          <button
                            type="button"
                            onClick={() => setAiFallbackNotice(null)}
                            className="absolute top-1.5 right-1.5 p-0.5 rounded hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer transition-colors"
                            title="Dismiss"
                            aria-label="Dismiss fallback notice"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                      {aiError && (
                        <div className="studio-enter p-2 pr-6 relative bg-red-50 dark:bg-red-950/25 border border-red-200 dark:border-red-900/40 rounded-lg text-[11px] text-red-600 dark:text-red-400 font-medium leading-snug space-y-1.5">
                          <p>{aiError}</p>
                          <button
                            type="button"
                            disabled={isAiLoading}
                            onClick={handleAiStudioEnhance}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Retry AI
                          </button>
                          <button
                            type="button"
                            onClick={() => setAiError(null)}
                            className="absolute top-1.5 right-1.5 p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
                            aria-label="Dismiss error"
                            title="Dismiss"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>

                    <FilterControls filters={filters} onChangeFilters={setFilters} />

                    {/* Compact Official Name & Date of Photo (DOP) Strip */}
                    <div className="pt-2.5 border-t border-slate-100 dark:border-zinc-800 space-y-2">
                      <label className="flex items-center justify-between cursor-pointer select-none px-2.5 py-2 bg-slate-50 dark:bg-zinc-950 rounded-xl border border-slate-200 dark:border-zinc-800">
                        <span className="text-[11px] font-semibold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-amber-600" />
                          Name &amp; Date Strip (SSC / UPSC)
                        </span>
                        <input
                          type="checkbox"
                          checked={nameDateStrip.enabled}
                          onChange={(e) =>
                            setNameDateStrip((prev) => ({ ...prev, enabled: e.target.checked }))
                          }
                          className="w-3.5 h-3.5 rounded accent-amber-600 cursor-pointer"
                        />
                      </label>

                      {nameDateStrip.enabled && (
                        <div className="space-y-2 pt-1">
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              aria-label="Candidate name"
                              placeholder="CANDIDATE NAME"
                              value={nameDateStrip.name}
                              onChange={(e) =>
                                setNameDateStrip((prev) => ({ ...prev, name: e.target.value }))
                              }
                              className="w-full px-2 py-1.5 border border-slate-200 dark:border-zinc-700 rounded-lg bg-slate-50 dark:bg-zinc-950 text-[11px] font-semibold uppercase text-slate-800 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
                            />
                            <input
                              type="text"
                              aria-label="Date of photo (DD-MM-YYYY)"
                              placeholder="DD-MM-YYYY"
                              value={nameDateStrip.date}
                              onChange={(e) =>
                                setNameDateStrip((prev) => ({ ...prev, date: e.target.value }))
                              }
                              className="w-full px-2 py-1.5 border border-slate-200 dark:border-zinc-700 rounded-lg bg-slate-50 dark:bg-zinc-950 text-[11px] font-mono font-bold text-slate-800 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
                            />
                          </div>
                          <div className="flex items-center justify-between">
                            <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                              <input
                                type="checkbox"
                                checked={nameDateStrip.showDatePrefix}
                                onChange={(e) =>
                                  setNameDateStrip((prev) => ({
                                    ...prev,
                                    showDatePrefix: e.target.checked,
                                  }))
                                }
                                className="w-3 h-3 rounded accent-amber-600 cursor-pointer"
                              />
                              <span>Prefix "DOP:"</span>
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setNameDateStrip((prev) => ({ ...prev, date: getTodayDDMMYYYY() }))
                              }
                              className="text-[11px] font-semibold text-amber-600 hover:text-amber-500 cursor-pointer"
                            >
                              Use Today
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
  );
}

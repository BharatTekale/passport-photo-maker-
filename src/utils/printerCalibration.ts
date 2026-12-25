/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useCallback } from "react";

export interface PrinterCalibrationProfile {
  id: string;
  name: string;
  /** Horizontal print shift in mm (-8.0 to +8.0; positive shifts right) */
  offsetXmm: number;
  /** Vertical print shift in mm (-8.0 to +8.0; positive shifts down) */
  offsetYmm: number;
  /** Fine scale adjustment % (96.0 to 104.0; default 100.0) */
  scalePct: number;
}

interface StoredCalibrationState {
  activeId: string;
  profiles: PrinterCalibrationProfile[];
}

const STORAGE_KEY = "photopdf_printer_calibration_v1";
const SYNC_EVENT = "photopdf-printer-calibration-updated";

const DEFAULT_PROFILES: PrinterCalibrationProfile[] = [
  { id: "default", name: "Default Printer (0.0 mm)", offsetXmm: 0, offsetYmm: 0, scalePct: 100 },
  { id: "epson-pvc", name: "Epson EcoTank / PVC Tray", offsetXmm: 0, offsetYmm: 0, scalePct: 100 },
  { id: "hp-laser", name: "HP / Canon Laser A4", offsetXmm: 0, offsetYmm: 0, scalePct: 100 },
];

export function clampCalibrationValue(
  val: number,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof val !== "number" || !Number.isFinite(val)) {
    return fallback;
  }
  const rounded = Math.max(min, Math.min(max, Math.round(val * 10) / 10));
  // Normalise -0 (produced by rounding small negatives) so stored profiles never serialise as "-0".
  return rounded === 0 ? 0 : rounded;
}

export function loadCalibrationState(): StoredCalibrationState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { activeId: "default", profiles: DEFAULT_PROFILES };
    const parsed = JSON.parse(raw) as Partial<StoredCalibrationState>;
    const profiles =
      Array.isArray(parsed.profiles) && parsed.profiles.length > 0
        ? parsed.profiles.map((p) => ({
            id: String(p.id || "default"),
            name: String(p.name || "Printer"),
            offsetXmm: clampCalibrationValue(Number(p.offsetXmm), -8, 8, 0),
            offsetYmm: clampCalibrationValue(Number(p.offsetYmm), -8, 8, 0),
            scalePct: clampCalibrationValue(Number(p.scalePct), 96, 104, 100),
          }))
        : DEFAULT_PROFILES;
    const activeId = profiles.some((p) => p.id === parsed.activeId)
      ? String(parsed.activeId)
      : profiles[0].id;
    return { activeId, profiles };
  } catch {
    return { activeId: "default", profiles: DEFAULT_PROFILES };
  }
}

export function saveCalibrationState(next: StoredCalibrationState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(SYNC_EVENT));
  } catch {
    // ignore private browsing quota errors
  }
}

export function getActivePrinterCalibration(): PrinterCalibrationProfile {
  const state = loadCalibrationState();
  return state.profiles.find((p) => p.id === state.activeId) || state.profiles[0];
}

export function usePrinterCalibration() {
  const [state, setState] = useState<StoredCalibrationState>(() => loadCalibrationState());

  useEffect(() => {
    const sync = () => setState(loadCalibrationState());
    window.addEventListener(SYNC_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SYNC_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const activeProfile =
    state.profiles.find((p) => p.id === state.activeId) || state.profiles[0];

  const selectProfile = useCallback((id: string) => {
    const cur = loadCalibrationState();
    if (!cur.profiles.some((p) => p.id === id)) return;
    const next = { ...cur, activeId: id };
    saveCalibrationState(next);
    setState(next);
  }, []);

  const updateActiveProfile = useCallback(
    (patch: Partial<Pick<PrinterCalibrationProfile, "offsetXmm" | "offsetYmm" | "scalePct" | "name">>) => {
      const cur = loadCalibrationState();
      const nextProfiles = cur.profiles.map((p) => {
        if (p.id !== cur.activeId) return p;
        return {
          ...p,
          name: patch.name !== undefined ? patch.name : p.name,
          offsetXmm:
            patch.offsetXmm !== undefined
              ? clampCalibrationValue(patch.offsetXmm, -8, 8, p.offsetXmm)
              : p.offsetXmm,
          offsetYmm:
            patch.offsetYmm !== undefined
              ? clampCalibrationValue(patch.offsetYmm, -8, 8, p.offsetYmm)
              : p.offsetYmm,
          scalePct:
            patch.scalePct !== undefined
              ? clampCalibrationValue(patch.scalePct, 96, 104, p.scalePct)
              : p.scalePct,
        };
      });
      const next = { ...cur, profiles: nextProfiles };
      saveCalibrationState(next);
      setState(next);
    },
    []
  );

  const addProfile = useCallback((name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const cur = loadCalibrationState();
    const randSuffix =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 10);
    const id = `printer-${Date.now().toString(36)}-${randSuffix}`;
    const nextProfiles = [
      ...cur.profiles,
      { id, name: trimmed.slice(0, 36), offsetXmm: 0, offsetYmm: 0, scalePct: 100 },
    ];
    const next = { activeId: id, profiles: nextProfiles };
    saveCalibrationState(next);
    setState(next);
  }, []);

  const resetActiveProfile = useCallback(() => {
    updateActiveProfile({ offsetXmm: 0, offsetYmm: 0, scalePct: 100 });
  }, [updateActiveProfile]);

  return {
    profiles: state.profiles,
    activeProfile,
    selectProfile,
    updateActiveProfile,
    addProfile,
    resetActiveProfile,
  };
}

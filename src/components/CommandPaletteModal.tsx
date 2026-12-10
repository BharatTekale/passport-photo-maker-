/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Printer,
  FileSignature,
  CreditCard,
  Minimize2,
  Wand2,
  LayoutGrid,
  Combine,
  Scissors,
  FilePenLine,
  Lock,
  ScanLine,
  Sun,
  Moon,
  Keyboard,
  X,
  CornerDownLeft,
} from "lucide-react";
import type { StudioLaunchTarget } from "./StudioHomeHub";

export interface CommandPaletteAction {
  id: string;
  label: string;
  subtitle: string;
  group: "Workspaces" | "Quick Tools" | "Studio Actions";
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  activeApp: string;
  theme: "light" | "dark";
  onClose: () => void;
  onLaunch: (target: StudioLaunchTarget) => void;
  onGoHome: () => void;
  onToggleTheme: () => void;
  onOpenShortcuts: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  activeApp,
  theme,
  onClose,
  onLaunch,
  onGoHome,
  onToggleTheme,
  onOpenShortcuts,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const actions = useMemo<CommandPaletteAction[]>(() => {
    const list: CommandPaletteAction[] = [];

    if (activeApp !== "home") {
      list.push({
        id: "close-tool-home",
        label: "Close Tool & Return to All Tools",
        subtitle: "Show main dashboard & top navigation bar",
        group: "Studio Actions",
        keywords: "home dashboard close exit back all tools menu",
        icon: LayoutGrid,
        onSelect: () => {
          onGoHome();
          onClose();
        },
      });
    }

    list.push(
      {
        id: "ws-passport",
        label: "Passport Photo Maker",
        subtitle: "Crop, Auto BG removal, HD enhance & A6/A4 300 DPI print sheet",
        group: "Workspaces",
        keywords: "passport visa photo crop background print sheet 35x45 dop",
        icon: Printer,
        onSelect: () => {
          onLaunch({ app: "passport" });
          onClose();
        },
      },
      {
        id: "ws-pdf",
        label: "Complete PDF Suite",
        subtitle: "Edit PDF, Merge, Split, Compress to KB, Lock & e-Aadhaar Verify",
        group: "Workspaces",
        keywords: "pdf suite editor merge split compress sign aadhaar",
        icon: FileSignature,
        onSelect: () => {
          onLaunch({ app: "pdf", pdfTab: "toolkit", pdfTool: "edit" });
          onClose();
        },
      },
      {
        id: "ws-id-scan",
        label: "ID Card & Document Scanner",
        subtitle: "CR80 Aadhaar/PAN PVC cards & multi-page A4 document flatten",
        group: "Workspaces",
        keywords: "id card scanner aadhaar pan voter cr80 pvc document scan ocr",
        icon: CreditCard,
        onSelect: () => {
          onLaunch({ app: "id-scan", scanMode: "id-card" });
          onClose();
        },
      },
      {
        id: "ws-compress",
        label: "Image Compressor (MB to KB)",
        subtitle: "Exact 20KB, 50KB, 100KB export for SSC, UPSC & Govt forms",
        group: "Workspaces",
        keywords: "compress resize kb mb ssc upsc neet jpg png webp",
        icon: Minimize2,
        onSelect: () => {
          onLaunch({ app: "compress" });
          onClose();
        },
      },
      {
        id: "ws-ai-studio",
        label: "AI Image Studio",
        subtitle: "Create & edit studio portraits or graphics with text prompts",
        group: "Workspaces",
        keywords: "ai studio generate edit image prompt retouch",
        icon: Wand2,
        onSelect: () => {
          onLaunch({ app: "image-studio" });
          onClose();
        },
      },
      {
        id: "qt-pdf-edit",
        label: "Edit PDF Text & Whiteout",
        subtitle: "Type on PDF forms, mask text & add signatures",
        group: "Quick Tools",
        keywords: "edit pdf whiteout form fill text annotate",
        icon: FilePenLine,
        onSelect: () => {
          onLaunch({ app: "pdf", pdfTab: "toolkit", pdfTool: "edit" });
          onClose();
        },
      },
      {
        id: "qt-pdf-merge",
        label: "Merge Multiple PDFs",
        subtitle: "Combine documents into a single PDF offline",
        group: "Quick Tools",
        keywords: "merge combine join pdf files",
        icon: Combine,
        onSelect: () => {
          onLaunch({ app: "pdf", pdfTab: "toolkit", pdfTool: "merge" });
          onClose();
        },
      },
      {
        id: "qt-pdf-split",
        label: "Split / Extract PDF Pages",
        subtitle: "Extract custom page ranges or burst pages",
        group: "Quick Tools",
        keywords: "split extract pages pdf cut",
        icon: Scissors,
        onSelect: () => {
          onLaunch({ app: "pdf", pdfTab: "toolkit", pdfTool: "split" });
          onClose();
        },
      },
      {
        id: "qt-pdf-compress",
        label: "Compress PDF to Target KB",
        subtitle: "Shrink PDF under 200KB / 500KB / 1MB for portals",
        group: "Quick Tools",
        keywords: "compress pdf kb shrink epfo tender portal",
        icon: Minimize2,
        onSelect: () => {
          onLaunch({ app: "pdf", pdfTab: "toolkit", pdfTool: "compress" });
          onClose();
        },
      },
      {
        id: "qt-pdf-sign",
        label: "Verify e-Aadhaar & Lock PDF",
        subtitle: "Green tick digital verification & password unlock/lock",
        group: "Quick Tools",
        keywords: "aadhaar verify signature green tick unlock password lock pdf",
        icon: Lock,
        onSelect: () => {
          onLaunch({ app: "pdf", pdfTab: "sign" });
          onClose();
        },
      },
      {
        id: "qt-doc-scan",
        label: "Multi-Page A4 Document Scanner",
        subtitle: "4-corner flatten, shadow cleanup & Hindi/English OCR",
        group: "Quick Tools",
        keywords: "scan document bill a4 ocr hindi english searchable pdf docx",
        icon: ScanLine,
        onSelect: () => {
          onLaunch({ app: "id-scan", scanMode: "doc-scanner" });
          onClose();
        },
      },
      {
        id: "act-theme",
        label: theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode",
        subtitle: "Change studio interface appearance",
        group: "Studio Actions",
        keywords: "theme dark light mode appearance color",
        icon: theme === "dark" ? Sun : Moon,
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: "act-shortcuts",
        label: "Keyboard Shortcuts Cheatsheet",
        subtitle: "View all operator shortcuts",
        group: "Studio Actions",
        keywords: "keyboard shortcuts hotkeys help",
        icon: Keyboard,
        onSelect: () => {
          onClose();
          onOpenShortcuts();
        },
      }
    );

    return list;
  }, [activeApp, theme, onLaunch, onGoHome, onToggleTheme, onOpenShortcuts, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.subtitle.toLowerCase().includes(q) ||
        a.keywords.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) =>
          filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === "Enter" && filtered[selectedIndex]) {
        e.preventDefault();
        filtered[selectedIndex].onSelect();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, selectedIndex, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-start justify-center pt-[10vh] px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick Tool Switcher"
        className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-zinc-800 flex items-center gap-2.5">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to any tool or action (Passport, Merge PDF, Aadhaar, Compress...)"
            className="flex-1 bg-transparent text-xs sm:text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-zinc-400">
              No matching tool found for "{query}".
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={item.onSelect}
                  className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200"
                      : "text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800/70"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`p-1.5 rounded-lg shrink-0 ${
                        isSelected
                          ? "bg-amber-700 text-white"
                          : "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{item.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400 hidden sm:inline">
                      {item.group}
                    </span>
                    {isSelected && <CornerDownLeft className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-3.5 py-2 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-950/60 flex items-center justify-between text-[10.5px] text-slate-500 dark:text-zinc-400">
          <span>↑↓ Navigate · Enter Open · Esc Close</span>
          <span className="font-mono tabular-nums">Ctrl + K</span>
        </div>
      </div>
    </div>
  );
};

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
  History,
} from "lucide-react";
import type { StudioLaunchTarget } from "./StudioHomeHub";
import { Modal } from "./ui/Modal";
import { listReprintJobs, type LocalReprintJob } from "../utils/draftStorage";
import { formatReprintAgo, formatReprintBytes, printReprintJob } from "../utils/reprintActions";

export interface CommandPaletteAction {
  id: string;
  label: string;
  subtitle: string;
  group: "Recent Reprints" | "Workspaces" | "Quick Tools" | "Studio Actions";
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
  const [recentJobs, setRecentJobs] = useState<LocalReprintJob[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    listReprintJobs()
      .then((jobs) => {
        if (active) setRecentJobs(jobs.slice(0, 3));
      })
      .catch(() => {
        // ignore storage errors
      });
    return () => {
      active = false;
    };
  }, [open]);

  const actions = useMemo<CommandPaletteAction[]>(() => {
    const list: CommandPaletteAction[] = [];

    if (activeApp !== "home") {
      list.push({
        id: "close-tool-home",
        label: "Return to All Tools Home",
        subtitle: "Show main studio hub and recent print jobs",
        group: "Studio Actions",
        keywords: "home dashboard close exit back all tools menu",
        icon: LayoutGrid,
        onSelect: () => {
          onGoHome();
          onClose();
        },
      });
    }

    for (const job of recentJobs) {
      list.push({
        id: `reprint-${job.id}`,
        label: `Print Again: ${job.title}`,
        subtitle: `Opens print preview · ${formatReprintAgo(job.createdAt)} · ${formatReprintBytes(job.sizeBytes)}`,
        group: "Recent Reprints",
        keywords: `reprint print recent ${job.title} ${job.filename} ${job.category}`,
        icon: History,
        onSelect: () => {
          void printReprintJob(job);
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
  }, [activeApp, recentJobs, theme, onLaunch, onGoHome, onToggleTheme, onOpenShortcuts, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.subtitle.toLowerCase().includes(q) ||
        a.keywords.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // Keep active keyboard-selected item scrolled into view
  useEffect(() => {
    if (!open) return;
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const isSearchInput = target === inputRef.current;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) =>
          filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === "Enter" && isSearchInput && filtered[selectedIndex]) {
        e.preventDefault();
        filtered[selectedIndex].onSelect();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, selectedIndex]);

  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Quick Tool Switcher"
      initialFocus={inputRef}
      overlayClassName="items-start justify-center bg-slate-950/60 px-4 pt-[10vh] backdrop-blur-xs"
      panelClassName="studio-enter w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
    >
        <div className="flex items-center gap-2.5 border-b border-slate-100 px-4 py-3 dark:border-zinc-800">
          <Search className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Search tools and shortcuts"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tools, PDF, Passport, Aadhaar..."
            className="min-h-[36px] flex-1 rounded-lg bg-transparent px-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus-visible:ring-offset-1 dark:focus-visible:ring-offset-zinc-900"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="min-h-[36px] cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 sm:h-9 sm:w-9 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div
              role="status"
              aria-live="polite"
              className="py-10 text-center text-xs text-slate-500 dark:text-zinc-400"
            >
              No matching tool found for "{query}".
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === selectedIndex;
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
              const showGroupHeader = item.group !== prevGroup;

              return (
                <React.Fragment key={item.id}>
                  {showGroupHeader && (
                    <div
                      className={`px-3 pb-1 text-[11px] font-semibold text-slate-500 dark:text-zinc-400 ${
                        idx === 0 ? "pt-1" : "mt-2 border-t border-slate-100 pt-2.5 dark:border-zinc-800/80"
                      }`}
                    >
                      {item.group}
                    </div>
                  )}
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={item.onSelect}
                    className={`flex min-h-[44px] sm:min-h-0 w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 sm:py-2 text-left transition-colors ${
                      isSelected
                        ? "bg-amber-50 text-amber-900 dark:bg-amber-950/45 dark:text-amber-200"
                        : "text-slate-700 hover:bg-slate-50 dark:text-zinc-200 dark:hover:bg-zinc-800/70"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className={`shrink-0 rounded-lg p-1.5 transition-colors ${
                          isSelected
                            ? "bg-amber-700 text-white"
                            : "bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">{item.label}</div>
                        <div className="truncate text-[11px] text-slate-500 dark:text-zinc-400">
                          {item.subtitle}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {isSelected && <CornerDownLeft className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />}
                    </div>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="hidden sm:flex items-center justify-between border-t border-slate-100 bg-slate-50/80 px-4 py-2 text-[11px] text-slate-500 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
          <span>↑↓ Navigate · Enter Open · Esc Close</span>
          <span className="font-mono tabular-nums">{filtered.length} commands</span>
        </div>
    </Modal>
  );
};

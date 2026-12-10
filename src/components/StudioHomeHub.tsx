import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  ArrowRight,
  Search,
  Upload,
  Combine,
  Scissors,
  Minimize2,
  Images,
  LayoutGrid,
  Lock,
  FileSignature,
  ScanLine,
  X,
  Printer,
  Wand2,
  CreditCard,
  Image as ImageIcon,
  FileText,
  ShieldCheck,
  HardDrive,
  SlidersHorizontal,
  FilePenLine,
} from "lucide-react";
import type { PdfToolkitTool } from "./PdfToolkit";

import passportCardImg from "../assets/images/card_passport_photo_1795577076785.webp";
import pdfSuiteCardImg from "../assets/images/card_pdf_suite_1795577075873.webp";
import idScannerCardImg from "../assets/images/card_id_scanner_1795577079155.webp";
import imageCompressCardImg from "../assets/images/card_image_compress_1795577081065.webp";
import aiStudioCardImg from "../assets/images/card_ai_studio_1795577079963.webp";

export type StudioLaunchTarget =
  | { app: "passport" }
  | { app: "image-studio" }
  | { app: "compress" }
  | { app: "pdf"; pdfTab: "toolkit" | "sign"; pdfTool?: PdfToolkitTool }
  | { app: "id-scan"; scanMode: "id-card" | "doc-scanner" };

interface StudioHomeHubProps {
  onLaunch: (target: StudioLaunchTarget) => void;
  onQuickDropImage: (file: File) => void;
  onQuickDropPdf: (file: File) => void;
}

type ToolCategory = "all" | "photo" | "pdf" | "id-scan";

interface PrimaryToolCardDef {
  id: string;
  category: Exclude<ToolCategory, "all">;
  title: string;
  hindiTitle: string;
  specLabel: string;
  description: string;
  highlights: string;
  keywords: string;
  target: StudioLaunchTarget;
  imageSrc: string;
  imageAlt: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_TOOL_CARDS: PrimaryToolCardDef[] = [
  {
    id: "passport",
    category: "photo",
    title: "Passport Photo Maker",
    hindiTitle: "पासपोर्ट फोटो व प्रिंट शीट",
    specLabel: "35×45 mm · 300 DPI",
    description:
      "Auto BG removal, 14 backdrops, Name/DOP strip, formal suits & exact A6/A4 print sheets.",
    highlights: "A6/A4 Sheet · 20–50 KB",
    keywords:
      "passport visa photo print sheet dop ssc upsc neet background remove crop 35x45 studio suit",
    target: { app: "passport" },
    imageSrc: passportCardImg,
    imageAlt:
      "Printed glossy 35x45mm passport photo sheet on a clean studio desk beside steel ruler and scissors",
    icon: Printer,
  },
  {
    id: "pdf",
    category: "pdf",
    title: "Complete PDF Suite",
    hindiTitle: "PDF एडिट, मर्ज, स्प्लिट, साइन व लॉक",
    specLabel: "7-in-1 · Edit & OCR",
    description:
      "Edit text & whiteout, merge, split, compress to Govt KB, Hindi/English OCR, lock & verify e-Aadhaar.",
    highlights: "Edit · Merge · 200 KB · Sign",
    keywords:
      "pdf edit text whiteout form fill merge split compress kb epfo tender income tax unlock aadhaar lock password sign rotate organize ocr word",
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "edit" },
    imageSrc: pdfSuiteCardImg,
    imageAlt:
      "Stacked white A4 office documents beside a red archival folder, brass security padlock, and fountain pen",
    icon: FileSignature,
  },
  {
    id: "id-scan",
    category: "id-scan",
    title: "ID Card & Doc Scanner",
    hindiTitle: "आधार / पैन CR80 व डॉक्यूमेंट स्कैनर",
    specLabel: "CR80 · 85.6×54 mm",
    description:
      "4-corner auto edge flatten for Aadhaar, PAN & PVC batch sheets plus multi-page A4 document scans.",
    highlights: "CR80 PVC · Mask · A4 Scan",
    keywords:
      "aadhaar pan voter id driving license card cr80 pvc front back a4 print scanner document bill mask",
    target: { app: "id-scan", scanMode: "id-card" },
    imageSrc: idScannerCardImg,
    imageAlt:
      "Front and back PVC smart ID cards aligned on an A4 millimeter cutting mat beside a smartphone scanner",
    icon: CreditCard,
  },
  {
    id: "compress",
    category: "photo",
    title: "Image Compressor",
    hindiTitle: "फोटो साइज MB से KB करें",
    specLabel: "MB → Exact KB",
    description:
      "Shrink heavy photos to exact 20 KB, 50 KB or 200 KB targets with split-view check & batch ZIP.",
    highlights: "Exact KB · Batch ZIP · EXIF",
    keywords:
      "image compress reduce size mb to kb 20kb 50kb 100kb photo resize batch exif squoosh",
    target: { app: "compress" },
    imageSrc: imageCompressCardImg,
    imageAlt:
      "Crisp printed landscape photo beside a precision camera aperture ring and high-speed storage card",
    icon: Minimize2,
  },
  {
    id: "image-studio",
    category: "photo",
    title: "AI Image Studio",
    hindiTitle: "फोटो लाइटिंग व स्टूडियो सुधार",
    specLabel: "Studio Retouch",
    description:
      "Balance portrait lighting, clean uneven shadows, sharpen clarity & hand off straight to Passport Studio.",
    highlights: "Lighting · Retouch · Handoff",
    keywords:
      "ai image studio photo enhance lighting retouch edit portrait clarity softbox",
    target: { app: "image-studio" },
    imageSrc: aiStudioCardImg,
    imageAlt:
      "Portrait photography desk with mirrorless camera, warm softbox key light, and framed studio portrait",
    icon: Wand2,
  },
];

interface QuickTaskDef {
  id: string;
  category: Exclude<ToolCategory, "all">;
  label: string;
  sub: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  target: StudioLaunchTarget;
}

const QUICK_OFFICE_TASKS: QuickTaskDef[] = [
  {
    id: "q-edit-pdf",
    category: "pdf",
    label: "Edit Any PDF",
    sub: "Text, whiteout, highlight & forms",
    keywords: "edit pdf text rewrite whiteout redact highlight form tick image",
    icon: FilePenLine,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "edit" },
  },
  {
    id: "q-merge",
    category: "pdf",
    label: "Merge PDFs",
    sub: "Combine multiple files into 1 PDF",
    keywords: "merge combine join pdf",
    icon: Combine,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "merge" },
  },
  {
    id: "q-split",
    category: "pdf",
    label: "Split / Extract Pages",
    sub: "Exact page ranges or ZIP burst",
    keywords: "split extract range pages pdf",
    icon: Scissors,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "split" },
  },
  {
    id: "q-compress-pdf",
    category: "pdf",
    label: "Compress PDF to KB",
    sub: "100 KB / 200 KB / 1 MB limits",
    keywords: "compress shrink pdf kb mb epfo scholarship tender",
    icon: Minimize2,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "compress" },
  },
  {
    id: "q-img-pdf",
    category: "pdf",
    label: "Images ↔ A4 PDF",
    sub: "Bills to PDF or PDF to JPG",
    keywords: "images jpg png to pdf convert extract",
    icon: Images,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "convert" },
  },
  {
    id: "q-organize",
    category: "pdf",
    label: "Rotate & Reorder",
    sub: "Fix upside-down scans & delete",
    keywords: "organize rotate delete reorder pages pdf",
    icon: LayoutGrid,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "organize" },
  },
  {
    id: "q-lock-unlock",
    category: "pdf",
    label: "Lock / Unlock PDF",
    sub: "AES-256 or unlock Aadhaar PDF",
    keywords: "password lock protect unlock decrypt aadhaar bank salary slip pdf",
    icon: Lock,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "security" },
  },
  {
    id: "q-sign-verify",
    category: "pdf",
    label: "Sign & Verify e-Aadhaar",
    sub: "Green-tick verify & PVC crop",
    keywords: "sign verify signature green tick aadhaar pvc annotate stamp",
    icon: FileSignature,
    target: { app: "pdf", pdfTab: "sign" },
  },
  {
    id: "q-id-cr80",
    category: "id-scan",
    label: "Aadhaar / PAN CR80",
    sub: "Front + Back PVC sheet & masking",
    keywords: "aadhaar pan voter driving license pvc cr80 front back mask id card",
    icon: CreditCard,
    target: { app: "id-scan", scanMode: "id-card" },
  },
  {
    id: "q-doc-scanner",
    category: "id-scan",
    label: "Document Scanner",
    sub: "4-corner flatten bills to A4 PDF",
    keywords: "document scanner mobile camera bill form perspective flatten a4",
    icon: ScanLine,
    target: { app: "id-scan", scanMode: "doc-scanner" },
  },
];

const CATEGORY_TABS: Array<{ id: ToolCategory; label: string }> = [
  { id: "all", label: "All Tools" },
  { id: "photo", label: "Photos & Print" },
  { id: "pdf", label: "PDF Suite" },
  { id: "id-scan", label: "ID & Scanner" },
];

interface WorkspaceCardProps {
  card: PrimaryToolCardDef;
  onLaunch: (target: StudioLaunchTarget) => void;
}

const WorkspaceCard: React.FC<WorkspaceCardProps> = ({ card, onLaunch }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const Icon = card.icon;

  return (
    <button
      type="button"
      onClick={() => onLaunch(card.target)}
      className="group text-left bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 hover:border-amber-500/80 dark:hover:border-amber-500/80 rounded-xl overflow-hidden transition-all duration-150 hover:-translate-y-0.5 flex flex-col cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
    >
      {/* Compact Real Studio Photography Header */}
      <div className="relative w-full h-28 overflow-hidden border-b border-slate-100 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-950 shrink-0">
        {!imgFailed ? (
          <img
            src={card.imageSrc}
            alt={card.imageAlt}
            referrerPolicy="no-referrer"
            loading="eager"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-center group-hover:scale-[1.04] transition-transform duration-300 ease-out"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-slate-100 to-slate-200/80 dark:from-zinc-900 dark:to-zinc-950 text-slate-500 dark:text-zinc-400">
            <Icon className="w-6 h-6 text-amber-600 dark:text-amber-400" />
            <span className="text-[11px] font-semibold">{card.title}</span>
          </div>
        )}

        {/* Measured Bottom Contrast Scrim */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent pointer-events-none"
        />

        {/* Workspace Emblem + Technical Spec */}
        <div className="absolute inset-x-2.5 bottom-2 flex items-center gap-2 pointer-events-none">
          <div className="w-6 h-6 rounded-md bg-white/95 dark:bg-zinc-900/95 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Icon className="w-3.5 h-3.5 stroke-[2.2]" />
          </div>
          <span className="text-[11px] font-mono font-semibold tabular-nums text-white tracking-tight truncate">
            {card.specLabel}
          </span>
        </div>
      </div>

      {/* Compact Card Body */}
      <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
        <div className="space-y-1">
          <div className="flex items-start justify-between gap-1.5">
            <div className="min-w-0">
              <h4 className="text-[13px] font-bold text-slate-900 dark:text-white leading-tight truncate group-hover:text-amber-700 dark:group-hover:text-amber-400 transition-colors">
                {card.title}
              </h4>
              <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                {card.hindiTitle}
              </p>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-amber-600 dark:group-hover:text-amber-400 group-hover:translate-x-0.5 transition-all shrink-0 mt-0.5" />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-zinc-400 leading-snug line-clamp-2">
            {card.description}
          </p>
        </div>

        {/* Unboxed Metadata Footer */}
        <div className="pt-2 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-zinc-400 truncate">
            {card.highlights}
          </span>
          <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
            Open
          </span>
        </div>
      </div>
    </button>
  );
};

export const StudioHomeHub: React.FC<StudioHomeHubProps> = ({
  onLaunch,
  onQuickDropImage,
  onQuickDropPdf,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<ToolCategory>("all");
  const [isDraggingQuick, setIsDraggingQuick] = useState(false);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Quick "/" keyboard focus for power users
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredCards = useMemo(() => {
    return PRIMARY_TOOL_CARDS.filter((c) => {
      const matchesCat = activeCategory === "all" || c.category === activeCategory;
      if (!matchesCat) return false;
      if (!normalizedQuery) return true;
      return (
        c.title.toLowerCase().includes(normalizedQuery) ||
        c.hindiTitle.toLowerCase().includes(normalizedQuery) ||
        c.description.toLowerCase().includes(normalizedQuery) ||
        c.highlights.toLowerCase().includes(normalizedQuery) ||
        c.keywords.includes(normalizedQuery)
      );
    });
  }, [activeCategory, normalizedQuery]);

  const filteredShortcuts = useMemo(() => {
    return QUICK_OFFICE_TASKS.filter((t) => {
      const matchesCat = activeCategory === "all" || t.category === activeCategory;
      if (!matchesCat) return false;
      if (!normalizedQuery) return true;
      return (
        t.label.toLowerCase().includes(normalizedQuery) ||
        t.sub.toLowerCase().includes(normalizedQuery) ||
        t.keywords.includes(normalizedQuery)
      );
    });
  }, [activeCategory, normalizedQuery]);

  const handleUniversalFile = (file: File | null | undefined) => {
    if (!file) return;
    setDropNotice(null);
    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      onQuickDropPdf(file);
    } else if (file.type.startsWith("image/")) {
      onQuickDropImage(file);
    } else {
      setDropNotice("Please choose an image (JPG, PNG, WebP) or a PDF document.");
    }
  };

  const resetFilters = () => {
    setSearchQuery("");
    setActiveCategory("all");
  };

  return (
    <div className="w-full max-w-[1400px] mx-auto space-y-4">
      {/* 1. COMPACT COMMAND BAR: TITLE + INLINE QUICK DROP + SEARCH & TABS */}
      <section className="space-y-2.5 pb-3.5 border-b border-slate-200 dark:border-zinc-800">
        {/* Row 1: Studio Title on Left, Compact Instant File Drop Bar on Right */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight">
              Photo, PDF &amp; ID Print Studio
            </h2>
            <p className="text-[11px] sm:text-xs font-medium text-amber-700 dark:text-amber-400 mt-0.5">
              100% On-Device Private · Zero Watermarks · 300 DPI Print &amp; Govt KB Ready
            </p>
          </div>

          {/* Sleek Compact Universal File Drop Strip */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingQuick(true);
            }}
            onDragLeave={() => setIsDraggingQuick(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingQuick(false);
              handleUniversalFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-xl border border-dashed px-3 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 transition-colors ${
              isDraggingQuick
                ? "border-amber-500 bg-amber-50/70 dark:bg-amber-950/30"
                : "border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900/70 hover:border-amber-500/70"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Upload className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-zinc-100 leading-tight whitespace-nowrap">
                  Drop Photo or PDF
                </div>
                <div className="text-[10px] text-slate-500 dark:text-zinc-400 leading-tight hidden sm:block whitespace-nowrap">
                  Auto-routes to Passport or PDF Sign
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <label className="py-1.5 px-3 rounded-lg bg-amber-700 hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0">
                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                <span>Open Photo</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    handleUniversalFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
              </label>
              <label className="py-1.5 px-3 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-900 dark:text-zinc-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0">
                <FileText className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>Open PDF</span>
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={(e) => {
                    handleUniversalFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>

        {dropNotice && (
          <p className="text-xs font-medium text-red-600 dark:text-red-400">
            {dropNotice}
          </p>
        )}

        {/* Row 2: Live Search + Category Filter Tabs on a Single Compact Line */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 max-w-md">
            <label className="sr-only" htmlFor="studio-tool-search">
              Search studio tools
            </label>
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              id="studio-tool-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tools: Aadhaar, 200 KB, Merge, OCR, Passport..."
              className="w-full pl-8 pr-14 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 transition-all"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <span
                aria-hidden="true"
                className="hidden sm:inline-block absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono text-slate-500 dark:text-zinc-400 pointer-events-none"
              >
                Press /
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 overflow-x-auto">
            <div
              role="tablist"
              aria-label="Filter tools by category"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800"
            >
              {CATEGORY_TABS.map((tab) => {
                const active = activeCategory === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveCategory(tab.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            {(activeCategory !== "all" || normalizedQuery) && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline px-1.5 py-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 2. ALL 5 CORE STUDIO WORKSPACES — SINGLE 5-COLUMN DESKTOP ROW */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">
              Core Studio Workspaces
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-zinc-400 truncate hidden sm:inline">
              All 5 main workspaces in one view
            </span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono tabular-nums whitespace-nowrap shrink-0">
            {filteredCards.length} of {PRIMARY_TOOL_CARDS.length}
          </span>
        </div>

        {filteredCards.length === 0 ? (
          <div className="p-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-center space-y-2">
            <p className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
              No main workspaces match &ldquo;{searchQuery}&rdquo;
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              Show All Workspaces
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            {filteredCards.map((card) => (
              <WorkspaceCard key={card.id} card={card} onLaunch={onLaunch} />
            ))}
          </div>
        )}
      </section>

      {/* 3. DIRECT 1-CLICK OFFICE TASKS — BALANCED 5×2 COMPACT GRID */}
      {filteredShortcuts.length > 0 && (
        <section className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2 min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">
                Direct 1-Click Office Tasks
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-zinc-400 truncate hidden sm:inline">
                Jump straight to exact PDF, Aadhaar &amp; scanner tools
              </span>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono tabular-nums whitespace-nowrap shrink-0">
              {filteredShortcuts.length} tools
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {filteredShortcuts.map((task) => {
              const Icon = task.icon;
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onLaunch(task.target)}
                  className="group px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500/80 dark:hover:border-amber-500/80 text-left flex items-center gap-2.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                >
                  <div className="p-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 text-amber-600 dark:text-amber-400 group-hover:bg-amber-600 group-hover:text-white transition-colors shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 dark:text-zinc-100 truncate leading-tight">
                      {task.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5 leading-tight">
                      {task.sub}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. SLIM SINGLE-ROW PRIVACY & SPEC FOOTER */}
      <footer className="pt-2.5 border-t border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            <strong className="font-semibold text-slate-700 dark:text-zinc-200">
              100% Browser-Local Privacy:
            </strong>{" "}
            Files never leave your device
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            <strong className="font-semibold text-slate-700 dark:text-zinc-200">
              Exact 300 DPI &amp; Govt KB:
            </strong>{" "}
            35×45 mm, CR80 PVC &amp; 20–200 KB uploads
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <HardDrive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            <strong className="font-semibold text-slate-700 dark:text-zinc-200">
              Offline Ready:
            </strong>{" "}
            Zero watermarks &amp; unlimited daily tasks
          </span>
        </div>
      </footer>
    </div>
  );
};

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Combine,
  CreditCard,
  FileSignature,
  FileText,
  History,
  Images,
  LayoutGrid,
  Lock,
  Minimize2,
  Plus,
  Printer,
  ScanLine,
  Scissors,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
} from "lucide-react";
import type { PdfToolkitTool } from "./PdfToolkit";
import {
  LocalReprintJob,
  listReprintJobs,
  REPRINT_SYNC_EVENT,
} from "../utils/draftStorage";
import {
  formatReprintAgo,
  formatReprintBytes,
  printReprintJob,
} from "../utils/reprintActions";
import { renderPdfFirstPageThumbnail } from "../utils/pdfThumbnail";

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

interface PrimaryToolCardDef {
  id: string;
  title: string;
  description: string;
  specLabel: string;
  target: StudioLaunchTarget;
  imageSrc: string;
  imageAlt: string;
  icon: React.ComponentType<{ className?: string }>;
  featured?: boolean;
}

const PRIMARY_TOOL_CARDS: PrimaryToolCardDef[] = [
  {
    id: "passport",
    title: "Passport Photo Maker",
    description:
      "Crop, auto-remove background and print crisp 300 DPI passport sheets.",
    specLabel: "35×45 mm · 300 DPI",
    target: { app: "passport" },
    imageSrc: passportCardImg,
    imageAlt:
      "Printed glossy 35x45mm passport photo sheet on a studio desk beside a steel ruler",
    icon: Printer,
    featured: true,
  },
  {
    id: "pdf",
    title: "Complete PDF Suite",
    description:
      "Edit, merge, split, compress, sign and lock PDFs fully offline.",
    specLabel: "7-in-1 PDF studio",
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "edit" },
    imageSrc: pdfSuiteCardImg,
    imageAlt:
      "Stacked white A4 office documents beside a folder, padlock and fountain pen",
    icon: FileSignature,
  },
  {
    id: "id-scan",
    title: "ID Card & Doc Scanner",
    description:
      "Aadhaar / PAN CR80 PVC sheets plus 4-corner multi-page scans.",
    specLabel: "CR80 · 85.6×54 mm",
    target: { app: "id-scan", scanMode: "id-card" },
    imageSrc: idScannerCardImg,
    imageAlt:
      "Front and back PVC ID cards aligned on a millimetre cutting mat beside a phone scanner",
    icon: CreditCard,
  },
  {
    id: "compress",
    title: "Image Compressor",
    description:
      "Shrink photos to exact Government KB limits with a live quality check.",
    specLabel: "MB → exact KB",
    target: { app: "compress" },
    imageSrc: imageCompressCardImg,
    imageAlt:
      "Printed landscape photo beside a precision camera aperture ring and storage card",
    icon: Minimize2,
  },
  {
    id: "image-studio",
    title: "AI Image Studio",
    description:
      "Studio-grade lighting, retouch and portrait clean-up in seconds.",
    specLabel: "Retouch · Relight",
    target: { app: "image-studio" },
    imageSrc: aiStudioCardImg,
    imageAlt:
      "Portrait photography desk with mirrorless camera, warm softbox light and framed portrait",
    icon: Wand2,
  },
];

interface QuickTaskDef {
  id: string;
  label: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  target: StudioLaunchTarget;
  fast?: boolean;
}

const QUICK_OFFICE_TASKS: QuickTaskDef[] = [
  {
    id: "q-id-cr80",
    label: "Aadhaar / PAN CR80",
    sub: "Front + back PVC sheet",
    icon: CreditCard,
    target: { app: "id-scan", scanMode: "id-card" },
    fast: true,
  },
  {
    id: "q-merge",
    label: "Merge PDFs",
    sub: "Combine files into one",
    icon: Combine,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "merge" },
  },
  {
    id: "q-compress-pdf",
    label: "Compress PDF to KB",
    sub: "100 KB / 200 KB / 1 MB",
    icon: Minimize2,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "compress" },
  },
  {
    id: "q-sign-verify",
    label: "Sign & Verify e-Aadhaar",
    sub: "Green-tick verify & PVC",
    icon: FileSignature,
    target: { app: "pdf", pdfTab: "sign" },
  },
  {
    id: "q-doc-scanner",
    label: "Document Scanner",
    sub: "Flatten bills to A4 PDF",
    icon: ScanLine,
    target: { app: "id-scan", scanMode: "doc-scanner" },
  },
  {
    id: "q-edit-pdf",
    label: "Edit Any PDF",
    sub: "Text, whiteout & forms",
    icon: FileSignature,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "edit" },
  },
  {
    id: "q-split",
    label: "Split / Extract Pages",
    sub: "Exact ranges or ZIP burst",
    icon: Scissors,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "split" },
  },
  {
    id: "q-img-pdf",
    label: "Images to A4 PDF",
    sub: "Bills & photos to PDF",
    icon: Images,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "convert" },
  },
  {
    id: "q-lock-unlock",
    label: "Lock / Unlock PDF",
    sub: "AES-256 & Aadhaar unlock",
    icon: Lock,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "security" },
  },
  {
    id: "q-organize",
    label: "Rotate & Reorder",
    sub: "Fix scans & delete pages",
    icon: LayoutGrid,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "organize" },
  },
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
      aria-label={`Open ${card.title}`}
      className={`group flex w-full cursor-pointer flex-col overflow-hidden rounded-2xl border bg-white text-left transition-all duration-200 hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 dark:bg-zinc-900 ${
        card.featured
          ? "border-orange-400/90 ring-1 ring-orange-500/25 shadow-[0_22px_55px_-28px_rgba(234,88,12,0.75)] dark:border-orange-500/70 dark:ring-orange-500/20 dark:shadow-[0_22px_55px_-28px_rgba(249,115,22,0.5)]"
          : "border-slate-200/90 shadow-[0_10px_30px_-24px_rgba(15,23,42,0.5)] hover:border-orange-300/90 dark:border-zinc-800 dark:hover:border-orange-500/50"
      }`}
    >
      <div className="relative h-36 w-full shrink-0 overflow-hidden bg-zinc-900 xl:h-[148px]">
        {!imgFailed ? (
          <img
            src={card.imageSrc}
            alt={card.imageAlt}
            referrerPolicy="no-referrer"
            loading="eager"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-[1.055]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-zinc-800 to-zinc-950 text-zinc-300">
            <Icon className="h-6 w-6 text-orange-400" />
            <span className="text-[11px] font-semibold">{card.title}</span>
          </div>
        )}

        {/* Rich dark scrim keeps overlaid labels legible on every artwork. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-zinc-950/85 via-zinc-950/15 to-transparent"
        />

        {card.featured && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-orange-600 px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-white shadow-lg shadow-orange-950/30">
            <Sparkles className="h-3 w-3" />
            MOST USED • 1-CLICK
          </span>
        )}

        <div className="pointer-events-none absolute inset-x-3 bottom-2.5 flex items-center gap-2 text-white">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-white/15 backdrop-blur-md">
            <Icon className="h-3.5 w-3.5" />
          </span>
          <span className="truncate font-mono text-[10.5px] font-semibold tracking-tight text-white/90">
            {card.specLabel}
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <h3 className="text-[14.5px] font-extrabold leading-tight tracking-tight text-slate-900 transition-colors group-hover:text-orange-700 dark:text-white dark:group-hover:text-orange-300">
          {card.title}
        </h3>
        <p className="mt-1.5 line-clamp-2 min-h-[34px] text-[11.5px] leading-relaxed text-slate-500 dark:text-zinc-400">
          {card.description}
        </p>

        <div className="mt-auto flex items-center justify-between gap-2 pt-3.5">
          <span className="text-[11.5px] font-bold text-orange-700 dark:text-orange-300">
            Open Workspace
          </span>
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-orange-50 text-orange-700 transition-all duration-200 group-hover:bg-orange-600 group-hover:text-white dark:bg-orange-950/50 dark:text-orange-300 dark:group-hover:bg-orange-500 dark:group-hover:text-white">
            <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>
    </button>
  );
};

function recentJobCategoryLabel(job: LocalReprintJob): string {
  if (job.category === "passport-sheet") return "Passport sheet";
  if (job.category === "pvc-sheet") return "PVC / ID sheet";
  return "Scanned PDF";
}

const RecentJobCard: React.FC<{
  job: LocalReprintJob;
  onReprint: (job: LocalReprintJob) => void;
}> = ({ job, onReprint }) => {
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const isImage = job.mimeType.startsWith("image/");
  const isPdf = job.mimeType === "application/pdf";

  useEffect(() => {
    let cancelled = false;

    if (isImage) {
      const url = URL.createObjectURL(job.blob);
      setThumbnailUrl(url);
      return () => {
        cancelled = true;
        URL.revokeObjectURL(url);
      };
    }

    if (isPdf) {
      setThumbnailUrl(null);
      void renderPdfFirstPageThumbnail(job.blob)
        .then((url) => {
          if (!cancelled && url) setThumbnailUrl(url);
        })
        .catch(() => {
          // Keep the labelled paper fallback if this PDF cannot be previewed.
        });
      return () => {
        cancelled = true;
      };
    }

    setThumbnailUrl(null);
    return () => {
      cancelled = true;
    };
  }, [isImage, isPdf, job.id, job.blob]);

  return (
    <article className="group flex min-w-0 gap-3 rounded-2xl border border-slate-200/90 bg-white p-3.5 transition-colors hover:border-orange-300/80 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-orange-500/40">
      <div className="relative flex h-[62px] w-[54px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50 dark:border-zinc-700/80 dark:bg-zinc-950">
        {thumbnailUrl ? (
          <img
            src={thumbnailUrl}
            alt=""
            className={
              isPdf
                ? "h-full w-full bg-white object-contain p-0.5"
                : "h-full w-full object-cover"
            }
          />
        ) : (
          <>
            <div className="absolute inset-0 bg-gradient-to-br from-orange-500/15 via-transparent to-amber-300/10 dark:from-orange-500/20 dark:to-amber-400/10" />
            <FileText className="relative h-5 w-5 text-orange-600 dark:text-orange-400" />
          </>
        )}
        {isPdf && (
          <span className="absolute bottom-1 right-1 rounded bg-orange-600 px-1 py-px text-[7px] font-extrabold tracking-wide text-white">
            PDF
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3
            className="truncate text-[12px] font-bold text-slate-900 dark:text-zinc-100"
            title={job.title}
          >
            {job.title}
          </h3>
          <span className="inline-flex shrink-0 items-center gap-1 text-[9.5px] font-bold text-emerald-700 dark:text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Print-ready
          </span>
        </div>

        <p className="mt-1 truncate text-[10.5px] text-slate-500 dark:text-zinc-400">
          {formatReprintAgo(job.createdAt)} · {formatReprintBytes(job.sizeBytes)} ·{" "}
          {recentJobCategoryLabel(job)}
        </p>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <span className="truncate font-mono text-[9px] text-slate-400 dark:text-zinc-500">
            {job.filename}
          </span>
          <button
            type="button"
            onClick={() => onReprint(job)}
            title={`Reprint ${job.filename}`}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-orange-600 px-2 py-1 text-[10px] font-bold text-white transition-colors hover:bg-orange-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            <Printer className="h-3 w-3" />
            Reprint
          </button>
        </div>
      </div>
    </article>
  );
};

const QUICK_STATS = [
  "No uploads",
  "No watermarks",
  "Works offline",
];

export const StudioHomeHub: React.FC<StudioHomeHubProps> = ({
  onLaunch,
  onQuickDropImage,
  onQuickDropPdf,
}) => {
  const [isDraggingQuick, setIsDraggingQuick] = useState(false);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const [recentJobs, setRecentJobs] = useState<LocalReprintJob[]>([]);
  const [recentLoaded, setRecentLoaded] = useState(false);
  const [, setMinuteTick] = useState(0);
  const dragDepthRef = useRef(0);

  const handleUniversalFile = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      setDropNotice(null);
      const isPdf =
        file.type === "application/pdf" ||
        file.name.toLowerCase().endsWith(".pdf");
      const isImage =
        file.type.startsWith("image/") ||
        /\.(jpe?g|png|webp|bmp|gif|heic|heif)$/i.test(file.name);

      if (isPdf) {
        onQuickDropPdf(file);
      } else if (isImage) {
        onQuickDropImage(file);
      } else {
        setDropNotice("Please choose an image (JPG, PNG, WebP) or a PDF document.");
      }
    },
    [onQuickDropImage, onQuickDropPdf]
  );

  // Global Home paste: a copied photo opens Crop & Ready, a copied PDF opens
  // the Complete PDF Suite. Typing fields keep their normal paste behaviour.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const clipboard = event.clipboardData;
      if (!clipboard) return;

      let file =
        Array.from(clipboard.files).find(
          (candidate) =>
            candidate.type.startsWith("image/") ||
            candidate.type === "application/pdf" ||
            /\.(jpe?g|png|webp|pdf)$/i.test(candidate.name)
        ) || null;

      if (!file) {
        for (const item of Array.from(clipboard.items)) {
          if (item.kind !== "file") continue;
          if (!item.type.startsWith("image/") && item.type !== "application/pdf") {
            continue;
          }
          const candidate = item.getAsFile();
          if (candidate) {
            file = candidate;
            break;
          }
        }
      }

      if (!file) return;
      event.preventDefault();
      handleUniversalFile(file);
    };

    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleUniversalFile]);

  const refreshRecentJobs = useCallback(async () => {
    const jobs = await listReprintJobs();
    setRecentJobs(jobs.slice(0, 4));
    setRecentLoaded(true);
  }, []);

  useEffect(() => {
    void refreshRecentJobs();
    window.addEventListener(REPRINT_SYNC_EVENT, refreshRecentJobs);
    return () =>
      window.removeEventListener(REPRINT_SYNC_EVENT, refreshRecentJobs);
  }, [refreshRecentJobs]);

  useEffect(() => {
    const timer = window.setInterval(() => setMinuteTick((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-8 pb-1 sm:space-y-9">
      {/* HERO: studio identity + universal photo/PDF intake */}
      <section className="relative overflow-hidden rounded-3xl border border-orange-200/80 bg-gradient-to-br from-orange-50 via-white to-amber-50/40 shadow-[0_24px_80px_-55px_rgba(194,65,12,0.7)] dark:border-orange-950/70 dark:from-zinc-900 dark:via-zinc-900 dark:to-orange-950/25 dark:shadow-[0_28px_90px_-50px_rgba(0,0,0,0.9)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full bg-orange-300/20 blur-3xl dark:bg-orange-600/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 left-1/3 h-72 w-72 rounded-full bg-amber-200/25 blur-3xl dark:bg-amber-500/5"
        />

        <div className="relative grid items-center gap-6 px-5 py-6 sm:px-8 sm:py-8 lg:grid-cols-[minmax(0,1.08fr)_minmax(340px,0.92fr)] lg:gap-10 lg:px-10 lg:py-9">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-orange-200/90 bg-white/80 px-3 py-1 text-[10px] font-bold text-orange-700 shadow-xs backdrop-blur-sm dark:border-orange-900/70 dark:bg-zinc-950/50 dark:text-orange-300">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              100% On-Device Private • 300 DPI Print &amp; Govt KB Ready
            </div>

            <h1 className="mt-3.5 max-w-[720px] text-[30px] font-black leading-[1.05] tracking-[-0.035em] text-slate-950 sm:text-[38px] xl:text-[44px] dark:text-white">
              Sunil Xerox{" "}
              <span className="block text-slate-800 dark:text-zinc-100">
                — Photo, PDF &amp; ID Print Studio
              </span>
            </h1>

            <p className="mt-3 max-w-xl text-[12.5px] leading-relaxed text-slate-600 sm:text-[13.5px] dark:text-zinc-400">
              Finished passport sheets, clean PDFs and print-ready PVC cards —
              without uploading a single customer file.
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
              {QUICK_STATS.map((stat) => (
                <span
                  key={stat}
                  className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-500 dark:text-zinc-400"
                >
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  {stat}
                </span>
              ))}
            </div>
          </div>

          <div
            onDragEnter={(e) => {
              e.preventDefault();
              dragDepthRef.current += 1;
              setIsDraggingQuick(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingQuick(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) setIsDraggingQuick(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              dragDepthRef.current = 0;
              setIsDraggingQuick(false);
              handleUniversalFile(e.dataTransfer.files?.[0]);
            }}
            className={`relative rounded-2xl border-2 border-dashed p-5 text-center transition-all sm:p-6 ${
              isDraggingQuick
                ? "border-orange-500 bg-orange-100/80 shadow-[0_0_0_4px_rgba(249,115,22,0.12)] dark:border-orange-400 dark:bg-orange-950/35"
                : "border-orange-300/90 bg-white/70 hover:border-orange-400 hover:bg-white dark:border-orange-800/80 dark:bg-zinc-950/35 dark:hover:border-orange-600 dark:hover:bg-zinc-950/55"
            }`}
          >
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-orange-100 text-orange-700 shadow-inner dark:bg-orange-950/70 dark:text-orange-300">
              <Upload className="h-5 w-5" />
            </div>

            <p className="mt-3 text-[13px] font-extrabold text-slate-900 sm:text-[14px] dark:text-zinc-100">
              Drop Photo / PDF or Paste (Ctrl+V)
            </p>
            <p className="mt-1 text-[10.5px] text-slate-500 dark:text-zinc-400">
              JPG, PNG, WebP or PDF · auto-routes to the right studio
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white shadow-sm shadow-orange-900/15 transition-colors hover:bg-orange-500 focus-within:ring-2 focus-within:ring-orange-500 focus-within:ring-offset-2 dark:focus-within:ring-offset-zinc-900">
                <Plus className="h-3.5 w-3.5 shrink-0" />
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

              <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-zinc-800 focus-within:ring-2 focus-within:ring-zinc-500 focus-within:ring-offset-2 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:focus-within:ring-offset-zinc-900">
                <FileText className="h-3.5 w-3.5 shrink-0 text-orange-300" />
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

            <p className="mt-2.5 text-[9px] font-medium tracking-wide text-slate-400 dark:text-zinc-500">
              Clipboard image opens at 1. Crop &amp; Ready
            </p>

            {dropNotice && (
              <p className="mt-2 text-[10.5px] font-semibold text-red-600 dark:text-red-400">
                {dropNotice}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* FIVE PRIMARY WORKSPACES */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-orange-700 dark:text-orange-400">
              Studio workspaces
            </p>
            <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-950 sm:text-[22px] dark:text-white">
              Everything you print, in one place
            </h2>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            5 workspaces · all offline
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
          {PRIMARY_TOOL_CARDS.map((card) => (
            <WorkspaceCard key={card.id} card={card} onLaunch={onLaunch} />
          ))}
        </div>
      </section>

      {/* DIRECT OFFICE TASKS: 5 x 2 */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-orange-700 dark:text-orange-400">
              Counter shortcuts
            </p>
            <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-950 sm:text-[22px] dark:text-white">
              Direct 1-click office tasks
            </h2>
          </div>
          <span className="text-[10.5px] font-medium text-slate-500 dark:text-zinc-400">
            Jump straight into the exact tool
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
          {QUICK_OFFICE_TASKS.map((task) => {
            const Icon = task.icon;
            return (
              <button
                key={task.id}
                type="button"
                onClick={() => onLaunch(task.target)}
                className={`group flex min-w-0 items-center gap-2.5 rounded-xl border p-3 text-left transition-all hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                  task.fast
                    ? "border-orange-400/90 bg-orange-50/75 shadow-[0_10px_28px_-22px_rgba(234,88,12,0.8)] hover:border-orange-500 dark:border-orange-600/70 dark:bg-orange-950/25 dark:hover:border-orange-400"
                    : "border-slate-200/90 bg-white hover:border-orange-300/90 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-orange-500/40"
                }`}
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
                    task.fast
                      ? "bg-orange-600 text-white"
                      : "bg-slate-100 text-orange-700 group-hover:bg-orange-600 group-hover:text-white dark:bg-zinc-800 dark:text-orange-300 dark:group-hover:bg-orange-500"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[11.5px] font-bold leading-tight text-slate-900 dark:text-zinc-100">
                      {task.label}
                    </span>
                    {task.fast && (
                      <span className="shrink-0 rounded-full bg-orange-600 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wide text-white">
                        Fast
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-[9.5px] leading-tight text-slate-500 dark:text-zinc-400">
                    {task.sub}
                  </span>
                </span>

                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-orange-600 dark:text-zinc-600 dark:group-hover:text-orange-400" />
              </button>
            );
          })}
        </div>
      </section>

      {/* RECENT JOBS: live from IndexedDB, latest four only */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-orange-700 dark:text-orange-400">
              Saved on this computer
            </p>
            <h2 className="mt-1 flex items-center gap-2 text-xl font-extrabold tracking-tight text-slate-950 sm:text-[22px] dark:text-white">
              <History className="h-4.5 w-4.5 text-orange-600 dark:text-orange-400" />
              Recent Jobs &amp; Quick Reprints
            </h2>
          </div>
          <span className="text-[10.5px] font-medium text-slate-500 dark:text-zinc-400">
            Last 4 print / PDF exports
          </span>
        </div>

        {!recentLoaded ? (
          <div className="h-[86px] rounded-2xl border border-slate-200/70 bg-white/40 dark:border-zinc-800 dark:bg-zinc-900/30" />
        ) : recentJobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/60 px-5 py-7 text-center dark:border-zinc-700 dark:bg-zinc-900/40">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-zinc-800 dark:text-zinc-500">
              <History className="h-4.5 w-4.5" />
            </span>
            <p className="mt-2.5 max-w-xl text-[12px] font-semibold text-slate-600 dark:text-zinc-300">
              No recent prints yet — your printed sheets and ID cards will appear
              here for 1-click reprint
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            {recentJobs.map((job) => (
              <RecentJobCard key={job.id} job={job} onReprint={printReprintJob} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

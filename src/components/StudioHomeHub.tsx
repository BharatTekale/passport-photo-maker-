import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Combine,
  CreditCard,
  Download,
  FileSignature,
  FileText,
  History,
  Images,
  Lock,
  Minimize2,
  Plus,
  Printer,
  ScanLine,
  Scissors,
  ShieldCheck,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import type { PdfToolkitTool } from "./PdfToolkit";
import {
  AadhaarPanColorIcon,
  CompressColorIcon,
  DocScanColorIcon,
  PassportColorIcon,
  PdfColorIcon,
} from "./HeroColorIcons";
import {
  LocalReprintJob,
  MAX_REPRINT_JOBS,
  listReprintJobs,
  deleteReprintJob,
  clearAllReprintJobs,
  REPRINT_SYNC_EVENT,
  DRAFT_WIPE_EVENT,
} from "../utils/draftStorage";
import {
  formatReprintAgo,
  formatReprintBytes,
  printReprintJob,
} from "../utils/reprintActions";
import { renderPdfFirstPageThumbnail } from "../utils/pdfThumbnail";
import { triggerFileDownload } from "../utils/shareOutput";
import { ConfirmDialog } from "./ui/ConfirmDialog";

import passportCardImg from "../assets/images/card_passport_photo_1795577076785.webp";
import pdfSuiteCardImg from "../assets/images/card_pdf_suite_1795577075873.webp";
import idScannerCardImg from "../assets/images/card_id_scanner_1795577079155.webp";
import imageCompressCardImg from "../assets/images/card_image_compress_1795577081065.webp";
import aiStudioCardImg from "../assets/images/card_ai_studio_1795577079963.webp";
import heroDemoRawImg from "../assets/images/hero_demo_raw.jpg";
import heroDemoRedBgImg from "../assets/images/hero_demo_red_bg.jpg";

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
      "Sign & verify e-Aadhaar PDFs, plus edit, merge, split, compress & lock PDFs offline.",
    specLabel: "e-Aadhaar Sign · 7-in-1",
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

type TaskCategory = "all" | "photo-id" | "pdf";

interface QuickTaskDef {
  id: string;
  label: string;
  sub: string;
  category: Exclude<TaskCategory, "all">;
  icon: React.ComponentType<{ className?: string }>;
  target: StudioLaunchTarget;
  fast?: boolean;
}

const QUICK_OFFICE_TASKS: QuickTaskDef[] = [
  {
    id: "q-sign-verify",
    label: "Sign & Verify e-Aadhaar",
    sub: "Green-tick verify & PVC",
    category: "pdf",
    icon: FileSignature,
    target: { app: "pdf", pdfTab: "sign" },
    fast: true,
  },
  {
    id: "q-doc-scanner",
    label: "Document Scanner",
    sub: "Flatten bills to A4 PDF",
    category: "photo-id",
    icon: ScanLine,
    target: { app: "id-scan", scanMode: "doc-scanner" },
    fast: true,
  },
  {
    id: "q-merge",
    label: "Merge PDFs",
    sub: "Combine files into one",
    category: "pdf",
    icon: Combine,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "merge" },
  },
  {
    id: "q-compress-pdf",
    label: "Compress PDF to KB",
    sub: "100 KB / 200 KB / 1 MB",
    category: "pdf",
    icon: Minimize2,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "compress" },
  },
  {
    id: "q-edit-pdf",
    label: "Edit Any PDF",
    sub: "Text, whiteout & forms",
    category: "pdf",
    icon: FileSignature,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "edit" },
  },
  {
    id: "q-split",
    label: "Split / Extract Pages",
    sub: "Exact ranges or ZIP burst",
    category: "pdf",
    icon: Scissors,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "split" },
  },
  {
    id: "q-img-pdf",
    label: "Images to A4 PDF",
    sub: "Bills & photos to PDF",
    category: "photo-id",
    icon: Images,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "convert" },
  },
  {
    id: "q-lock-unlock",
    label: "Lock / Unlock PDF",
    sub: "AES-256 & Aadhaar unlock",
    category: "pdf",
    icon: Lock,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "security" },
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
      className={`group flex w-full cursor-pointer flex-col overflow-hidden rounded-2xl border bg-white text-left transition-all duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:bg-zinc-900 ${
        card.featured
          ? "border-amber-400/90 ring-1 ring-amber-500/20 shadow-[0_18px_45px_-28px_rgba(217,119,6,0.65)] dark:border-amber-500/70 dark:ring-amber-500/15"
          : "border-slate-200/90 hover:border-amber-400/80 dark:border-zinc-800 dark:hover:border-amber-500/50"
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
            className="h-full w-full object-cover object-center transition-transform duration-300 ease-out group-hover:scale-[1.04]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-zinc-800 to-zinc-950 text-zinc-300">
            <Icon className="h-6 w-6 text-amber-400" />
            <span className="text-[11px] font-semibold">{card.title}</span>
          </div>
        )}

        {/* Measured contrast scrim keeps overlaid labels legible on every artwork */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-zinc-950/85 via-zinc-950/20 to-transparent"
        />

        <div className="pointer-events-none absolute inset-x-3 bottom-2.5 flex items-center gap-2 text-white">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-white/15 backdrop-blur-md">
            <Icon className="h-3.5 w-3.5" />
          </span>
          <span className="truncate font-mono text-[11px] font-semibold tracking-tight text-white/95 tabular-nums">
            {card.specLabel}
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[14.5px] font-extrabold leading-tight tracking-tight text-slate-900 transition-colors group-hover:text-amber-700 dark:text-white dark:group-hover:text-amber-300">
            {card.title}
          </h3>
        </div>
        <p className="mt-1.5 line-clamp-2 min-h-[34px] text-[12px] leading-relaxed text-slate-500 dark:text-zinc-400">
          {card.description}
        </p>

        <div className="mt-auto flex items-center justify-between gap-2 pt-3.5">
          <span className="text-xs font-bold text-amber-700 dark:text-amber-400">
            {card.featured ? "Start Printing" : "Open Workspace"}
          </span>
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-50 text-amber-700 transition-all duration-200 group-hover:bg-amber-800 group-hover:text-white dark:bg-amber-950/50 dark:text-amber-300 dark:group-hover:bg-amber-800 dark:group-hover:text-white">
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

function downloadReprintJob(job: LocalReprintJob): void {
  triggerFileDownload(job.blob, job.filename);
}

const RecentJobCard: React.FC<{
  job: LocalReprintJob;
  onReprint: (job: LocalReprintJob) => void;
  onDelete: (id: string) => void;
}> = ({ job, onReprint, onDelete }) => {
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
    <article className="group flex min-w-0 gap-3 rounded-2xl border border-slate-200/90 bg-white p-3.5 transition-colors hover:border-amber-400/80 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-amber-500/40">
      <div className="relative flex h-[64px] w-[54px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50 dark:border-zinc-700/80 dark:bg-zinc-950">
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
            <div className="absolute inset-0 bg-gradient-to-br from-amber-500/15 via-transparent to-amber-300/10 dark:from-amber-500/20 dark:to-amber-400/10" />
            <FileText className="relative h-5 w-5 text-amber-600 dark:text-amber-400" />
          </>
        )}
        {isPdf && (
          <span className="absolute bottom-1 right-1 rounded bg-amber-700 px-1.5 py-0.5 text-[11px] font-extrabold leading-none tracking-wide text-white">
            PDF
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3
            className="truncate text-xs font-bold text-slate-900 dark:text-zinc-100"
            title={job.title}
          >
            {job.title}
          </h3>
          <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            <Check className="h-3 w-3" />
            Ready
          </span>
        </div>

        <p className="mt-1 truncate text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
          {formatReprintAgo(job.createdAt)} · {formatReprintBytes(job.sizeBytes)} ·{" "}
          {recentJobCategoryLabel(job)}
        </p>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <span className="truncate font-mono text-[11px] text-slate-600 dark:text-zinc-400">
            {job.filename}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => downloadReprintJob(job)}
              title={`Download ${job.filename}`}
              aria-label={`Download ${job.filename}`}
              className="inline-flex h-11 w-11 sm:h-8 sm:w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:border-amber-400 hover:bg-white hover:text-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:text-amber-300"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onReprint(job)}
              title={`Reprint ${job.filename}`}
              className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-amber-700 px-2.5 text-[11px] font-bold text-white transition-colors hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              <Printer className="h-3.5 w-3.5" />
              Reprint
            </button>
            <button
              type="button"
              onClick={() => onDelete(job.id)}
              title={`Delete ${job.filename} from recent jobs`}
              aria-label={`Delete ${job.filename}`}
              className="inline-flex h-11 w-11 sm:h-8 sm:w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-rose-800 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
};

interface HeroServiceSpotlight {
  id: string;
  shortLabel: string;
  mobileShortLabel?: string;
  title: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
  target: StudioLaunchTarget;
  activeTileClass: string;
  progressBarClass: string;
  spotlightBadgeClass: string;
  spotlightActionClass: string;
}

const HERO_SERVICE_SPOTLIGHTS: HeroServiceSpotlight[] = [
  {
    id: "passport",
    shortLabel: "Passport",
    title: "Passport Photo Print",
    detail: "35×45 mm · 300 DPI Sheet",
    icon: PassportColorIcon,
    target: { app: "passport" },
    activeTileClass:
      "border-sky-500/90 bg-sky-50/75 text-sky-800 shadow-sm shadow-sky-500/15 dark:border-sky-400/75 dark:bg-sky-950/35 dark:text-sky-200",
    progressBarClass: "bg-sky-500 dark:bg-sky-400",
    spotlightBadgeClass:
      "bg-sky-50 ring-1 ring-sky-200/80 dark:bg-sky-950/50 dark:ring-sky-800/60",
    spotlightActionClass: "text-sky-700 dark:text-sky-400",
  },
  {
    id: "pdf",
    shortLabel: "PDF",
    title: "Complete PDF Suite",
    detail: "Edit, Merge, Lock & e-Aadhaar Sign",
    icon: PdfColorIcon,
    target: { app: "pdf", pdfTab: "toolkit", pdfTool: "edit" },
    activeTileClass:
      "border-rose-500/90 bg-rose-50/75 text-rose-800 shadow-sm shadow-rose-500/15 dark:border-rose-400/75 dark:bg-rose-950/35 dark:text-rose-200",
    progressBarClass: "bg-rose-500 dark:bg-rose-400",
    spotlightBadgeClass:
      "bg-rose-50 ring-1 ring-rose-200/80 dark:bg-rose-950/50 dark:ring-rose-800/60",
    spotlightActionClass: "text-rose-700 dark:text-rose-400",
  },
  {
    id: "aadhaar-pan",
    shortLabel: "Aadhaar/PAN",
    mobileShortLabel: "Aadhaar",
    title: "Aadhaar & PAN PVC",
    detail: "CR80 Front + Back Print Sheet",
    icon: AadhaarPanColorIcon,
    target: { app: "id-scan", scanMode: "id-card" },
    activeTileClass:
      "border-orange-500/90 bg-orange-50/75 text-orange-800 shadow-sm shadow-orange-500/15 dark:border-orange-400/75 dark:bg-orange-950/35 dark:text-orange-200",
    progressBarClass:
      "bg-gradient-to-r from-orange-500 via-amber-400 to-emerald-500",
    spotlightBadgeClass:
      "bg-orange-50 ring-1 ring-orange-200/80 dark:bg-orange-950/50 dark:ring-orange-800/60",
    spotlightActionClass: "text-orange-700 dark:text-orange-400",
  },
  {
    id: "doc-scan",
    shortLabel: "Doc Scan",
    title: "Document Scanner",
    detail: "4-Corner Flatten to Clean A4 PDF",
    icon: DocScanColorIcon,
    target: { app: "id-scan", scanMode: "doc-scanner" },
    activeTileClass:
      "border-teal-500/90 bg-teal-50/75 text-teal-800 shadow-sm shadow-teal-500/15 dark:border-teal-400/75 dark:bg-teal-950/35 dark:text-teal-200",
    progressBarClass: "bg-teal-500 dark:bg-teal-400",
    spotlightBadgeClass:
      "bg-teal-50 ring-1 ring-teal-200/80 dark:bg-teal-950/50 dark:ring-teal-800/60",
    spotlightActionClass: "text-teal-700 dark:text-teal-400",
  },
  {
    id: "kb-resize",
    shortLabel: "MB → KB",
    title: "Govt Form Compressor",
    detail: "Exact 20–100 KB Portal Target",
    icon: CompressColorIcon,
    target: { app: "compress" },
    activeTileClass:
      "border-purple-500/90 bg-purple-50/75 text-purple-800 shadow-sm shadow-purple-500/15 dark:border-purple-400/75 dark:bg-purple-950/35 dark:text-purple-200",
    progressBarClass: "bg-gradient-to-r from-purple-500 to-pink-500",
    spotlightBadgeClass:
      "bg-purple-50 ring-1 ring-purple-200/80 dark:bg-purple-950/50 dark:ring-purple-800/60",
    spotlightActionClass: "text-purple-700 dark:text-purple-400",
  },
];

const HERO_CYCLE_MS = 2800;

const QUICK_STATS = [
  "No cloud uploads",
  "Zero watermarks",
  "Works 100% offline",
];

export const StudioHomeHub: React.FC<StudioHomeHubProps> = ({
  onLaunch,
  onQuickDropImage,
  onQuickDropPdf,
}) => {
  const [isDraggingQuick, setIsDraggingQuick] = useState(false);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const [taskCategory, setTaskCategory] = useState<TaskCategory>("all");
  const [recentJobs, setRecentJobs] = useState<LocalReprintJob[]>([]);
  const [recentLoaded, setRecentLoaded] = useState(false);
  const [showClearRecentConfirm, setShowClearRecentConfirm] = useState(false);
  const [recentActionError, setRecentActionError] = useState<string | null>(null);
  const [, setMinuteTick] = useState(0);
  const [activeServiceIdx, setActiveServiceIdx] = useState(0);
  const [isShowcasePaused, setIsShowcasePaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const dragDepthRef = useRef(0);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent) =>
      setPrefersReducedMotion(event.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (isShowcasePaused || prefersReducedMotion) return;
    const timer = window.setInterval(() => {
      setActiveServiceIdx((prev) => (prev + 1) % HERO_SERVICE_SPOTLIGHTS.length);
    }, HERO_CYCLE_MS);
    return () => window.clearInterval(timer);
  }, [isShowcasePaused, prefersReducedMotion]);

  const activeService = HERO_SERVICE_SPOTLIGHTS[activeServiceIdx];
  const ActiveServiceIcon = activeService.icon;

  const visibleTasks = useMemo(() => {
    if (taskCategory === "all") return QUICK_OFFICE_TASKS;
    return QUICK_OFFICE_TASKS.filter((task) => task.category === taskCategory);
  }, [taskCategory]);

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

  const recentRefreshSeqRef = useRef(0);

  const refreshRecentJobs = useCallback(async () => {
    const seq = ++recentRefreshSeqRef.current;
    try {
      const jobs = await listReprintJobs();
      if (seq !== recentRefreshSeqRef.current) return;
      setRecentJobs(jobs.slice(0, MAX_REPRINT_JOBS));
    } catch {
      if (seq !== recentRefreshSeqRef.current) return;
      setRecentActionError("Could not read recent print jobs from local storage.");
    } finally {
      if (seq === recentRefreshSeqRef.current) {
        setRecentLoaded(true);
      }
    }
  }, []);

  const handleDeleteRecentJob = useCallback(async (id: string) => {
    recentRefreshSeqRef.current += 1;
    setRecentActionError(null);
    setRecentJobs((prev) => prev.filter((item) => item.id !== id));
    try {
      await deleteReprintJob(id);
    } catch {
      setRecentActionError(
        "Could not delete that job from local storage. It is still saved on this device."
      );
      await refreshRecentJobs();
    }
  }, [refreshRecentJobs]);

  const handleClearAllRecentJobs = useCallback(async () => {
    await clearAllReprintJobs();
    recentRefreshSeqRef.current += 1;
    setRecentJobs([]);
    setRecentActionError(null);
  }, []);

  useEffect(() => {
    void refreshRecentJobs();
    const onGlobalWipe = () => {
      recentRefreshSeqRef.current += 1;
      setRecentJobs([]);
      setRecentActionError(null);
      setRecentLoaded(true);
    };
    window.addEventListener(REPRINT_SYNC_EVENT, refreshRecentJobs);
    window.addEventListener(DRAFT_WIPE_EVENT, onGlobalWipe);
    return () => {
      window.removeEventListener(REPRINT_SYNC_EVENT, refreshRecentJobs);
      window.removeEventListener(DRAFT_WIPE_EVENT, onGlobalWipe);
    };
  }, [refreshRecentJobs]);

  useEffect(() => {
    const timer = window.setInterval(() => setMinuteTick((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="studio-enter w-full space-y-6 pb-2 sm:space-y-7">
      {/* HERO: Studio Identity + Universal Photo / PDF Intake */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-200/90 bg-gradient-to-br from-amber-50/75 via-white to-slate-50/90 dark:border-zinc-800 dark:from-zinc-900 dark:via-zinc-900 dark:to-amber-950/20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full bg-amber-300/20 blur-3xl dark:bg-amber-600/10"
        />

        <div className="relative grid items-stretch gap-4 px-4 py-5 sm:gap-6 sm:px-8 sm:py-8 lg:grid-cols-[minmax(0,1.22fr)_minmax(320px,0.78fr)] lg:gap-8 lg:px-9 lg:py-9 xl:grid-cols-[minmax(0,1.15fr)_minmax(360px,0.85fr)] xl:gap-12 xl:px-12 xl:py-10">
          <div className="flex min-w-0 flex-col items-center justify-center text-center">
            <p className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 xl:text-[13px]">
              <ShieldCheck className="h-4 w-4 shrink-0 xl:h-4.5 xl:w-4.5" />
              <span className="sm:hidden">Private Offline Studio</span>
              <span className="hidden sm:inline">
                On-Device Private Studio · 300 DPI Print &amp; Govt KB Ready
              </span>
            </p>

            <h1 className="mt-2 sm:mt-2.5 w-full">
              <span className="xerox-brand-stage">
                <span className="xerox-brand-base block text-[clamp(1.42rem,1.9vw+0.35rem,2.85rem)] font-black uppercase leading-[1.06] tracking-[0.03em] sm:whitespace-nowrap">
                  SUNIL XEROX
                  <span className="hidden sm:inline"> &amp; STATIONERY</span>
                </span>
                <span
                  aria-hidden="true"
                  className="xerox-brand-exposure block text-[clamp(1.42rem,1.9vw+0.35rem,2.85rem)] font-black uppercase leading-[1.06] tracking-[0.03em] sm:whitespace-nowrap"
                >
                  SUNIL XEROX
                  <span className="hidden sm:inline"> &amp; STATIONERY</span>
                </span>
                <span aria-hidden="true" className="xerox-beam-track">
                  <span className="xerox-beam-carrier">
                    <span className="xerox-beam-halo" />
                    <span className="xerox-beam-core" />
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="relative mt-1.5 block h-[3px] w-full overflow-hidden rounded-full bg-amber-200/70 dark:bg-amber-950/75"
                >
                  <span className="xerox-rail-head">
                    <span className="xerox-rail-glow" />
                  </span>
                </span>
              </span>
              <span className="mt-1.5 block text-[14.5px] font-extrabold tracking-tight text-slate-700 sm:text-[20px] xl:text-[24px] 2xl:text-[26px] dark:text-zinc-200">
                Photo, PDF &amp; ID Print Studio
              </span>
            </h1>

            {/* Interactive Auto-Cycling Studio Service Showcase */}
            <div
              className="mt-3.5 sm:mt-5 w-full text-left"
              onMouseEnter={() => setIsShowcasePaused(true)}
              onMouseLeave={() => setIsShowcasePaused(false)}
              onFocusCapture={() => setIsShowcasePaused(true)}
              onBlurCapture={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setIsShowcasePaused(false);
                }
              }}
              aria-label="Studio services quick showcase"
            >
              <div className="grid grid-cols-5 gap-1.5 sm:gap-2.5 xl:gap-3">
                {HERO_SERVICE_SPOTLIGHTS.map((service, idx) => {
                  const Icon = service.icon;
                  const isActive = idx === activeServiceIdx;
                  return (
                    <button
                      key={service.id}
                      type="button"
                      onMouseEnter={() => setActiveServiceIdx(idx)}
                      onFocus={() => setActiveServiceIdx(idx)}
                      onClick={() => onLaunch(service.target)}
                      title={service.title}
                      aria-current={isActive ? "true" : undefined}
                      className={`group relative flex min-h-[62px] sm:min-h-[76px] lg:min-h-[86px] xl:min-h-[98px] 2xl:min-h-[108px] cursor-pointer flex-col items-center justify-center gap-1.5 sm:gap-2 overflow-hidden rounded-xl border px-1.5 py-2 sm:px-2 sm:py-2.5 xl:py-3.5 text-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                        isActive
                          ? `-translate-y-0.5 ${service.activeTileClass}`
                          : "border-slate-200/85 bg-white/80 text-slate-700 hover:-translate-y-0.5 hover:border-amber-400/70 hover:bg-white hover:text-slate-950 dark:border-zinc-800 dark:bg-zinc-900/65 dark:text-zinc-300 dark:hover:border-amber-500/50 dark:hover:text-white"
                      }`}
                    >
                      <span
                        className={`flex h-7 w-7 sm:h-9 sm:w-9 lg:h-10 lg:w-10 xl:h-11 xl:w-11 2xl:h-12 2xl:w-12 items-center justify-center transition-transform duration-200 group-hover:scale-105 ${
                          isActive ? "hero-icon-pop" : ""
                        }`}
                      >
                        <Icon className="h-7 w-7 sm:h-9 sm:w-9 lg:h-10 lg:w-10 xl:h-11 xl:w-11 2xl:h-12 2xl:w-12 shrink-0 drop-shadow-[0_2px_3px_rgba(15,23,42,0.12)]" />
                      </span>
                      <span className="w-full truncate text-[11px] xl:text-[13px] font-bold leading-none tracking-tight">
                        {service.mobileShortLabel ? (
                          <>
                            <span className="sm:hidden">{service.mobileShortLabel}</span>
                            <span className="hidden sm:inline">{service.shortLabel}</span>
                          </>
                        ) : (
                          service.shortLabel
                        )}
                      </span>
                      <span className="sr-only"> — {service.title}</span>
                      {isActive && !prefersReducedMotion && (
                        <span
                          key={`progress-${activeServiceIdx}`}
                          aria-hidden="true"
                          className={`hero-progress-bar pointer-events-none absolute inset-x-0 bottom-0 h-[3px] ${service.progressBarClass} ${
                            isShowcasePaused ? "hero-progress-bar-paused" : ""
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => onLaunch(activeService.target)}
                data-active-service={activeService.id}
                className="group mt-2.5 flex min-h-[54px] xl:min-h-[68px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-white/95 px-3.5 py-2.5 xl:px-4 xl:py-3 text-left transition-colors hover:border-amber-400 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-zinc-800 dark:bg-zinc-950/70 dark:hover:border-amber-500/60 dark:hover:bg-zinc-900"
              >
                <div
                  key={activeService.id}
                  className="hero-service-enter flex min-w-0 flex-1 items-center gap-3 xl:gap-3.5"
                >
                  <span
                    className={`flex h-9 w-9 xl:h-12 xl:w-12 shrink-0 items-center justify-center rounded-xl ${activeService.spotlightBadgeClass}`}
                  >
                    <ActiveServiceIcon className="h-7 w-7 xl:h-9 xl:w-9 drop-shadow-[0_1px_2px_rgba(15,23,42,0.12)]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-extrabold text-slate-900 sm:text-[13px] xl:text-[15px] dark:text-zinc-100">
                      {activeService.title}
                    </p>
                    <p className="truncate text-[11px] xl:text-xs font-medium text-slate-500 dark:text-zinc-400">
                      {activeService.detail}
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 text-[11px] xl:text-xs font-bold transition-transform group-hover:translate-x-0.5 ${activeService.spotlightActionClass}`}
                >
                  <span>Open</span>
                  <ArrowRight className="h-3.5 w-3.5 xl:h-4 xl:w-4" />
                </span>
              </button>
            </div>

            <p className="mt-4 hidden w-full max-w-2xl text-center text-[13.5px] xl:text-[14.5px] leading-relaxed text-slate-600 sm:block dark:text-zinc-400">
              Finished 300 DPI passport sheets, verified e-Aadhaar PDFs, and
              print-ready CR80 PVC cards — processed locally without uploading a
              single customer file.
            </p>

            <div className="mt-4 hidden w-full flex-wrap items-center justify-center gap-x-6 gap-y-2 border-t border-slate-200/70 pt-3.5 sm:flex dark:border-zinc-800/80">
              {QUICK_STATS.map((stat) => (
                <span
                  key={stat}
                  className="inline-flex items-center gap-1.5 text-xs xl:text-[13px] font-semibold text-slate-600 dark:text-zinc-400"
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
            onClick={() => photoInputRef.current?.click()}
            role="button"
            tabIndex={0}
            aria-label="Click to upload photo for 1-click passport photo maker, or drop a photo or PDF"
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                photoInputRef.current?.click();
              }
            }}
            className={`group relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-4 text-center transition-all sm:p-5 xl:p-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
              isDraggingQuick
                ? "border-amber-500 bg-amber-100/70 ring-4 ring-amber-500/15 dark:border-amber-400 dark:bg-amber-950/35"
                : "border-amber-300/90 bg-white/85 hover:border-amber-500 hover:bg-white dark:border-zinc-700 dark:bg-zinc-950/55 dark:hover:border-amber-500/80 dark:hover:bg-zinc-950/75"
            }`}
          >
            {/* Looping 1-Click Passport Upload -> Scan Wipe -> 8-Up A6 Print Sheet Preview */}
            <div className="relative w-full max-w-[440px] xl:max-w-[520px] 2xl:max-w-[620px] aspect-[16/10] overflow-hidden rounded-xl border border-slate-200/90 bg-gradient-to-br from-slate-100 via-white to-amber-50/60 shadow-inner dark:border-zinc-800 dark:from-zinc-900 dark:via-zinc-950 dark:to-amber-950/20">
              {/* Stage 1 & 2: Single Raw Photo + Classic Xerox Scan Wipe to Studio Red */}
              <div className="demo-single-stage pointer-events-none absolute inset-0 flex items-center justify-center p-2.5">
                <div className="relative h-full aspect-[3/4] overflow-hidden rounded-md border border-slate-800/80 bg-white shadow-lg">
                  <img
                    src={heroDemoRawImg}
                    alt="Sample raw portrait photo before 1-click passport studio background cleanup"
                    draggable={false}
                    className="h-full w-full object-cover object-top"
                  />
                  {/* Pixel-matched studio red passport layer revealed by copier scan lamp */}
                  <img
                    src={heroDemoRedBgImg}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className="demo-red-wipe absolute inset-0 h-full w-full object-cover object-top"
                  />
                  {/* Horizontal classic Xerox flatbed scan bar */}
                  <div
                    aria-hidden="true"
                    className="demo-scan-lamp pointer-events-none absolute inset-x-0 h-[3px] xl:h-[4px] -translate-y-1/2 bg-white shadow-[0_0_8px_2px_rgba(16,185,129,0.9),0_0_18px_5px_rgba(110,231,183,0.55)]"
                  />
                </div>
              </div>

              {/* Stage 3: Finished 4×2 A6 Passport Print Sheet (8 Photos + Fine Centered Dotted Cut Lines) */}
              <div className="demo-sheet-stage pointer-events-none absolute inset-0 flex items-center justify-center p-2.5 sm:p-3">
                <div className="relative flex h-full w-full max-w-[94%] items-center justify-center rounded-[4px] border border-slate-200 bg-white p-1.5 shadow-[0_12px_28px_-10px_rgba(15,23,42,0.28)]">
                  <div className="relative grid h-full w-full grid-cols-4 grid-rows-2">
                    {Array.from({ length: 8 }).map((_, i) => {
                      const col = i % 4;
                      const row = Math.floor(i / 4);
                      return (
                        <div
                          key={i}
                          className={`flex items-center justify-center p-[3px] sm:p-1 ${
                            col > 0 ? "border-l border-dotted border-slate-500/80" : ""
                          } ${
                            row > 0 ? "border-t border-dotted border-slate-500/80" : ""
                          }`}
                        >
                          <div className="h-full w-full overflow-hidden border border-slate-900 bg-[#D32F2F]">
                            <img
                              src={heroDemoRedBgImg}
                              alt=""
                              aria-hidden="true"
                              draggable={false}
                              className="h-full w-full object-cover object-top"
                            />
                          </div>
                        </div>
                      );
                    })}
                    {/* Subtle outer dotted sheet frame */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 border border-dotted border-slate-500/75"
                    />
                  </div>
                </div>
              </div>

              {/* Subtle click-to-upload badge on hover/focus */}
              <div className="pointer-events-none absolute inset-0 flex items-end justify-center p-2 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-950/85 px-2.5 py-1 text-[11px] font-bold text-white shadow-md backdrop-blur-xs">
                  <Upload className="h-3 w-3 text-amber-300" />
                  <span>Click to Upload Photo</span>
                </span>
              </div>
            </div>

            {/* Synced 3-Step Loop Indicator */}
            <div className="mt-2.5 flex items-center justify-center gap-1 sm:gap-1.5 text-[11px] font-semibold whitespace-nowrap">
              <span className="demo-step-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                <span className="sm:hidden">1. Upload</span>
                <span className="hidden sm:inline">1. Upload Photo</span>
              </span>
              <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">→</span>
              <span className="demo-step-2 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                <span className="sm:hidden">2. 1-Click</span>
                <span className="hidden sm:inline">2. 1-Click Auto</span>
              </span>
              <span className="text-slate-300 dark:text-zinc-700" aria-hidden="true">→</span>
              <span className="demo-step-3 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                <span className="sm:hidden">3. 8-Up</span>
                <span className="hidden sm:inline">3. 8-Up Sheet</span>
              </span>
            </div>

            <p className="mt-2.5 text-sm font-extrabold text-slate-900 dark:text-zinc-100">
              {isDraggingQuick ? (
                "Release to Open Automatically"
              ) : (
                <>
                  <span className="sm:hidden">Tap to Upload Photo or PDF</span>
                  <span className="hidden sm:inline">Click to Upload · Drop or Paste (Ctrl+V)</span>
                </>
              )}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
              JPG, PNG, WebP or PDF · auto-routes to the right workspace
            </p>

            <div
              className="mt-3 flex w-full sm:w-auto flex-wrap items-center justify-center gap-2 sm:gap-2.5"
              onClick={(e) => e.stopPropagation()}
            >
              <label className="inline-flex min-h-[42px] flex-1 sm:flex-none sm:min-h-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-amber-700 px-3 sm:px-4 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-amber-800 focus-within:ring-2 focus-within:ring-amber-500 focus-within:ring-offset-2 dark:focus-within:ring-offset-zinc-900">
                <Plus className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0" />
                <span>Open Photo</span>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    handleUniversalFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
              </label>

              <label className="inline-flex min-h-[42px] flex-1 sm:flex-none sm:min-h-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-900 px-3 sm:px-4 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-slate-800 focus-within:ring-2 focus-within:ring-slate-500 focus-within:ring-offset-2 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:focus-within:ring-offset-zinc-900">
                <FileText className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0 text-amber-300" />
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

            <p className="mt-3 hidden sm:block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
              Copied photo opens directly in Crop &amp; Ready
            </p>

            {dropNotice && (
              <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">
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
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
              Studio Workspaces
            </p>
            <h2 className="mt-0.5 text-xl font-extrabold tracking-tight text-slate-950 sm:text-[22px] dark:text-white">
              Everything you print, in one place
            </h2>
          </div>
          <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
            5 integrated tools · 100% offline capable
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
          {PRIMARY_TOOL_CARDS.map((card) => (
            <WorkspaceCard key={card.id} card={card} onLaunch={onLaunch} />
          ))}
        </div>
      </section>

      {/* DIRECT OFFICE TASKS WITH INTERACTIVE CATEGORY FILTER */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
              Counter Shortcuts
            </p>
            <h2 className="mt-0.5 text-xl font-extrabold tracking-tight text-slate-950 sm:text-[22px] dark:text-white">
              Direct 1-click sub-tools
            </h2>
          </div>

          <div
            role="group"
            aria-label="Filter office tasks"
            className="grid w-full grid-cols-3 items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-zinc-800 dark:bg-zinc-900 sm:flex sm:w-auto"
          >
            {(
              [
                { id: "all" as const, shortLabel: "All (8)", label: "All Shortcuts (8)" },
                { id: "photo-id" as const, shortLabel: "Scan & PDF", label: "Scan & Convert (2)" },
                { id: "pdf" as const, shortLabel: "PDF Tools", label: "PDF Tools (6)" },
              ] as const
            ).map((tab) => {
              const active = taskCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTaskCategory(tab.id)}
                  className={`flex min-h-[44px] sm:min-h-[32px] items-center justify-center cursor-pointer whitespace-nowrap rounded-lg px-2.5 py-1.5 sm:py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    active
                      ? "bg-white text-slate-900 shadow-xs dark:bg-zinc-800 dark:text-white"
                      : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  }`}
                >
                  <span className="sm:hidden">{tab.shortLabel}</span>
                  <span className="hidden sm:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {visibleTasks.map((task) => {
            const Icon = task.icon;
            return (
              <button
                key={task.id}
                type="button"
                onClick={() => onLaunch(task.target)}
                className={`group flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-left transition-all hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  task.fast
                    ? "border-amber-300/90 bg-amber-50/60 hover:border-amber-500 dark:border-amber-700/60 dark:bg-amber-950/20 dark:hover:border-amber-500"
                    : "border-slate-200/90 bg-white hover:border-amber-400/80 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-amber-500/50"
                }`}
              >
                <span
                  className={`flex h-9 w-9 xl:h-10 xl:w-10 shrink-0 items-center justify-center rounded-lg transition-colors ${
                    task.fast
                      ? "bg-amber-700 text-white"
                      : "bg-slate-100 text-amber-700 group-hover:bg-amber-800 group-hover:text-white dark:bg-zinc-800 dark:text-amber-300 dark:group-hover:bg-amber-800"
                  }`}
                >
                  <Icon className="h-4 w-4 xl:h-5 xl:w-5" />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs xl:text-[13px] font-bold leading-tight text-slate-900 dark:text-zinc-100">
                    {task.label}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] leading-tight text-slate-500 dark:text-zinc-400">
                    {task.sub}
                  </span>
                </span>

                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-amber-600 dark:text-zinc-600 dark:group-hover:text-amber-400" />
              </button>
            );
          })}
        </div>
      </section>

      {/* RECENT JOBS: Live from IndexedDB */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
              Saved on this device
            </p>
            <h2 className="mt-0.5 flex items-center gap-2 text-xl font-extrabold tracking-tight text-slate-950 sm:text-[22px] dark:text-white">
              <History className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              Recent Jobs &amp; Quick Reprints
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <p className="text-xs font-medium text-slate-500 tabular-nums dark:text-zinc-400">
              Latest {recentJobs.length > 0 ? `${recentJobs.length} / ${MAX_REPRINT_JOBS}` : MAX_REPRINT_JOBS} print / PDF exports
            </p>
            {recentJobs.length > 0 && (
              <button
                type="button"
                onClick={() => setShowClearRecentConfirm(true)}
                aria-label="Clear all recent jobs"
                aria-haspopup="dialog"
                className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-rose-200/90 bg-rose-50/70 px-3 sm:px-2.5 py-1 text-[11.5px] sm:text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear All
              </button>
            )}
          </div>
        </div>

        {recentActionError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
          >
            {recentActionError}
          </div>
        )}

        {!recentLoaded ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-[92px] animate-pulse rounded-2xl border border-slate-200/70 bg-white/60 dark:border-zinc-800 dark:bg-zinc-900/40"
              />
            ))}
          </div>
        ) : recentJobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/70 px-5 py-8 text-center dark:border-zinc-700 dark:bg-zinc-900/40">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-400 dark:bg-zinc-800 dark:text-zinc-500">
              <History className="h-5 w-5" />
            </span>
            <p className="mt-3 max-w-md text-xs font-semibold text-slate-700 dark:text-zinc-300">
              No recent prints yet — exported passport sheets, PVC ID cards, and
              scanned PDFs will appear here for 1-click reprint or download.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {recentJobs.map((job) => (
              <RecentJobCard
                key={job.id}
                job={job}
                onReprint={printReprintJob}
                onDelete={(id) => void handleDeleteRecentJob(id)}
              />
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={showClearRecentConfirm}
        title="Clear all recent jobs?"
        description="This permanently deletes all saved Quick Reprint jobs from this browser. This action cannot be undone."
        confirmLabel="Clear All Recent Jobs"
        cancelLabel="Cancel"
        tone="danger"
        onConfirm={handleClearAllRecentJobs}
        onClose={() => setShowClearRecentConfirm(false)}
      />
    </div>
  );
};

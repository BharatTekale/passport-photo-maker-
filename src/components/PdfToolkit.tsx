import React, { useState, useRef, useEffect, Suspense, lazy } from "react";
import {
  Combine,
  Scissors,
  Minimize2,
  Images,
  LayoutGrid,
  Lock,
  Unlock,
  Upload,
  Download,
  Trash2,
  ArrowUp,
  ArrowDown,
  RotateCw,
  RotateCcw,
  FileText,
  FileSignature,
  Check,
  AlertTriangle,
  Eye,
  EyeOff,
  Archive,
  RefreshCcw,
  Loader2,
  ArrowLeft,
  ArrowRight,
  Plus,
  FilePenLine,
} from "lucide-react";
const PdfEditorTool = lazy(() =>
  import("./PdfEditorTool").then((m) => ({ default: m.PdfEditorTool }))
);
import {
  MergePdfInput,
  CompressPdfResult,
  ImageToPdfItem,
  ExtractedPdfImage,
  formatBytes,
  inspectPdfBytes,
  renderPdfThumbnails,
  parsePageRange,
  mergePdfFiles,
  splitPdfDocument,
  compressPdfDocument,
  imagesToPdf,
  pdfToImages,
  bundleImagesAsZip,
  organizePdfPages,
  protectPdfDocument,
  unlockPdfDocument,
  downloadPdfBytes,
  downloadBlob,
  loadHtmlImage,
} from "../utils/pdfToolkitEngine";

export type PdfToolkitTool =
  | "edit"
  | "merge"
  | "split"
  | "compress"
  | "convert"
  | "organize"
  | "security";

interface PdfToolkitProps {
  onSendToSignStudio?: (file: File) => void;
  initialTool?: PdfToolkitTool;
  requestedTool?: { id: number; tool: PdfToolkitTool } | null;
  incomingCompressFile?: { id: number; file: File } | null;
  onIncomingCompressConsumed?: () => void;
}

interface OrganizePageItem {
  uid: string;
  originalPageIndex: number; // 0-based
  pageNumber: number; // 1-based original
  thumbUrl: string;
  rotationDelta: number; // 0, 90, 180, 270
}

const TOOL_TABS: Array<{ id: PdfToolkitTool; label: string; shortDesc: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "edit", label: "Edit PDF", shortDesc: "Edit text, whiteout, images & fill forms", icon: FilePenLine },
  { id: "merge", label: "Merge PDF", shortDesc: "Combine multiple PDFs into one", icon: Combine },
  { id: "split", label: "Split PDF", shortDesc: "Extract ranges or burst pages", icon: Scissors },
  { id: "compress", label: "Compress PDF", shortDesc: "MB to exact Govt Portal KB", icon: Minimize2 },
  { id: "convert", label: "Images ↔ PDF", shortDesc: "Photos to A4 PDF & PDF to JPG", icon: Images },
  { id: "organize", label: "Organize Pages", shortDesc: "Reorder, rotate & delete pages", icon: LayoutGrid },
  { id: "security", label: "Lock / Unlock", shortDesc: "AES-256 protect or remove password", icon: Lock },
];

const GOVT_KB_PRESETS = [
  { kb: 100, label: "100 KB", hint: "SSC / Railway / Police" },
  { kb: 200, label: "200 KB", hint: "EPFO / Scholarship / Ayushman" },
  { kb: 300, label: "300 KB", hint: "PAN / ITR / Aadhaar KYC" },
  { kb: 500, label: "500 KB", hint: "UPSC / NEET / Passport" },
  { kb: 1024, label: "1 MB", hint: "DigiLocker / Govt Tender" },
  { kb: 2048, label: "2 MB", hint: "High Detail Archive" },
];

export const PdfToolkit: React.FC<PdfToolkitProps> = ({
  onSendToSignStudio,
  initialTool = "merge",
  requestedTool = null,
  incomingCompressFile = null,
  onIncomingCompressConsumed,
}) => {
  const [activeTool, setActiveTool] = useState<PdfToolkitTool>(requestedTool?.tool || initialTool);
  const lastRequestedToolIdRef = useRef<number | null>(requestedTool?.id ?? null);
  useEffect(() => {
    if (requestedTool && requestedTool.id !== lastRequestedToolIdRef.current) {
      lastRequestedToolIdRef.current = requestedTool.id;
      setActiveTool(requestedTool.tool);
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  }, [requestedTool]);
  const [busy, setBusy] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressText, setProgressText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // 1. MERGE STATE
  const [mergeItems, setMergeItems] = useState<MergePdfInput[]>([]);
  const [mergedResult, setMergedResult] = useState<{ bytes: Uint8Array; totalPages: number } | null>(null);
  const [dragMergeIdx, setDragMergeIdx] = useState<number | null>(null);

  // 2. SPLIT STATE
  const [splitFile, setSplitFile] = useState<{ name: string; bytes: Uint8Array; pageCount: number; size: number } | null>(null);
  const [splitThumbs, setSplitThumbs] = useState<Array<{ pageNumber: number; dataUrl: string }>>([]);
  const [splitMode, setSplitMode] = useState<"extract" | "every-n" | "burst">("extract");
  const [splitSelectedPages, setSplitSelectedPages] = useState<number[]>([]);
  const [splitRangeInput, setSplitRangeInput] = useState("");
  const [splitChunkSize, setSplitChunkSize] = useState(2);
  const [splitLastResult, setSplitLastResult] = useState<{ blob: Blob; filename: string; fileCount: number; pageCount: number } | null>(null);

  // 3. COMPRESS STATE
  const [compressFile, setCompressFile] = useState<{ name: string; bytes: Uint8Array; pageCount: number; size: number } | null>(null);
  const [compressMode, setCompressMode] = useState<"target-kb" | "extreme" | "balanced" | "high">("target-kb");
  const [targetKb, setTargetKb] = useState<number>(200);
  const [compressGrayscale, setCompressGrayscale] = useState(false);
  const [compressResult, setCompressResult] = useState<CompressPdfResult | null>(null);

  // 4. CONVERT STATE (Images <-> PDF)
  const [convertDir, setConvertDir] = useState<"img-to-pdf" | "pdf-to-img">("img-to-pdf");
  const [imgItems, setImgItems] = useState<ImageToPdfItem[]>([]);
  const [imgPageSize, setImgPageSize] = useState<"a4" | "letter" | "fit">("a4");
  const [imgOrientation, setImgOrientation] = useState<"portrait" | "landscape" | "auto">("auto");
  const [imgMarginMm, setImgMarginMm] = useState<number>(8);
  const [imgEnhanceDoc, setImgEnhanceDoc] = useState<boolean>(true);
  const [imgGrayscale, setImgGrayscale] = useState<boolean>(false);
  const [imgQuality, setImgQuality] = useState<number>(85);
  const [generatedImgPdf, setGeneratedImgPdf] = useState<Uint8Array | null>(null);

  const [pdfToImgFile, setPdfToImgFile] = useState<{ name: string; bytes: Uint8Array; pageCount: number; size: number } | null>(null);
  const [pdfToImgFormat, setPdfToImgFormat] = useState<"jpeg" | "png">("jpeg");
  const [pdfToImgDpi, setPdfToImgDpi] = useState<number>(200);
  const [pdfToImgRange, setPdfToImgRange] = useState<string>("");
  const [extractedImages, setExtractedImages] = useState<ExtractedPdfImage[]>([]);
  const extractedImagesRef = useRef<ExtractedPdfImage[]>([]);
  extractedImagesRef.current = extractedImages;

  // 5. ORGANIZE STATE
  const [orgFile, setOrgFile] = useState<{ name: string; bytes: Uint8Array; size: number } | null>(null);
  const [orgPages, setOrgPages] = useState<OrganizePageItem[]>([]);
  const [dragOrgIdx, setDragOrgIdx] = useState<number | null>(null);
  const [orgSavedBytes, setOrgSavedBytes] = useState<Uint8Array | null>(null);

  // 6. SECURITY (LOCK / UNLOCK) STATE
  const [secMode, setSecMode] = useState<"lock" | "unlock">("lock");
  const [secFile, setSecFile] = useState<{ name: string; bytes: Uint8Array; size: number; isEncrypted: boolean; pageCount: number } | null>(null);
  const [lockPassword, setLockPassword] = useState("");
  const [lockConfirm, setLockConfirm] = useState("");
  const [lockAlgorithm, setLockAlgorithm] = useState<"AES-256" | "AES-128">("AES-256");
  const [allowPrint, setAllowPrint] = useState(true);
  const [allowCopy, setAllowCopy] = useState(false);
  const [allowModify, setAllowModify] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState("");
  const [showPasswordText, setShowPasswordText] = useState(false);
  const [secResultBytes, setSecResultBytes] = useState<Uint8Array | null>(null);
  const [secResultName, setSecResultName] = useState<string>("");
  const [pendingLockedPdf, setPendingLockedPdf] = useState<{
    name: string;
    bytes: Uint8Array;
    size: number;
  } | null>(null);

  // Revoke extracted image blob URLs on unmount
  useEffect(() => {
    return () => {
      for (const img of extractedImagesRef.current) {
        URL.revokeObjectURL(img.previewUrl);
      }
    };
  }, []);

  const clearFeedback = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setPendingLockedPdf(null);
  };

  const handleUnlockPendingPdf = () => {
    if (!pendingLockedPdf) return;
    setSecFile({
      name: pendingLockedPdf.name,
      bytes: pendingLockedPdf.bytes,
      size: pendingLockedPdf.size,
      isEncrypted: true,
      pageCount: 0,
    });
    setSecMode("unlock");
    setSecResultBytes(null);
    setSecResultName("");
    setUnlockPassword("");
    setActiveTool("security");
    clearFeedback();
  };

  const handoffToSignStudio = (bytes: Uint8Array, filename: string) => {
    if (!onSendToSignStudio) return;
    const file = new File([bytes as BlobPart], filename.endsWith(".pdf") ? filename : `${filename}.pdf`, {
      type: "application/pdf",
    });
    onSendToSignStudio(file);
  };

  // ==========================================
  // 1. MERGE HANDLERS
  // ==========================================
  const handleAddMergeFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    clearFeedback();
    setMergedResult(null);
    const added: MergePdfInput[] = [];
    const MAX_PDF_UPLOAD_BYTES = 50 * 1024 * 1024;
    for (const file of Array.from(fileList)) {
      if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") continue;
      if (file.size > MAX_PDF_UPLOAD_BYTES) {
        setErrorMsg(`"${file.name}" exceeds the 50 MB browser memory safety limit. Split or compress it first.`);
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        const info = await inspectPdfBytes(bytes);
        if (info.isEncrypted && info.pageCount === 0) {
          setPendingLockedPdf({ name: file.name, bytes, size: bytes.byteLength });
          setErrorMsg(`"${file.name}" is password-protected. Unlock it first in Lock / Unlock tab.`);
          continue;
        }
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          bytes,
          pageCount: info.pageCount,
          sizeBytes: bytes.byteLength,
        });
      } catch {
        setErrorMsg(`Could not read "${file.name}". Please ensure it is a valid PDF.`);
      }
    }
    if (added.length > 0) {
      setMergeItems((prev) => [...prev, ...added]);
    }
  };

  const moveMergeItem = (from: number, to: number) => {
    if (to < 0 || to >= mergeItems.length || from === to) return;
    setMergeItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setMergedResult(null);
  };

  const handleRunMerge = async () => {
    clearFeedback();
    setBusy(true);
    setProgressPct(35);
    setProgressText("Merging PDF documents cleanly...");
    try {
      const result = await mergePdfFiles(mergeItems);
      setMergedResult(result);
      setProgressPct(100);
      setSuccessMsg(
        `Merged ${mergeItems.length} files into ${result.totalPages} pages (${formatBytes(result.bytes.byteLength)}).`
      );
      downloadPdfBytes(result.bytes, `Merged_${result.totalPages}_Pages.pdf`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to merge PDFs.");
    } finally {
      setBusy(false);
    }
  };

  // ==========================================
  // 2. SPLIT HANDLERS
  // ==========================================
  const handleLoadSplitFile = async (file: File | null) => {
    if (!file) return;
    clearFeedback();
    setSplitLastResult(null);
    setBusy(true);
    setProgressPct(25);
    setProgressText("Reading pages & generating previews...");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectPdfBytes(bytes);
      if (info.isEncrypted && info.pageCount === 0) {
        setPendingLockedPdf({ name: file.name, bytes, size: bytes.byteLength });
        setErrorMsg("This PDF is password-protected. Unlock it first in Lock / Unlock.");
        setBusy(false);
        return;
      }
      const thumbs = await renderPdfThumbnails(bytes, 160, undefined, 80);
      setSplitFile({ name: file.name, bytes, pageCount: info.pageCount, size: bytes.byteLength });
      setSplitThumbs(thumbs);
      const initialPages = info.pageCount > 0 ? [1] : [];
      setSplitSelectedPages(initialPages);
      setSplitRangeInput(info.pageCount > 1 ? `1-${Math.min(3, info.pageCount)}` : "1");
    } catch {
      setErrorMsg("Could not open this PDF for splitting.");
    } finally {
      setBusy(false);
    }
  };

  const toggleSplitPage = (pageNum: number) => {
    setSplitSelectedPages((prev) => {
      const next = prev.includes(pageNum)
        ? prev.filter((p) => p !== pageNum)
        : [...prev, pageNum].sort((a, b) => a - b);
      setSplitRangeInput(next.join(", "));
      return next;
    });
  };

  const handleRunSplit = async () => {
    if (!splitFile) return;
    clearFeedback();
    setBusy(true);
    setProgressPct(45);
    setProgressText("Splitting PDF pages...");
    try {
      let pagesToExtract = splitSelectedPages;
      if (splitMode === "extract") {
        if (!splitRangeInput.trim() && splitSelectedPages.length === 0) {
          throw new Error("Select at least one page to extract.");
        }
        const parsed = parsePageRange(splitRangeInput, splitFile.pageCount);
        if (parsed.error) throw new Error(parsed.error);
        if (parsed.pages.length === 0) throw new Error("Select at least one page to extract.");
        pagesToExtract = parsed.pages;
        setSplitSelectedPages(parsed.pages);
      }

      const result = await splitPdfDocument(splitFile.bytes, splitMode, {
        selectedPages: pagesToExtract,
        chunkSize: splitChunkSize,
        baseName: splitFile.name,
      });
      setSplitLastResult(result);
      downloadBlob(result.blob, result.filename);
      setSuccessMsg(
        result.fileCount === 1
          ? `Extracted ${result.pageCount} page(s) into "${result.filename}".`
          : `Created ${result.fileCount} split PDF files inside "${result.filename}".`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Split operation failed.");
    } finally {
      setBusy(false);
    }
  };

  // ==========================================
  // 3. COMPRESS HANDLERS
  // ==========================================
  const handleLoadCompressFile = async (file: File | null) => {
    if (!file) return;
    clearFeedback();
    setCompressResult(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectPdfBytes(bytes);
      if (info.isEncrypted && info.pageCount === 0) {
        setPendingLockedPdf({ name: file.name, bytes, size: bytes.byteLength });
        setErrorMsg("Password-protected PDF detected. Unlock it first in Lock / Unlock.");
        return;
      }
      setCompressFile({ name: file.name, bytes, pageCount: info.pageCount, size: bytes.byteLength });
    } catch {
      setErrorMsg("Unable to inspect this PDF file.");
    }
  };

  // Auto-load PDF handed off from Document Scanner ("Compress to Target KB")
  const lastIncomingCompressIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (incomingCompressFile && incomingCompressFile.id !== lastIncomingCompressIdRef.current) {
      lastIncomingCompressIdRef.current = incomingCompressFile.id;
      setActiveTool("compress");
      setCompressMode("target-kb");
      handleLoadCompressFile(incomingCompressFile.file);
      onIncomingCompressConsumed?.();
    }
  }, [incomingCompressFile, onIncomingCompressConsumed]);

  const handleRunCompress = async () => {
    if (!compressFile) return;
    clearFeedback();
    setBusy(true);
    setProgressPct(5);
    setProgressText("Starting smart PDF compression...");
    try {
      const result = await compressPdfDocument(compressFile.bytes, {
        mode: compressMode,
        targetKb: compressMode === "target-kb" ? targetKb : undefined,
        grayscale: compressGrayscale,
        onProgress: (pct, status) => {
          setProgressPct(pct);
          setProgressText(status);
        },
      });
      setCompressResult(result);
      const outName = compressFile.name.replace(/\.pdf$/i, "") + `_compressed_${Math.round(result.compressedSize / 1024)}KB.pdf`;
      downloadPdfBytes(result.bytes, outName);
      setSuccessMsg(
        `Compressed from ${formatBytes(result.originalSize)} → ${formatBytes(result.compressedSize)} (${result.savedPercent.toFixed(1)}% smaller).`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "PDF compression failed.");
    } finally {
      setBusy(false);
    }
  };

  // ==========================================
  // 4. CONVERT HANDLERS (Images <-> PDF)
  // ==========================================
  const handleAddConvertImages = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    clearFeedback();
    setGeneratedImgPdf(null);
    const nextItems: ImageToPdfItem[] = [];
    const failedFiles: string[] = [];
    for (const file of Array.from(fileList)) {
      const isImageMime = file.type ? file.type.startsWith("image/") : /\.(jpe?g|png|webp|avif|bmp|gif)$/i.test(file.name);
      if (!isImageMime) continue;
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(new Error("Read error"));
          reader.readAsDataURL(file);
        });
        const img = await loadHtmlImage(dataUrl);
        nextItems.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          dataUrl,
          rotation: 0,
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      } catch {
        failedFiles.push(file.name);
      }
    }
    if (nextItems.length > 0) {
      setImgItems((prev) => [...prev, ...nextItems]);
    }
    if (failedFiles.length > 0) {
      setErrorMsg(`Could not load image(s): ${failedFiles.slice(0, 3).join(", ")}`);
    }
  };

  const handleBuildImagesPdf = async () => {
    if (imgItems.length === 0) return;
    clearFeedback();
    setBusy(true);
    setProgressPct(45);
    setProgressText("Building clean A4 PDF from images...");
    try {
      const bytes = await imagesToPdf(imgItems, {
        pageSize: imgPageSize,
        orientation: imgOrientation,
        marginMm: imgMarginMm,
        enhanceDocument: imgEnhanceDoc,
        grayscale: imgGrayscale,
        quality: imgQuality / 100,
      });
      setGeneratedImgPdf(bytes);
      downloadPdfBytes(bytes, `Scanned_Documents_${imgItems.length}_Pages.pdf`);
      setSuccessMsg(`Created ${imgItems.length}-page PDF (${formatBytes(bytes.byteLength)}).`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to generate PDF from images.");
    } finally {
      setBusy(false);
    }
  };

  const handleLoadPdfToImg = async (file: File | null) => {
    if (!file) return;
    clearFeedback();
    for (const img of extractedImages) URL.revokeObjectURL(img.previewUrl);
    setExtractedImages([]);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectPdfBytes(bytes);
      if (info.isEncrypted && info.pageCount === 0) {
        setPendingLockedPdf({ name: file.name, bytes, size: bytes.byteLength });
        setErrorMsg("This PDF is locked. Unlock it first in Lock / Unlock.");
        return;
      }
      setPdfToImgFile({ name: file.name, bytes, pageCount: info.pageCount, size: bytes.byteLength });
      setPdfToImgRange("");
    } catch {
      setErrorMsg("Could not read this PDF file.");
    }
  };

  const handleRunPdfToImg = async () => {
    if (!pdfToImgFile) return;
    clearFeedback();
    for (const img of extractedImages) URL.revokeObjectURL(img.previewUrl);
    setExtractedImages([]);
    setBusy(true);
    setProgressPct(10);
    setProgressText("Rendering PDF pages to images...");
    try {
      const imgs = await pdfToImages(pdfToImgFile.bytes, {
        format: pdfToImgFormat,
        dpi: pdfToImgDpi,
        quality: 0.92,
        pageRange: pdfToImgRange,
        onProgress: (pct, status) => {
          setProgressPct(pct);
          setProgressText(status);
        },
      });
      setExtractedImages(imgs);
      setSuccessMsg(`Extracted ${imgs.length} image(s) at ${pdfToImgDpi} DPI. Download individually or all as ZIP.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to extract images from PDF.");
    } finally {
      setBusy(false);
    }
  };

  // ==========================================
  // 5. ORGANIZE / ROTATE / DELETE HANDLERS
  // ==========================================
  const handleLoadOrgFile = async (file: File | null) => {
    if (!file) return;
    clearFeedback();
    setOrgSavedBytes(null);
    setBusy(true);
    setProgressPct(25);
    setProgressText("Rendering page thumbnails...");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectPdfBytes(bytes);
      if (info.isEncrypted && info.pageCount === 0) {
        setPendingLockedPdf({ name: file.name, bytes, size: bytes.byteLength });
        setErrorMsg("This PDF is password-protected. Unlock it first in Lock / Unlock.");
        setBusy(false);
        return;
      }
      const thumbs = await renderPdfThumbnails(bytes, 180, undefined, 120);
      setOrgFile({ name: file.name, bytes, size: bytes.byteLength });
      const items: OrganizePageItem[] = thumbs.map((t) => ({
        uid: `p-${t.pageNumber}-${Math.random().toString(36).slice(2, 6)}`,
        originalPageIndex: t.pageNumber - 1,
        pageNumber: t.pageNumber,
        thumbUrl: t.dataUrl,
        rotationDelta: 0,
      }));
      // Preserve pages beyond 120 so large PDFs never lose trailing pages when saving
      for (let p = thumbs.length + 1; p <= info.pageCount; p++) {
        items.push({
          uid: `p-${p}-${Math.random().toString(36).slice(2, 6)}`,
          originalPageIndex: p - 1,
          pageNumber: p,
          thumbUrl: "",
          rotationDelta: 0,
        });
      }
      setOrgPages(items);
    } catch {
      setErrorMsg("Could not load PDF pages.");
    } finally {
      setBusy(false);
    }
  };

  const moveOrgPage = (from: number, to: number) => {
    if (to < 0 || to >= orgPages.length || from === to) return;
    setOrgPages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setOrgSavedBytes(null);
  };

  const rotateOrgPage = (idx: number, delta: number) => {
    setOrgPages((prev) =>
      prev.map((p, i) => (i === idx ? { ...p, rotationDelta: (p.rotationDelta + delta + 360) % 360 } : p))
    );
    setOrgSavedBytes(null);
  };

  const rotateAllOrgPages = (delta: number) => {
    setOrgPages((prev) => prev.map((p) => ({ ...p, rotationDelta: (p.rotationDelta + delta + 360) % 360 })));
    setOrgSavedBytes(null);
  };

  const deleteOrgPage = (idx: number) => {
    if (orgPages.length <= 1) {
      setErrorMsg("At least 1 page must remain in the document.");
      return;
    }
    setOrgPages((prev) => prev.filter((_, i) => i !== idx));
    setOrgSavedBytes(null);
  };

  const handleSaveOrganizedPdf = async () => {
    if (!orgFile || orgPages.length === 0) return;
    clearFeedback();
    setBusy(true);
    setProgressPct(55);
    setProgressText("Saving reorganized vector PDF...");
    try {
      const outBytes = await organizePdfPages(
        orgFile.bytes,
        orgPages.map((p) => ({
          originalPageIndex: p.originalPageIndex,
          rotationDelta: p.rotationDelta,
        }))
      );
      setOrgSavedBytes(outBytes);
      const outName = orgFile.name.replace(/\.pdf$/i, "") + "_organized.pdf";
      downloadPdfBytes(outBytes, outName);
      setSuccessMsg(`Saved ${orgPages.length} organized page(s) (${formatBytes(outBytes.byteLength)}).`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to save organized PDF.");
    } finally {
      setBusy(false);
    }
  };

  // ==========================================
  // 6. SECURITY (LOCK / UNLOCK) HANDLERS
  // ==========================================
  const handleLoadSecFile = async (file: File | null) => {
    if (!file) return;
    clearFeedback();
    setSecResultBytes(null);
    setSecResultName("");
    setLockPassword("");
    setLockConfirm("");
    setUnlockPassword("");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectPdfBytes(bytes);
      setSecFile({
        name: file.name,
        bytes,
        size: bytes.byteLength,
        isEncrypted: info.isEncrypted,
        pageCount: info.pageCount,
      });
      if (info.isEncrypted) {
        setSecMode("unlock");
      }
    } catch {
      setErrorMsg("Could not read this PDF file.");
    }
  };

  const handleRunProtect = async () => {
    if (!secFile) return;
    clearFeedback();
    if (secFile.isEncrypted) {
      setErrorMsg("This PDF is already password-protected. Unlock it first before setting a new password.");
      return;
    }
    if (!lockPassword.trim()) {
      setErrorMsg("Enter a password to protect this PDF.");
      return;
    }
    if (lockPassword !== lockConfirm) {
      setErrorMsg("Passwords do not match.");
      return;
    }
    setBusy(true);
    setProgressPct(50);
    setProgressText(`Encrypting with ${lockAlgorithm}...`);
    try {
      const outBytes = await protectPdfDocument(secFile.bytes, {
        userPassword: lockPassword,
        algorithm: lockAlgorithm,
        allowPrint,
        allowCopy,
        allowModify,
      });
      const outName = secFile.name.replace(/\.pdf$/i, "") + "_locked.pdf";
      setSecResultBytes(outBytes);
      setSecResultName(outName);
      downloadPdfBytes(outBytes, outName);
      setSuccessMsg(`Encrypted "${outName}" with ${lockAlgorithm} locally in your browser.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not encrypt this PDF.");
    } finally {
      setBusy(false);
    }
  };

  const handleRunUnlock = async () => {
    if (!secFile) return;
    clearFeedback();
    setBusy(true);
    setProgressPct(20);
    setProgressText("Verifying password & decrypting...");
    try {
      const result = await unlockPdfDocument(secFile.bytes, unlockPassword, (pct, status) => {
        setProgressPct(pct);
        setProgressText(status);
      });
      const outName = secFile.name.replace(/\.pdf$/i, "") + "_unlocked.pdf";
      setSecResultBytes(result.bytes);
      setSecResultName(outName);
      downloadPdfBytes(result.bytes, outName);
      setSuccessMsg(
        `Unlocked ${result.pageCount} page(s) (${result.mode === "vector" ? "lossless vector" : "high-DPI rebuilt"}) — password removed.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to unlock PDF.");
    } finally {
      setBusy(false);
    }
  };

  const passwordStrength =
    lockPassword.length === 0
      ? null
      : lockPassword.length >= 10 && /[A-Z]/.test(lockPassword) && /[0-9]/.test(lockPassword)
      ? { label: "Strong", color: "text-emerald-600 dark:text-emerald-400" }
      : lockPassword.length >= 6
      ? { label: "Moderate", color: "text-amber-600 dark:text-amber-400" }
      : { label: "Weak", color: "text-red-600 dark:text-red-400" };

  return (
    <div className="studio-enter flex min-h-0 w-full flex-1 flex-col gap-1.5 overflow-hidden md:flex-row md:gap-3">
      {/* LEFT TOOLKIT NAVIGATION SIDEBAR (Compact horizontal tool strip on mobile; vertical sidebar on md:+) */}
      <aside className="flex shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 md:h-full md:min-h-0 md:w-[235px] lg:w-[270px] xl:w-[290px]">
        <div className="relative md:flex md:min-h-0 md:flex-1 md:flex-col">
          <nav
            className="no-scrollbar flex min-h-0 flex-1 flex-row gap-1.5 overflow-x-auto p-1.5 pr-8 md:flex-col md:space-y-1 md:overflow-x-hidden md:overflow-y-auto md:p-2"
            aria-label="PDF Toolkit Tools"
          >
            {TOOL_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTool === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => {
                    setActiveTool(tab.id);
                    clearFeedback();
                  }}
                  className={`flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 md:min-h-0 md:w-full md:items-start md:gap-2.5 md:px-3 md:py-2.5 ${
                    isActive
                      ? "border-amber-300 bg-amber-50/90 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200"
                      : "border-transparent text-slate-700 hover:bg-slate-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 md:mt-0.5 md:h-4 md:w-4 ${
                      isActive ? "text-amber-600 dark:text-amber-400" : "text-slate-500 dark:text-zinc-400"
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="whitespace-nowrap text-xs font-semibold leading-tight md:truncate">
                      {tab.label}
                    </div>
                    <div className="mt-0.5 hidden truncate text-[11px] text-slate-500 dark:text-zinc-400 md:block">
                      {tab.shortDesc}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-white via-white/85 to-transparent dark:from-zinc-900 dark:via-zinc-900/85 md:hidden"
          />
        </div>

        <div className="hidden shrink-0 border-t border-slate-100 px-4 py-2.5 text-[11px] leading-relaxed text-slate-500 dark:border-zinc-800 dark:text-zinc-400 md:block">
          All Aadhaar, PAN, salary slip, and bank statement PDFs stay strictly on your device.
        </div>
      </aside>

      {/* RIGHT ACTIVE WORKBENCH */}
      <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        {/* Global Status / Progress / Feedback Bar */}
        {(busy || errorMsg || successMsg) && (
          <div className="shrink-0 border-b border-slate-100 px-4 py-2.5 dark:border-zinc-800">
            {busy && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-zinc-200">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
                    {progressText || "Processing..."}
                  </span>
                  <span className="font-mono text-amber-600 tabular-nums dark:text-amber-400">
                    {progressPct}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800"
                >
                  <div
                    className="h-full bg-amber-600 transition-all duration-200"
                    style={{ width: `${Math.max(5, progressPct)}%` }}
                  />
                </div>
              </div>
            )}

            {!busy && errorMsg && (
              <div className="studio-enter flex flex-wrap items-center justify-between gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
                <span className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {pendingLockedPdf && (
                    <button
                      type="button"
                      onClick={handleUnlockPendingPdf}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold cursor-pointer transition-colors"
                    >
                      <Unlock className="w-3 h-3" />
                      Unlock PDF Now →
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setPendingLockedPdf(null);
                    }}
                    className="text-red-500 hover:underline text-[11px] font-semibold cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {!busy && successMsg && (
              <div className="flex items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-lg px-3 py-2">
                <span className="flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  {successMsg}
                </span>
                <button
                  type="button"
                  onClick={() => setSuccessMsg(null)}
                  className="text-emerald-700 dark:text-emerald-400 hover:underline text-[11px] font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            )}
          </div>
        )}

        {/* MAIN TOOL BODY */}
        {activeTool === "edit" ? (
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center p-10 text-xs font-semibold text-slate-500 dark:text-zinc-400 gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                <span>Loading Interactive PDF Editor...</span>
              </div>
            }
          >
            <PdfEditorTool onSendToSignStudio={onSendToSignStudio} />
          </Suspense>
        ) : (
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {/* ==================== 1. MERGE PDF ==================== */}
          {activeTool === "merge" && (
            <div className="max-w-4xl mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                    Merge Multiple PDFs
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Combine unlimited PDFs into a single vector document · Drag rows to change page order
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap">
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add PDF Files</span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    multiple
                    onChange={(e) => {
                      handleAddMergeFiles(e.target.files);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {mergeItems.length === 0 ? (
                <label
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleAddMergeFiles(e.dataTransfer.files);
                  }}
                  className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-xl p-10 bg-slate-50/60 dark:bg-zinc-950/60 text-center cursor-pointer hover:border-amber-400 transition-colors"
                >
                  <Combine className="w-8 h-8 text-amber-600 mb-3" />
                  <span className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                    Drop 2 or more PDF files here
                  </span>
                  <span className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Or click to browse · Preserves original text, tables, and crisp vector clarity
                  </span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    multiple
                    onChange={(e) => {
                      handleAddMergeFiles(e.target.files);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                    <span>
                      {mergeItems.length} files · {mergeItems.reduce((s, f) => s + f.pageCount, 0)} total pages ·{" "}
                      {formatBytes(mergeItems.reduce((s, f) => s + f.sizeBytes, 0))}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMergeItems([]);
                        setMergedResult(null);
                      }}
                      className="text-red-600 dark:text-red-400 hover:underline font-sans font-semibold cursor-pointer"
                    >
                      Clear All
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                    {mergeItems.map((item, idx) => (
                      <div
                        key={item.id}
                        draggable
                        onDragStart={() => setDragMergeIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragMergeIdx !== null) moveMergeItem(dragMergeIdx, idx);
                          setDragMergeIdx(null);
                        }}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/40 cursor-grab active:cursor-grabbing"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-6 h-6 rounded-md bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 text-xs font-mono font-bold flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <FileText className="w-4 h-4 text-amber-600 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-800 dark:text-zinc-100 truncate">
                              {item.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                              {item.pageCount} page{item.pageCount === 1 ? "" : "s"} · {formatBytes(item.sizeBytes)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveMergeItem(idx, idx - 1)}
                            aria-label="Move up"
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mergeItems.length - 1}
                            onClick={() => moveMergeItem(idx, idx + 1)}
                            aria-label="Move down"
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMergeItems((prev) => prev.filter((x) => x.id !== item.id));
                              setMergedResult(null);
                            }}
                            aria-label="Remove file"
                            className="p-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-2">
                    <button
                      type="button"
                      disabled={busy || mergeItems.length < 2}
                      onClick={handleRunMerge}
                      className="px-5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <Combine className="w-4 h-4" />
                      <span>Merge &amp; Download PDF</span>
                    </button>

                    {mergedResult && onSendToSignStudio && (
                      <button
                        type="button"
                        onClick={() =>
                          handoffToSignStudio(mergedResult.bytes, `Merged_${mergedResult.totalPages}_Pages.pdf`)
                        }
                        className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <FileSignature className="w-3.5 h-3.5 text-amber-600" />
                        <span>Open in Sign &amp; Annotate</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ==================== 2. SPLIT PDF ==================== */}
          {activeTool === "split" && (
            <div className="w-full max-w-[1680px] mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                    Split &amp; Extract PDF Pages
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Extract specific pages, split every N pages into a ZIP, or burst every page separately
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{splitFile ? "Change PDF" : "Select PDF"}</span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => {
                      handleLoadSplitFile(e.target.files?.[0] || null);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {!splitFile ? (
                <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-xl p-10 bg-slate-50/60 dark:bg-zinc-950/60 text-center cursor-pointer hover:border-amber-400">
                  <Scissors className="w-8 h-8 text-amber-600 mb-3" />
                  <span className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                    Select a PDF to split or extract pages
                  </span>
                  <span className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Click thumbnails to pick pages or type ranges like 1-3, 5, 8-12
                  </span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => {
                      handleLoadSplitFile(e.target.files?.[0] || null);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl p-3">
                    <div className="text-xs">
                      <span className="font-bold text-slate-900 dark:text-zinc-100">{splitFile.name}</span>
                      <span className="text-slate-500 dark:text-zinc-400 font-mono tabular-nums ml-2">
                        {splitFile.pageCount} pages · {formatBytes(splitFile.size)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 p-1 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg">
                      {(
                        [
                          { id: "extract", label: "Extract Range" },
                          { id: "every-n", label: "Every N Pages (ZIP)" },
                          { id: "burst", label: "All Single Pages (ZIP)" },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSplitMode(m.id)}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                            splitMode === m.id
                              ? "bg-amber-700 text-white"
                              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {splitMode === "extract" && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-end gap-3">
                        <div className="flex-1 min-w-[220px]">
                          <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                            Page Range (e.g. 1-3, 5, 8-10)
                          </label>
                          <input
                            type="text"
                            value={splitRangeInput}
                            onChange={(e) => {
                              setSplitRangeInput(e.target.value);
                              const parsed = parsePageRange(e.target.value, splitFile.pageCount);
                              if (!parsed.error) setSplitSelectedPages(parsed.pages);
                            }}
                            placeholder={`1-${splitFile.pageCount}`}
                            className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const all = Array.from({ length: splitFile.pageCount }, (_, i) => i + 1);
                            setSplitSelectedPages(all);
                            setSplitRangeInput(`1-${splitFile.pageCount}`);
                          }}
                          className="px-3 py-2 text-xs font-semibold border border-slate-200 dark:border-zinc-700 rounded-lg hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSplitSelectedPages([]);
                            setSplitRangeInput("");
                          }}
                          className="px-3 py-2 text-xs font-semibold border border-slate-200 dark:border-zinc-700 rounded-lg hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>

                      {splitThumbs.length > 0 && (
                        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                          {splitThumbs.map((t) => {
                            const selected = splitSelectedPages.includes(t.pageNumber);
                            return (
                              <button
                                key={t.pageNumber}
                                type="button"
                                onClick={() => toggleSplitPage(t.pageNumber)}
                                className={`p-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                                  selected
                                    ? "border-amber-600 bg-amber-50/70 dark:bg-amber-950/30"
                                    : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:border-slate-300"
                                }`}
                              >
                                <div className="aspect-[3/4] bg-slate-100 dark:bg-zinc-900 rounded-lg overflow-hidden mb-1.5 flex items-center justify-center">
                                  <img src={t.dataUrl} alt={`Page ${t.pageNumber}`} className="w-full h-full object-contain" />
                                </div>
                                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums px-0.5">
                                  <span className={selected ? "font-bold text-amber-700 dark:text-amber-300" : "text-slate-600 dark:text-zinc-400"}>
                                    P.{t.pageNumber}
                                  </span>
                                  {selected && <Check className="w-3.5 h-3.5 text-amber-600" />}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {splitMode === "every-n" && (
                    <div className="max-w-sm space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                        Pages per split file
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={splitFile.pageCount}
                        value={splitChunkSize}
                        onChange={(e) => setSplitChunkSize(Math.max(1, parseInt(e.target.value, 10) || 1))}
                        className="w-32 px-3 py-2 text-xs font-mono border border-slate-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-950"
                      />
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                        Produces {Math.ceil(splitFile.pageCount / Math.max(1, splitChunkSize))} separate PDFs bundled into 1 ZIP download.
                      </p>
                    </div>
                  )}

                  {splitMode === "burst" && (
                    <p className="text-xs text-slate-600 dark:text-zinc-400">
                      Splits all {splitFile.pageCount} pages into {splitFile.pageCount} individual single-page PDFs packaged neatly in one ZIP archive.
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleRunSplit}
                      className="px-5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <Scissors className="w-4 h-4" />
                      <span>
                        {splitMode === "extract" ? "Extract & Download PDF" : "Split & Download ZIP"}
                      </span>
                    </button>

                    {splitLastResult && splitLastResult.fileCount === 1 && onSendToSignStudio && (
                      <button
                        type="button"
                        onClick={async () => {
                          const buf = new Uint8Array(await splitLastResult.blob.arrayBuffer());
                          handoffToSignStudio(buf, splitLastResult.filename);
                        }}
                        className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileSignature className="w-3.5 h-3.5 text-amber-600" />
                        <span>Open Extracted PDF in Sign Studio</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ==================== 3. COMPRESS PDF (MB -> KB) ==================== */}
          {activeTool === "compress" && (
            <div className="max-w-4xl mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                    PDF Compressor (MB → Exact Govt Portal KB)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Hit strict upload limits for EPFO, Income Tax, Tender, Scholarship &amp; Exam portals
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{compressFile ? "Change PDF" : "Select PDF"}</span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => {
                      handleLoadCompressFile(e.target.files?.[0] || null);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {!compressFile ? (
                <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-xl p-10 bg-slate-50/60 dark:bg-zinc-950/60 text-center cursor-pointer hover:border-amber-400">
                  <Minimize2 className="w-8 h-8 text-amber-600 mb-3" />
                  <span className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                    Upload a heavy PDF to shrink to exact KB
                  </span>
                  <span className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Adaptive DPI &amp; quality engine finds the sharpest readable PDF that fits under your KB limit
                  </span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => {
                      handleLoadCompressFile(e.target.files?.[0] || null);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl px-4 py-3 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="font-bold text-slate-900 dark:text-zinc-100 truncate">
                        {compressFile.name}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-zinc-400">
                      Original: <strong>{formatBytes(compressFile.size)}</strong> · {compressFile.pageCount} page(s)
                    </span>
                  </div>

                  {/* Mode selector */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { id: "target-kb", title: "Exact Target KB", desc: "Auto-fit portal limit" },
                        { id: "balanced", title: "Balanced", desc: "144 DPI office crisp" },
                        { id: "extreme", title: "Maximum Shrink", desc: "96 DPI smallest size" },
                        { id: "high", title: "High Clarity", desc: "185 DPI print-safe" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCompressMode(opt.id)}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                          compressMode === opt.id
                            ? "border-amber-600 bg-amber-50/70 dark:bg-amber-950/30"
                            : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/40"
                        }`}
                      >
                        <div className="text-xs font-bold text-slate-900 dark:text-zinc-100">{opt.title}</div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">{opt.desc}</div>
                      </button>
                    ))}
                  </div>

                  {compressMode === "target-kb" && (
                    <div className="space-y-3 p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700 dark:text-zinc-300">
                          Govt Portal Target Limit
                        </span>
                        <div className="flex items-center gap-2">
                          <label className="text-[11px] text-slate-500 dark:text-zinc-400">Custom KB:</label>
                          <input
                            type="number"
                            min={30}
                            max={20480}
                            value={targetKb}
                            onChange={(e) => setTargetKb(Math.max(30, parseInt(e.target.value, 10) || 200))}
                            className="w-24 px-2.5 py-1 text-xs font-mono font-bold border border-slate-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-900 text-right"
                          />
                          <span className="text-xs font-mono text-slate-500">KB</span>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                        {GOVT_KB_PRESETS.map((p) => (
                          <button
                            key={p.kb}
                            type="button"
                            onClick={() => setTargetKb(p.kb)}
                            className={`px-2 py-2 rounded-lg border text-center cursor-pointer transition-colors ${
                              targetKb === p.kb
                                ? "border-amber-700 bg-amber-700 text-white"
                                : "border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:border-amber-400"
                            }`}
                          >
                            <div className="text-xs font-mono font-bold">{p.label}</div>
                            <div className={`text-[11px] mt-0.5 ${targetKb === p.kb ? "text-amber-100" : "text-slate-500 dark:text-zinc-400"}`}>
                              {p.hint}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={compressGrayscale}
                      onChange={(e) => setCompressGrayscale(e.target.checked)}
                      className="w-4 h-4 accent-amber-600 cursor-pointer"
                    />
                    <span>
                      <strong>Crisp Grayscale Document Mode</strong> — strips color noise for 35–55% extra KB reduction on scanned forms
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleRunCompress}
                      className="px-5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <Minimize2 className="w-4 h-4" />
                      <span>Compress &amp; Download PDF</span>
                    </button>

                    {compressResult && onSendToSignStudio && (
                      <button
                        type="button"
                        onClick={() =>
                          handoffToSignStudio(
                            compressResult.bytes,
                            compressFile.name.replace(/\.pdf$/i, "") + "_compressed.pdf"
                          )
                        }
                        className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileSignature className="w-3.5 h-3.5 text-amber-600" />
                        <span>Open in Sign &amp; Annotate</span>
                      </button>
                    )}
                  </div>

                  {compressResult && (
                    <div className="grid grid-cols-3 gap-3 p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 font-mono tabular-nums">
                      <div>
                        <div className="text-[11px] font-sans text-slate-500 dark:text-zinc-400">Original</div>
                        <div className="text-sm font-bold text-slate-900 dark:text-zinc-100 mt-0.5">
                          {formatBytes(compressResult.originalSize)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-sans text-slate-500 dark:text-zinc-400">Compressed</div>
                        <div className={`text-sm font-bold mt-0.5 ${compressResult.hitTarget ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
                          {formatBytes(compressResult.compressedSize)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-sans text-slate-500 dark:text-zinc-400">Saved</div>
                        <div className="text-sm font-bold text-slate-900 dark:text-zinc-100 mt-0.5">
                          {compressResult.savedPercent.toFixed(1)}%
                        </div>
                      </div>
                      <div className="col-span-3 pt-2 border-t border-slate-200 dark:border-zinc-800 text-[11px] font-sans text-slate-600 dark:text-zinc-400">
                        {compressResult.methodNote}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ==================== 4. IMAGES <-> PDF ==================== */}
          {activeTool === "convert" && (
            <div className="w-full max-w-[1680px] mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                    Images ↔ PDF Converter
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Turn mobile bill/document photos into a clean A4 PDF, or export PDF pages as high-DPI JPG/PNG
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setConvertDir("img-to-pdf");
                      clearFeedback();
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      convertDir === "img-to-pdf"
                        ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                        : "text-slate-600 dark:text-zinc-400"
                    }`}
                  >
                    Images → A4 PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConvertDir("pdf-to-img");
                      clearFeedback();
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      convertDir === "pdf-to-img"
                        ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                        : "text-slate-600 dark:text-zinc-400"
                    }`}
                  >
                    PDF → JPG / PNG
                  </button>
                </div>
              </div>

              {convertDir === "img-to-pdf" ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 dark:text-zinc-400">Page:</span>
                      <select
                        value={imgPageSize}
                        onChange={(e) => setImgPageSize(e.target.value as any)}
                        className="px-2 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold"
                      >
                        <option value="a4">A4 (210×297 mm)</option>
                        <option value="letter">Letter</option>
                        <option value="fit">Fit Image</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 dark:text-zinc-400">Orientation:</span>
                      <select
                        value={imgOrientation}
                        onChange={(e) => setImgOrientation(e.target.value as any)}
                        className="px-2 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold"
                      >
                        <option value="auto">Auto</option>
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 dark:text-zinc-400">Margin:</span>
                      <select
                        value={imgMarginMm}
                        onChange={(e) => setImgMarginMm(Number(e.target.value))}
                        className="px-2 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold font-mono"
                      >
                        <option value={0}>0 mm</option>
                        <option value={5}>5 mm</option>
                        <option value={8}>8 mm</option>
                        <option value={12}>12 mm</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={imgEnhanceDoc}
                        onChange={(e) => setImgEnhanceDoc(e.target.checked)}
                        className="accent-amber-600"
                      />
                      <span className="font-semibold">Clean White Paper Scan</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={imgGrayscale}
                        onChange={(e) => setImgGrayscale(e.target.checked)}
                        className="accent-amber-600"
                      />
                      <span>B&amp;W</span>
                    </label>
                    <div className="flex items-center gap-1.5 ml-auto font-mono tabular-nums">
                      <span className="font-sans text-slate-500">Quality:</span>
                      <input
                        type="range"
                        min={55}
                        max={95}
                        value={imgQuality}
                        onChange={(e) => setImgQuality(Number(e.target.value))}
                        className="w-20 accent-amber-600"
                      />
                      <span>{imgQuality}%</span>
                    </div>
                  </div>

                  {imgItems.length === 0 ? (
                    <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-xl p-10 bg-slate-50/60 dark:bg-zinc-950/60 text-center cursor-pointer hover:border-amber-400">
                      <Images className="w-8 h-8 text-amber-600 mb-3" />
                      <span className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                        Upload photos of documents, bills, or certificates
                      </span>
                      <span className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                        JPG, PNG, WebP · Auto white-balance turns phone captures into crisp A4 pages
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => {
                          handleAddConvertImages(e.target.files);
                          e.target.value = "";
                        }}
                        className="hidden"
                      />
                    </label>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                          {imgItems.length} image(s) ready
                        </span>
                        <div className="flex items-center gap-2">
                          <label className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer flex items-center gap-1">
                            <Plus className="w-3.5 h-3.5" /> Add More
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              onChange={(e) => {
                                handleAddConvertImages(e.target.files);
                                e.target.value = "";
                              }}
                              className="hidden"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setImgItems([]);
                              setGeneratedImgPdf(null);
                            }}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                        {imgItems.map((item, idx) => (
                          <div
                            key={item.id}
                            className="border border-slate-200 dark:border-zinc-800 rounded-xl p-2 bg-white dark:bg-zinc-950 space-y-2"
                          >
                            <div className="aspect-[3/4] bg-slate-100 dark:bg-zinc-900 rounded-lg overflow-hidden flex items-center justify-center">
                              <img
                                src={item.dataUrl}
                                alt={item.name}
                                className="max-w-full max-h-full object-contain transition-transform"
                                style={{ transform: `rotate(${item.rotation}deg)` }}
                              />
                            </div>
                            <div className="flex items-center justify-between gap-1 text-[11px]">
                              <span className="font-mono font-bold text-slate-600 dark:text-zinc-400">
                                #{idx + 1}
                              </span>
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => {
                                    setImgItems((prev) => {
                                      const n = [...prev];
                                      [n[idx - 1], n[idx]] = [n[idx], n[idx - 1]];
                                      return n;
                                    });
                                  }}
                                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                                  title="Move left"
                                >
                                  <ArrowLeft className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === imgItems.length - 1}
                                  onClick={() => {
                                    setImgItems((prev) => {
                                      const n = [...prev];
                                      [n[idx + 1], n[idx]] = [n[idx], n[idx + 1]];
                                      return n;
                                    });
                                  }}
                                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                                  title="Move right"
                                >
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setImgItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id ? { ...x, rotation: (x.rotation + 90) % 360 } : x
                                      )
                                    )
                                  }
                                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                                  title="Rotate 90°"
                                >
                                  <RotateCw className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setImgItems((prev) => prev.filter((x) => x.id !== item.id))}
                                  className="p-1 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                                  title="Remove"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleBuildImagesPdf}
                          className="px-5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                        >
                          <Download className="w-4 h-4" />
                          <span>Create &amp; Download PDF ({imgItems.length} pages)</span>
                        </button>
                        {generatedImgPdf && onSendToSignStudio && (
                          <button
                            type="button"
                            onClick={() => handoffToSignStudio(generatedImgPdf, "Scanned_Documents.pdf")}
                            className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 flex items-center gap-1.5 cursor-pointer"
                          >
                            <FileSignature className="w-3.5 h-3.5 text-amber-600" />
                            <span>Open in Sign &amp; Annotate</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {!pdfToImgFile ? (
                    <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-xl p-10 bg-slate-50/60 dark:bg-zinc-950/60 text-center cursor-pointer hover:border-amber-400">
                      <FileText className="w-8 h-8 text-amber-600 mb-3" />
                      <span className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                        Select a PDF to convert pages to JPG or PNG
                      </span>
                      <span className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                        Up to 300 DPI print quality · Download individual pages or 1-click ZIP bundle
                      </span>
                      <input
                        type="file"
                        accept=".pdf,application/pdf"
                        onChange={(e) => {
                          handleLoadPdfToImg(e.target.files?.[0] || null);
                          e.target.value = "";
                        }}
                        className="hidden"
                      />
                    </label>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs">
                        <div>
                          <span className="font-bold text-slate-900 dark:text-zinc-100">{pdfToImgFile.name}</span>
                          <span className="font-mono tabular-nums text-slate-500 ml-2">
                            {pdfToImgFile.pageCount} pages · {formatBytes(pdfToImgFile.size)}
                          </span>
                        </div>
                        <label className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold cursor-pointer">
                          Change PDF
                          <input
                            type="file"
                            accept=".pdf,application/pdf"
                            onChange={(e) => {
                              handleLoadPdfToImg(e.target.files?.[0] || null);
                              e.target.value = "";
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>

                      <div className="flex flex-wrap items-end gap-3 text-xs">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Format</label>
                          <select
                            value={pdfToImgFormat}
                            onChange={(e) => setPdfToImgFormat(e.target.value as any)}
                            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-semibold"
                          >
                            <option value="jpeg">JPG (Compact)</option>
                            <option value="png">PNG (Lossless)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Resolution</label>
                          <select
                            value={pdfToImgDpi}
                            onChange={(e) => setPdfToImgDpi(Number(e.target.value))}
                            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono font-semibold"
                          >
                            <option value={150}>150 DPI (Web)</option>
                            <option value={200}>200 DPI (Office)</option>
                            <option value={300}>300 DPI (Print)</option>
                          </select>
                        </div>
                        <div className="flex-1 min-w-[180px]">
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            Pages (blank = all {pdfToImgFile.pageCount})
                          </label>
                          <input
                            type="text"
                            value={pdfToImgRange}
                            onChange={(e) => setPdfToImgRange(e.target.value)}
                            placeholder={`e.g. 1-3, ${pdfToImgFile.pageCount}`}
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleRunPdfToImg}
                          className="px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-bold cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          Extract Images
                        </button>
                      </div>

                      {extractedImages.length > 0 && (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-slate-700 dark:text-zinc-300 font-mono tabular-nums">
                              {extractedImages.length} image(s) extracted
                            </span>
                            <button
                              type="button"
                              onClick={() => bundleImagesAsZip(extractedImages, pdfToImgFile.name)}
                              className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-zinc-100 dark:text-zinc-950 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Archive className="w-3.5 h-3.5" />
                              <span>Download All as ZIP</span>
                            </button>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                            {extractedImages.map((img) => (
                              <div
                                key={img.pageNumber}
                                className="border border-slate-200 dark:border-zinc-800 rounded-xl p-2 bg-white dark:bg-zinc-950 space-y-2"
                              >
                                <div className="aspect-[3/4] bg-slate-100 dark:bg-zinc-900 rounded-lg overflow-hidden flex items-center justify-center">
                                  <img src={img.previewUrl} alt={img.filename} className="w-full h-full object-contain" />
                                </div>
                                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                                  <span className="text-slate-600 dark:text-zinc-400">
                                    P.{img.pageNumber} · {formatBytes(img.sizeBytes)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => downloadBlob(img.blob, img.filename)}
                                    className="text-amber-600 dark:text-amber-400 font-sans font-semibold hover:underline cursor-pointer"
                                  >
                                    Save
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ==================== 5. ORGANIZE / ROTATE / DELETE ==================== */}
          {activeTool === "organize" && (
            <div className="w-full max-w-[1680px] mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                    Organize, Rotate &amp; Delete PDF Pages
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Drag-and-drop cards to reorder pages, straighten upside-down scans, or remove blank pages losslessly
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{orgFile ? "Change PDF" : "Select PDF"}</span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => {
                      handleLoadOrgFile(e.target.files?.[0] || null);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {!orgFile ? (
                <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-xl p-10 bg-slate-50/60 dark:bg-zinc-950/60 text-center cursor-pointer hover:border-amber-400">
                  <LayoutGrid className="w-8 h-8 text-amber-600 mb-3" />
                  <span className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                    Open a PDF to visually organize pages
                  </span>
                  <span className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Zero quality loss — modifies page tree &amp; rotation flags directly
                  </span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => {
                      handleLoadOrgFile(e.target.files?.[0] || null);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl p-3 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-zinc-200">
                      {orgFile.name} · <span className="font-mono tabular-nums">{orgPages.length} pages kept</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => rotateAllOrgPages(-90)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold flex items-center gap-1 cursor-pointer hover:bg-slate-100 dark:hover:bg-zinc-800"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Rotate All Left
                      </button>
                      <button
                        type="button"
                        onClick={() => rotateAllOrgPages(90)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold flex items-center gap-1 cursor-pointer hover:bg-slate-100 dark:hover:bg-zinc-800"
                      >
                        <RotateCw className="w-3.5 h-3.5" /> Rotate All Right
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setOrgPages((prev) =>
                            [...prev].sort((a, b) => a.pageNumber - b.pageNumber).map((p) => ({ ...p, rotationDelta: 0 }))
                          )
                        }
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold flex items-center gap-1 cursor-pointer hover:bg-slate-100 dark:hover:bg-zinc-800"
                      >
                        <RefreshCcw className="w-3 h-3" /> Reset Rotation
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                    {orgPages.map((p, idx) => (
                      <div
                        key={p.uid}
                        draggable
                        onDragStart={() => setDragOrgIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragOrgIdx !== null) moveOrgPage(dragOrgIdx, idx);
                          setDragOrgIdx(null);
                        }}
                        className="border border-slate-200 dark:border-zinc-800 rounded-xl p-2 bg-white dark:bg-zinc-950 space-y-2 cursor-grab active:cursor-grabbing hover:border-amber-400 transition-colors"
                      >
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                          <span className="font-bold text-slate-800 dark:text-zinc-200">
                            #{idx + 1}
                          </span>
                          <span>
                            Orig P.{p.pageNumber}
                            {p.rotationDelta ? ` · ${p.rotationDelta}°` : ""}
                          </span>
                        </div>
                        <div className="aspect-[3/4] bg-slate-100 dark:bg-zinc-900 rounded-lg overflow-hidden flex items-center justify-center p-1">
                          {p.thumbUrl ? (
                            <img
                              src={p.thumbUrl}
                              alt={`Page ${p.pageNumber}`}
                              className="max-w-full max-h-full object-contain transition-transform duration-150"
                              style={{ transform: `rotate(${p.rotationDelta}deg)` }}
                            />
                          ) : (
                            <div className="text-center text-[11px] font-mono text-slate-500 dark:text-zinc-400">
                              <FileText className="w-6 h-6 mx-auto mb-1 opacity-50" />
                              Page {p.pageNumber}
                            </div>
                          )}
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveOrgPage(idx, idx - 1)}
                            title="Move left"
                            className="p-1 rounded border border-slate-200 dark:border-zinc-800 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowLeft className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orgPages.length - 1}
                            onClick={() => moveOrgPage(idx, idx + 1)}
                            title="Move right"
                            className="p-1 rounded border border-slate-200 dark:border-zinc-800 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowRight className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => rotateOrgPage(idx, 90)}
                            title="Rotate 90° clockwise"
                            className="p-1 rounded border border-slate-200 dark:border-zinc-800 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <RotateCw className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteOrgPage(idx)}
                            title="Delete page"
                            className="p-1 rounded border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 flex items-center justify-center hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSaveOrganizedPdf}
                      className="px-5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <Download className="w-4 h-4" />
                      <span>Save Organized PDF</span>
                    </button>
                    {orgSavedBytes && onSendToSignStudio && (
                      <button
                        type="button"
                        onClick={() =>
                          handoffToSignStudio(orgSavedBytes, orgFile.name.replace(/\.pdf$/i, "") + "_organized.pdf")
                        }
                        className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileSignature className="w-3.5 h-3.5 text-amber-600" />
                        <span>Open in Sign &amp; Annotate</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ==================== 6. LOCK / UNLOCK PDF ==================== */}
          {activeTool === "security" && (
            <div className="max-w-3xl mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                    Password Protect &amp; Unlock PDF
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Encrypt official documents with AES-256 or remove passwords from Aadhaar, bank statements &amp; salary slips
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setSecMode("lock");
                      clearFeedback();
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      secMode === "lock"
                        ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                        : "text-slate-600 dark:text-zinc-400"
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" /> Protect (Lock)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSecMode("unlock");
                      clearFeedback();
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      secMode === "unlock"
                        ? "bg-white dark:bg-zinc-800 text-amber-600 dark:text-amber-400 shadow-xs"
                        : "text-slate-600 dark:text-zinc-400"
                    }`}
                  >
                    <Unlock className="w-3.5 h-3.5" /> Unlock PDF
                  </button>
                </div>
              </div>

              {!secFile ? (
                <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-xl p-10 bg-slate-50/60 dark:bg-zinc-950/60 text-center cursor-pointer hover:border-amber-400">
                  {secMode === "lock" ? (
                    <Lock className="w-8 h-8 text-amber-600 mb-3" />
                  ) : (
                    <Unlock className="w-8 h-8 text-amber-600 mb-3" />
                  )}
                  <span className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                    {secMode === "lock"
                      ? "Select a PDF to password-protect locally"
                      : "Select a locked PDF (e-Aadhaar, Bank Statement, Salary Slip)"}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Passwords are processed strictly inside your browser — never sent over the internet
                  </span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => {
                      handleLoadSecFile(e.target.files?.[0] || null);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="font-bold text-slate-900 dark:text-zinc-100 truncate">
                        {secFile.name}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        · {formatBytes(secFile.size)}
                        {secFile.isEncrypted ? " · Encrypted" : ` · ${secFile.pageCount} pages`}
                      </span>
                    </div>
                    <label className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-semibold cursor-pointer">
                      Change PDF
                      <input
                        type="file"
                        accept=".pdf,application/pdf"
                        onChange={(e) => {
                          handleLoadSecFile(e.target.files?.[0] || null);
                          e.target.value = "";
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>

                  {secMode === "lock" ? (
                    <div className="space-y-4 p-4 rounded-xl border border-slate-200 dark:border-zinc-800">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                              Open Password
                            </label>
                            {passwordStrength && (
                              <span className={`text-[11px] font-semibold ${passwordStrength.color}`}>
                                {passwordStrength.label}
                              </span>
                            )}
                          </div>
                          <div className="relative">
                            <input
                              type={showPasswordText ? "text" : "password"}
                              value={lockPassword}
                              onChange={(e) => setLockPassword(e.target.value)}
                              placeholder="Enter strong password"
                              className="w-full px-3 py-2 pr-9 text-xs border border-slate-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-950 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPasswordText((v) => !v)}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                              aria-label="Toggle password visibility"
                            >
                              {showPasswordText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                            Confirm Password
                          </label>
                          <input
                            type={showPasswordText ? "text" : "password"}
                            value={lockConfirm}
                            onChange={(e) => setLockConfirm(e.target.value)}
                            placeholder="Re-enter password"
                            className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-950 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                            Encryption Standard
                          </label>
                          <select
                            value={lockAlgorithm}
                            onChange={(e) => setLockAlgorithm(e.target.value as any)}
                            className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-950 font-semibold"
                          >
                            <option value="AES-256">AES-256 (Recommended · Modern PDF 2.0)</option>
                            <option value="AES-128">AES-128 (Legacy Govt Reader Compatible)</option>
                          </select>
                        </div>

                        <div className="space-y-1.5 text-xs">
                          <span className="block font-semibold text-slate-700 dark:text-zinc-300">
                            Document Permissions
                          </span>
                          <div className="flex flex-wrap gap-3 pt-1">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input type="checkbox" checked={allowPrint} onChange={(e) => setAllowPrint(e.target.checked)} className="accent-amber-600" />
                              <span>Allow Print</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input type="checkbox" checked={allowCopy} onChange={(e) => setAllowCopy(e.target.checked)} className="accent-amber-600" />
                              <span>Allow Copy</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input type="checkbox" checked={allowModify} onChange={(e) => setAllowModify(e.target.checked)} className="accent-amber-600" />
                              <span>Allow Edit</span>
                            </label>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleRunProtect}
                        className="px-5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                      >
                        <Lock className="w-4 h-4" />
                        <span>Encrypt &amp; Download Locked PDF</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4 p-4 rounded-xl border border-slate-200 dark:border-zinc-800">
                      <div className="max-w-md space-y-1.5">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                          Current PDF Password
                        </label>
                        <div className="relative">
                          <input
                            type={showPasswordText ? "text" : "password"}
                            value={unlockPassword}
                            onChange={(e) => setUnlockPassword(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleRunUnlock();
                            }}
                            placeholder="e.g. FIRST 4 LETTERS + BIRTH YEAR for e-Aadhaar"
                            className="w-full px-3 py-2 pr-9 text-xs border border-slate-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-950 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus:border-amber-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPasswordText((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                            aria-label="Toggle password visibility"
                          >
                            {showPasswordText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                          Saves a permanent password-free copy so you never have to re-type the password when printing or uploading.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={busy || !unlockPassword}
                          onClick={handleRunUnlock}
                          className="px-5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                        >
                          <Unlock className="w-4 h-4" />
                          <span>Unlock &amp; Download PDF</span>
                        </button>

                        {secResultBytes && secMode === "unlock" && onSendToSignStudio && (
                          <button
                            type="button"
                            onClick={() => handoffToSignStudio(secResultBytes, secResultName || "Unlocked.pdf")}
                            className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 flex items-center gap-1.5 cursor-pointer"
                          >
                            <FileSignature className="w-3.5 h-3.5 text-amber-600" />
                            <span>Open Unlocked PDF in Sign Studio</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        )}
      </section>
    </div>
  );
};

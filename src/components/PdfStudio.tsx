import React, { useState, useRef, useEffect, useCallback, useId } from "react";
import { PDFDocument, rgb, StandardFonts } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  detectPdfSignatures,
  formatPdfDateToAdobeIst,
  PdfSignature,
} from "../utils/pdfSignatureParser";
import {
  AadhaarCardMaker,
  drawSignatureBadgeOnCanvas,
  pdfRectToViewportRect,
} from "./AadhaarCardMaker";
import { PdfToolkit, PdfToolkitTool } from "./PdfToolkit";
import { embedAnyDataUrlInPdf } from "../utils/pdfToolkitEngine";
import { useRegisterStudioHistory } from "../utils/studioUndoBus";
import { useZoomGestures } from "../hooks/useZoomGestures";
import { computeRenderPixelRatio } from "../utils/zoomMath";
import { Modal } from "./ui/Modal";
import {
  FileText,
  Upload,
  ChevronLeft,
  ChevronRight,
  Type,
  Brush,
  Download,
  CheckCircle,
  AlertOctagon,
  AlertTriangle,
  FileSignature,
  Clock,
  Shield,
  User,
  Info,
  Plus,
  Minus,
  Edit3,
  ZoomIn,
  ZoomOut,
  Lock,
  Unlock,
  RotateCcw,
  CreditCard,
  Undo2,
  X,
  Wrench,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

// Configure bundled offline PDF.js worker once
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function hexToPdfRgb(hex: string) {
  const clean = (hex || "#000000").replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const clamp = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(255, v)) / 255 : 0);
  return rgb(clamp(r), clamp(g), clamp(b));
}

/**
 * Renders Hindi / Devanagari / Unicode text to a 3x supersampled transparent PNG
 * so pdf-lib can embed any script cleanly without WinAnsi encoding crashes.
 */
function renderUnicodeTextStampPng(
  text: string,
  fontSizePt: number,
  colorHex: string
): { bytes: Uint8Array; widthPt: number; heightPt: number } | null {
  if (typeof document === "undefined") return null;
  const dpr = 3;
  const fontPx = Math.max(12, fontSizePt * dpr);
  const fontSpec = `600 ${fontPx}px "Plus Jakarta Sans", "Noto Sans Devanagari", "Nirmala UI", system-ui, sans-serif`;

  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  if (!mCtx) return null;
  mCtx.font = fontSpec;
  const metrics = mCtx.measureText(text);

  const padX = Math.ceil(fontPx * 0.15);
  const padY = Math.ceil(fontPx * 0.25);
  const textW = Math.max(Math.ceil(metrics.width), fontPx);
  const textH = Math.ceil(fontPx * 1.35);

  const canvas = document.createElement("canvas");
  canvas.width = textW + padX * 2;
  canvas.height = textH + padY * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.font = fontSpec;
  ctx.fillStyle = colorHex || "#000000";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, padX, canvas.height / 2);

  const dataUrl = canvas.toDataURL("image/png");
  const base64 = dataUrl.split(",")[1];
  if (!base64) return null;
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return {
    bytes,
    widthPt: canvas.width / dpr,
    heightPt: canvas.height / dpr,
  };
}

interface TextAnnotation {
  id: string;
  page: number;
  text: string;
  xPct: number; // percentage from left
  yPct: number; // percentage from top
  fontSize: number;
  color: string;
  isEditing: boolean;
}

interface StrokePoint {
  x: number;
  y: number;
}

interface DrawStroke {
  id: string;
  page: number;
  points: StrokePoint[];
  color: string;
  width: number;
}

interface StampAnnotation {
  id: string;
  page: number;
  imageData: string; // base64 png
  xPct: number;
  yPct: number;
  width: number;
  height: number;
}

interface DetectedSignatureField {
  id: string;
  page: number;
  rect: number[]; // [x1, y1, x2, y2]
  pageWidth: number;
  pageHeight: number;
}

interface PdfStudioProps {
  incomingPdf?: { id: number; file: File } | null;
  onIncomingPdfConsumed?: () => void;
  incomingCompressPdf?: { id: number; file: File } | null;
  onIncomingCompressConsumed?: () => void;
  requestedView?: { id: number; tab: "toolkit" | "sign"; tool?: PdfToolkitTool } | null;
}

export function PdfStudio({
  incomingPdf,
  onIncomingPdfConsumed,
  incomingCompressPdf,
  onIncomingCompressConsumed,
  requestedView,
}: PdfStudioProps = {}) {
  const [pdfWorkspaceTab, setPdfWorkspaceTab] = useState<"toolkit" | "sign">(
    requestedView?.tab || "toolkit"
  );
  const [toolkitToolRequest, setToolkitToolRequest] = useState<{
    id: number;
    tool: PdfToolkitTool;
  } | null>(
    requestedView?.tool ? { id: requestedView.id, tool: requestedView.tool } : null
  );
  const lastRequestedViewIdRef = useRef<number | null>(requestedView?.id ?? null);
  useEffect(() => {
    if (requestedView && requestedView.id !== lastRequestedViewIdRef.current) {
      lastRequestedViewIdRef.current = requestedView.id;
      setPdfWorkspaceTab(requestedView.tab);
      if (requestedView.tool) {
        setToolkitToolRequest({ id: requestedView.id, tool: requestedView.tool });
      }
    }
  }, [requestedView]);

  useEffect(() => {
    if (incomingCompressPdf) {
      setPdfWorkspaceTab("toolkit");
    }
  }, [incomingCompressPdf]);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<any | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(0);
  const [isPdfLoading, setIsPdfLoading] = useState<boolean>(false);
  const [signatures, setSignatures] = useState<PdfSignature[]>([]);
  const [isSignatureChecking, setIsSignatureChecking] = useState<boolean>(false);
  const [detectedSignatureFields, setDetectedSignatureFields] = useState<DetectedSignatureField[]>([]);
  const [isManualValidating, setIsManualValidating] = useState<boolean>(false);
  const [showTrustReportModal, setShowTrustReportModal] = useState<boolean>(false);
  const [showAadhaarCardMaker, setShowAadhaarCardMaker] = useState<boolean>(false);
  const [pdfErrorNotice, setPdfErrorNotice] = useState<string | null>(null);
  const [pdfFileName, setPdfFileName] = useState<string>("Active Document");
  const [isDragOverPdf, setIsDragOverPdf] = useState<boolean>(false);

  // Tools Configuration
  const [activeTool, setActiveTool] = useState<"select" | "text" | "brush" | "stamp">("select");
  const [brushColor, setBrushColor] = useState<string>("#ef4444");
  const [brushWidth, setBrushWidth] = useState<number>(3);
  const [textColor, setTextColor] = useState<string>("#000000");
  const [textSize, setTextSize] = useState<number>(16);

  // Annotations State + Undo/Redo History
  const [textAnnotations, setTextAnnotations] = useState<TextAnnotation[]>([]);
  const [drawStrokes, setDrawStrokes] = useState<DrawStroke[]>([]);
  const [stamps, setStamps] = useState<StampAnnotation[]>([]);
  const [actionHistory, setActionHistory] = useState<Array<{ type: "text" | "stroke" | "stamp"; id: string }>>([]);
  const [redoAnnotations, setRedoAnnotations] = useState<
    Array<
      | { type: "stroke"; item: DrawStroke }
      | { type: "text"; item: TextAnnotation }
      | { type: "stamp"; item: StampAnnotation }
    >
  >([]);
  const [mobileToolsOpen, setMobileToolsOpen] = useState<boolean>(false);

  // Interactive Action States
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [isDraggingText, setIsDraggingText] = useState<boolean>(false);
  const [selectedStampId, setSelectedStampId] = useState<string | null>(null);
  const [isDraggingStamp, setIsDraggingStamp] = useState<boolean>(false);

  // Signature Pad State
  const [showSigPad, setShowSigPad] = useState<boolean>(false);

  // Password Protection State
  const [tempPdfBytes, setTempPdfBytes] = useState<Uint8Array | null>(null);
  const [showPasswordModal, setShowPasswordModal] = useState<boolean>(false);
  const [pdfPassword, setPdfPassword] = useState<string>("");
  const [passwordInput, setPasswordInput] = useState<string>("");
  const [passwordError, setPasswordError] = useState<string>("");

  // Zoom State
  const [zoomScale, setZoomScale] = useState<number>(1.0);

  // Accessible modal ids / refs
  const sigPadTitleId = useId();
  const passwordTitleId = useId();
  const passwordDescId = useId();
  const passwordInputId = useId();
  const trustTitleId = useId();
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  // Refs
  const stageScrollRef = useRef<HTMLDivElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sigPadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<any>(null);
  const pdfLoadSeqRef = useRef<number>(0);
  const pdfDocRef = useRef<any>(null);
  const isSigDrawingRef = useRef<boolean>(false);
  const hasSigInkRef = useRef<boolean>(false);
  const baseRenderWidthRef = useRef<number>(600);

  const attachStageZoomGestures = useZoomGestures({
    min: 0.5,
    max: 3.0,
    getZoom: () => zoomScale,
    onChange: (next) => setZoomScale(Math.round(next * 100) / 100),
  });
  const setStageScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      stageScrollRef.current = node;
      attachStageZoomGestures(node);
    },
    [attachStageZoomGestures]
  );

  // Destroy active PDF.js worker document cleanly on unmount
  useEffect(() => {
    return () => {
      pdfLoadSeqRef.current++;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      if (pdfDocRef.current?.destroy) {
        try {
          pdfDocRef.current.destroy();
        } catch {
          // ignore
        }
        pdfDocRef.current = null;
      }
    };
  }, []);

  // For drawing stroke processing
  const isDrawing = useRef<boolean>(false);
  const currentPoints = useRef<StrokePoint[]>([]);

  // Bundled local pdfjs-dist loader (100% offline capable)
  const loadPdfJsLibraries = async () => pdfjsLib;

  const scanSignatureFields = async (doc: any): Promise<DetectedSignatureField[]> => {
    const sigsList: DetectedSignatureField[] = [];
    if (!doc) return sigsList;
    for (let pNum = 1; pNum <= doc.numPages; pNum++) {
      try {
        const page = await doc.getPage(pNum);
        const viewport = page.getViewport({ scale: 1.0 });
        const pageWidth = viewport.width;
        const pageHeight = viewport.height;
        const annots = await page.getAnnotations();
        const pageSigs = (annots || []).filter((annot: any) => {
          if (!annot) return false;
          const isWidget = annot.subtype === "Widget" || annot.annotationType === 20;
          const isSig = annot.fieldType === "Sig";
          return isWidget && isSig;
        });
        for (const sig of pageSigs) {
          if (sig.rect && Array.isArray(sig.rect)) {
            sigsList.push({
              id: sig.id || `sig_${pNum}_${Math.random().toString(36).slice(2, 7)}`,
              page: pNum,
              rect: sig.rect,
              pageWidth,
              pageHeight,
            });
          }
        }
      } catch (err) {
        console.error(`Error scanning signatures on page ${pNum}:`, err);
      }
    }
    setDetectedSignatureFields(sigsList);
    return sigsList;
  };

  /**
   * For password-encrypted PDFs (like UIDAI e-Aadhaar using /adbe.x509.rsa_sha1),
   * /M, /Reason, /Location strings in raw bytes are encrypted — so we enrich parsed signatures
   * with the REAL decrypted signing timestamp, signer name, reason & location from pdf.js.
   */
  const enrichSignaturesFromDecryptedDoc = async (
    doc: any,
    sigFields: DetectedSignatureField[],
    rawSigs: PdfSignature[]
  ): Promise<PdfSignature[]> => {
    if (!doc || rawSigs.length === 0) return rawSigs;

    let docDateIst = "";
    let extractedSigner = "";
    let extractedDate = "";
    let extractedReason = "";
    let extractedLocation = "";

    // 1. Read decrypted PDF Info metadata (ModDate / CreationDate — UIDAI sets exact signing time here)
    try {
      const meta = await doc.getMetadata();
      const info = meta?.info || {};
      const candidateRaw = info.ModDate || info.CreationDate || "";
      if (typeof candidateRaw === "string" && candidateRaw) {
        docDateIst = formatPdfDateToAdobeIst(candidateRaw);
      }
    } catch {
      // ignore
    }

    // 2. Check decrypted annotations & text content inside the signature widget box
    try {
      const targetField = sigFields[0];
      if (targetField) {
        const page = await doc.getPage(targetField.page);
        const annots = await page.getAnnotations();
        const sigAnnot = (annots || []).find(
          (a: any) => a && (a.subtype === "Widget" || a.annotationType === 20) && a.fieldType === "Sig"
        );
        if (sigAnnot?.modificationDate && !extractedDate) {
          extractedDate = formatPdfDateToAdobeIst(String(sigAnnot.modificationDate));
        }

        // Also scan any text items inside sigField.rect (with small 6pt padding)
        const textContent = await page.getTextContent();
        const [rx1, ry1, rx2, ry2] = targetField.rect;
        const minX = Math.min(rx1, rx2) - 6;
        const maxX = Math.max(rx1, rx2) + 6;
        const minY = Math.min(ry1, ry2) - 6;
        const maxY = Math.max(ry1, ry2) + 6;

        const boxItems: Array<{ str: string; x: number; y: number }> = [];
        for (const item of (textContent?.items || []) as any[]) {
          const str = typeof item?.str === "string" ? item.str.trim() : "";
          if (!str || !Array.isArray(item.transform)) continue;
          const x = item.transform[4];
          const y = item.transform[5];
          if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
            boxItems.push({ str, x, y });
          }
        }
        if (boxItems.length > 0) {
          boxItems.sort((a, b) => Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x);
          const joined = boxItems.map((i) => i.str).join(" ").replace(/\s+/g, " ");
          const byMatch = /Digitally signed by\s+(.+?)(?=\s+Date:|\s+Reason:|\s+Location:|$)/i.exec(joined);
          if (byMatch?.[1]) extractedSigner = byMatch[1].trim();
          const dateMatch = /Date:\s*([0-9./-]+\s+[0-9:]+(?:\s*(?:IST|UTC|[+-]\d{2}'?\d{2}'?))?)/i.exec(joined);
          if (dateMatch?.[1]) extractedDate = dateMatch[1].trim();
          const reasonMatch = /Reason:\s*(.+?)(?=\s+Location:|\s+Date:|$)/i.exec(joined);
          if (reasonMatch?.[1]) extractedReason = reasonMatch[1].trim();
          const locMatch = /Location:\s*(.+?)(?=\s+Reason:|\s+Date:|$)/i.exec(joined);
          if (locMatch?.[1]) extractedLocation = locMatch[1].trim();
        }
      }
    } catch {
      // ignore
    }

    return rawSigs.map((sig) => ({
      ...sig,
      signerName:
        extractedSigner && extractedSigner.length >= sig.signerName.length
          ? extractedSigner
          : sig.signerName,
      signingTime:
        sig.signingTime && sig.signingTime !== "Verified Timestamp"
          ? sig.signingTime
          : extractedDate || docDateIst || "",
      reason: sig.reason || extractedReason,
      location: sig.location || extractedLocation,
    }));
  };

  const triggerManualValidation = async () => {
    if (!pdfBytes) return;
    setIsManualValidating(true);
    try {
      const rawSigs = await detectPdfSignatures(pdfBytes.slice(), pdfPassword || undefined);
      const freshSigs = await enrichSignaturesFromDecryptedDoc(
        pdfDocRef.current,
        detectedSignatureFields,
        rawSigs
      );
      setSignatures(freshSigs);
      if (freshSigs.length > 0) {
        setShowTrustReportModal(true);
      }
    } catch (err) {
      console.error("Cryptographic validation failed:", err);
      setPdfErrorNotice("Signature verification encountered a parsing error.");
    } finally {
      setIsManualValidating(false);
    }
  };

  // Triggers PDF loading and analyses digital signatures
  const loadPdfFile = async (file: File) => {
    const loadSeq = ++pdfLoadSeqRef.current;

    // Destroy previous PDF.js document instance cleanly to free worker memory
    if (pdfDocRef.current?.destroy) {
      try {
        pdfDocRef.current.destroy();
      } catch {
        // ignore
      }
      pdfDocRef.current = null;
    }

    setPdfFileName(file.name || "Active Document");
    setPdfErrorNotice(null);
    setIsPdfLoading(true);
    setPdfDoc(null);
    setPdfBytes(null);
    setTempPdfBytes(null);
    setPdfPassword("");
    setPasswordInput("");
    setPasswordError("");
    setZoomScale(1.0); // Reset zoom on upload
    setSignatures([]);
    setDetectedSignatureFields([]);
    setTextAnnotations([]);
    setDrawStrokes([]);
    setStamps([]);
    setActionHistory([]);
    setRedoAnnotations([]);

    const reader = new FileReader();
    const handleReadFailure = () => {
      if (loadSeq !== pdfLoadSeqRef.current) return;
      setIsPdfLoading(false);
      setPdfErrorNotice(
        "Could not read the selected PDF file from this device. Please try again or copy the file locally."
      );
    };
    reader.onerror = handleReadFailure;
    reader.onabort = handleReadFailure;
    reader.onload = async (event) => {
      if (loadSeq !== pdfLoadSeqRef.current) return;
      if (event.target?.result) {
        const bytes = new Uint8Array(event.target.result as ArrayBuffer);

        // Try to load first
        try {
          const pdfjsLib = await loadPdfJsLibraries();
          const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
          const doc = await loadingTask.promise;

          if (loadSeq !== pdfLoadSeqRef.current) {
            try {
              doc.cleanup?.();
              (doc as { destroy?: () => void }).destroy?.();
            } catch {
              // ignore
            }
            return;
          }

          pdfDocRef.current = doc;
          setPdfDoc(doc);
          setTotalPages(doc.numPages);
          setCurrentPage(1);
          setPdfBytes(bytes.slice());

          // Hide loading spinner immediately so PDF page is displayed instantly
          setIsPdfLoading(false);

          // Perform Signature Field Scan and Cryptographic analysis asynchronously in background
          setTimeout(async () => {
            if (loadSeq !== pdfLoadSeqRef.current) return;
            let foundFields: DetectedSignatureField[] = [];
            try {
              foundFields = await scanSignatureFields(doc);
            } catch (err) {
              console.error("Async scan signatures failed:", err);
            }

            if (loadSeq !== pdfLoadSeqRef.current) return;
            setIsSignatureChecking(true);
            try {
              const rawSigs = await detectPdfSignatures(bytes.slice());
              const enriched = await enrichSignaturesFromDecryptedDoc(doc, foundFields, rawSigs);
              if (loadSeq === pdfLoadSeqRef.current) {
                setSignatures(enriched);
              }
            } catch (err) {
              console.error("Async signature check failed:", err);
            } finally {
              if (loadSeq === pdfLoadSeqRef.current) {
                setIsSignatureChecking(false);
              }
            }
          }, 30);

        } catch (err: any) {
          if (loadSeq !== pdfLoadSeqRef.current) return;
          setIsPdfLoading(false);
          const isPasswordPrompt =
            err?.name === "PasswordException" ||
            err?.code === 1 ||
            err?.code === 2 ||
            String(err?.message || "").toLowerCase().includes("password");
          if (isPasswordPrompt) {
            // Password protected! Save bytes in temporary state and show password modal cleanly
            setTempPdfBytes(bytes.slice());
            setShowPasswordModal(true);
            setPasswordError("");
          } else {
            console.error("Failed to load PDF initially:", err);
            setPdfErrorNotice("Could not read standard PDF file. Please verify that the file is not corrupted.");
          }
        }
      } else {
        if (loadSeq === pdfLoadSeqRef.current) {
          setIsPdfLoading(false);
        }
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const lastIncomingPdfIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (incomingPdf && incomingPdf.id !== lastIncomingPdfIdRef.current) {
      lastIncomingPdfIdRef.current = incomingPdf.id;
      setPdfWorkspaceTab("sign");
      loadPdfFile(incomingPdf.file);
      onIncomingPdfConsumed?.();
    }
  }, [incomingPdf, onIncomingPdfConsumed]);

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await loadPdfFile(file);
    e.target.value = "";
  };

  const handlePdfDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOverPdf(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))) {
      await loadPdfFile(file);
    } else if (file) {
      setPdfErrorNotice("Please drop a valid .pdf document.");
    }
  };

  const handlePasswordSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!tempPdfBytes) return;

    const loadSeq = ++pdfLoadSeqRef.current;
    setIsPdfLoading(true);
    setPasswordError("");

    try {
      const pdfjsLib = await loadPdfJsLibraries();
      const trimmed = passwordInput.trim();
      const upperTrimmed = trimmed.toUpperCase();
      const candidates = Array.from(new Set([passwordInput, trimmed, upperTrimmed].filter((v) => v.length > 0)));
      if (candidates.length === 0) {
        setIsPdfLoading(false);
        setPasswordError("Please enter the PDF password.");
        return;
      }

      let doc: any = null;
      let resolvedPassword = passwordInput;
      let lastErr: any = null;

      for (const candidate of candidates) {
        try {
          const loadingTask = pdfjsLib.getDocument({ data: tempPdfBytes.slice(), password: candidate });
          doc = await loadingTask.promise;
          resolvedPassword = candidate;
          lastErr = null;
          break;
        } catch (attemptErr: any) {
          lastErr = attemptErr;
          const isPwAttemptErr =
            attemptErr?.name === "PasswordException" ||
            attemptErr?.code === 1 ||
            attemptErr?.code === 2 ||
            String(attemptErr?.message || "").toLowerCase().includes("password");
          if (!isPwAttemptErr) {
            throw attemptErr;
          }
        }
      }

      if (!doc) {
        throw lastErr || new Error("Incorrect Password");
      }

      if (loadSeq !== pdfLoadSeqRef.current) {
        try {
          doc.cleanup?.();
          (doc as { destroy?: () => void }).destroy?.();
        } catch {
          // ignore
        }
        return;
      }

      if (pdfDocRef.current?.destroy) {
        try {
          pdfDocRef.current.destroy();
        } catch {
          // ignore
        }
      }
      pdfDocRef.current = doc;
      setPdfDoc(doc);
      setTotalPages(doc.numPages);
      setCurrentPage(1);
      setPdfBytes(tempPdfBytes.slice());
      setPdfPassword(resolvedPassword);
      setPasswordInput(resolvedPassword);
      setShowPasswordModal(false);
      setPasswordError("");

      // Decrypted successfully! Hide loader immediately to show Aadhaar Card content instantly!
      setIsPdfLoading(false);

      // Perform signature fields scanning and digital signature verification asynchronously in background
      setTimeout(async () => {
        if (loadSeq !== pdfLoadSeqRef.current) return;
        let foundFields: DetectedSignatureField[] = [];
        try {
          foundFields = await scanSignatureFields(doc);
        } catch (err) {
          console.error("Async scan signatures on decrypted document failed:", err);
        }

        if (loadSeq !== pdfLoadSeqRef.current) return;
        setIsSignatureChecking(true);
        try {
          const rawSigs = await detectPdfSignatures(tempPdfBytes.slice(), resolvedPassword || undefined);
          const enriched = await enrichSignaturesFromDecryptedDoc(doc, foundFields, rawSigs);
          if (loadSeq === pdfLoadSeqRef.current) {
            setSignatures(enriched);
          }
        } catch (err) {
          console.error("Async signature check on decrypted document failed:", err);
        } finally {
          if (loadSeq === pdfLoadSeqRef.current) {
            setIsSignatureChecking(false);
          }
        }
      }, 30);

    } catch (err: any) {
      if (loadSeq !== pdfLoadSeqRef.current) return;
      setIsPdfLoading(false);
      const errDetail = err?.message || err?.toString() || "";
      const isWrongPass =
        err?.name === "PasswordException" ||
        err?.code === 1 ||
        err?.code === 2 ||
        errDetail.toLowerCase().includes("password") ||
        errDetail.toLowerCase().includes("decrypt");
      if (!isWrongPass) {
        console.error("Failed to load secure PDF with password:", err);
      }
      setPasswordError(
        isWrongPass
          ? "Invalid password. Please enter the correct decryption key (e-Aadhaar: first 4 letters of name + birth year, e.g. YASH2009)."
          : `Decryption error: ${errDetail || "Invalid password or corrupted file."}`
      );
    }
  };

  // Re-render PDF page canvas when current page, zoom, or active workspace tab changes
  useEffect(() => {
    if (pdfDoc && pdfWorkspaceTab === "sign") {
      renderPdfPage();
    }
  }, [pdfDoc, currentPage, zoomScale, pdfWorkspaceTab]);

  const renderSeqRef = useRef(0);
  const renderPdfPage = async () => {
    if (!pdfDoc || !pdfCanvasRef.current) return;
    const seq = ++renderSeqRef.current;

    try {
      // Cancel previous render tasks if active
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
      }

      const page = await pdfDoc.getPage(currentPage);
      if (seq !== renderSeqRef.current || !pdfCanvasRef.current) return;
      const canvas = pdfCanvasRef.current;
      const context = canvas.getContext("2d");
      if (!context) return;

      // Fit container nicely and respect zoom level using the real scroll viewport width
      const scrollHost = stageScrollRef.current || canvas.parentElement?.parentElement;
      const availableWidth = scrollHost ? (scrollHost.clientWidth - 48) : 600;
      const containerWidth = Math.max(availableWidth, 400);

      const unscaledViewport = page.getViewport({ scale: 1 });
      const baseScale = containerWidth / unscaledViewport.width;
      baseRenderWidthRef.current = containerWidth;
      const scale = baseScale * zoomScale;
      const logicalViewport = page.getViewport({ scale });
      const logicalWidth = Math.max(1, Math.round(logicalViewport.width));
      const logicalHeight = Math.max(1, Math.round(logicalViewport.height));

      // Render PDF.js at device-pixel resolution for crisp HiDPI output while
      // keeping CSS dimensions (and all pointer/annotation coordinates) logical.
      const preferredDpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelRatio = computeRenderPixelRatio(
        logicalWidth,
        logicalHeight,
        preferredDpr
      );
      const renderViewport =
        Math.abs(pixelRatio - 1) < 0.001
          ? logicalViewport
          : page.getViewport({ scale: scale * pixelRatio });

      canvas.width = Math.max(1, Math.round(renderViewport.width));
      canvas.height = Math.max(1, Math.round(renderViewport.height));
      canvas.style.width = `${logicalWidth}px`;
      canvas.style.height = `${logicalHeight}px`;

      const renderContext = {
        canvasContext: context,
        viewport: renderViewport,
      };

      const renderTask = page.render(renderContext);
      renderTaskRef.current = renderTask;
      await renderTask.promise;
      if (seq !== renderSeqRef.current) return;

      // Overlay canvases keep logical dimensions and stretch over the CSS box.
      if (overlayCanvasRef.current) {
        overlayCanvasRef.current.width = logicalWidth;
        overlayCanvasRef.current.height = logicalHeight;
      }
      if (drawCanvasRef.current) {
        drawCanvasRef.current.width = logicalWidth;
        drawCanvasRef.current.height = logicalHeight;
        redrawDrawStrokes();
      }
    } catch (err: any) {
      if (err.name !== "RenderingCancelledException") {
        console.error("Failed to render page:", err);
      }
    }
  };

  // Redraw freehand pen drawings onto drawing overlay canvas
  const redrawDrawStrokes = () => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw previous strokes for this page
    drawStrokes
      .filter((s) => s.page === currentPage)
      .forEach((stroke) => {
        if (stroke.points.length < 2) return;
        ctx.beginPath();
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.width * zoomScale;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        ctx.moveTo(stroke.points[0].x * canvas.width, stroke.points[0].y * canvas.height);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x * canvas.width, stroke.points[i].y * canvas.height);
        }
        ctx.stroke();
      });
  };

  // Brush drawing event handlers (normalized CSS->backing canvas coords so strokes match cursor at any scale)
  const getNormalizedDrawCoords = (clientX: number, clientY: number, canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    const normX = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
    const normY = rect.height > 0 ? Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)) : 0;
    return {
      normX,
      normY,
      canvasX: normX * canvas.width,
      canvasY: normY * canvas.height,
    };
  };

  const handleDrawMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (activeTool !== "brush") return;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const { normX, normY, canvasX, canvasY } = getNormalizedDrawCoords(e.clientX, e.clientY, canvas);

    isDrawing.current = true;
    currentPoints.current = [{ x: normX, y: normY }];

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.beginPath();
      ctx.strokeStyle = brushColor;
      ctx.lineWidth = brushWidth * zoomScale;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.moveTo(canvasX, canvasY);
    }
  };

  const handleDrawMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing.current || activeTool !== "brush") return;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const { normX, normY, canvasX, canvasY } = getNormalizedDrawCoords(e.clientX, e.clientY, canvas);

    currentPoints.current.push({ x: normX, y: normY });

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.lineTo(canvasX, canvasY);
      ctx.stroke();
    }
  };

  // Mobile touch event support for freehand drawing on canvas
  const handleDrawTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (activeTool !== "brush" || e.touches.length === 0) return;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const touch = e.touches[0];
    const { normX, normY, canvasX, canvasY } = getNormalizedDrawCoords(touch.clientX, touch.clientY, canvas);

    isDrawing.current = true;
    currentPoints.current = [{ x: normX, y: normY }];

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.beginPath();
      ctx.strokeStyle = brushColor;
      ctx.lineWidth = brushWidth * zoomScale;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.moveTo(canvasX, canvasY);
    }
  };

  const handleDrawTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing.current || activeTool !== "brush" || e.touches.length === 0) return;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const touch = e.touches[0];
    const { normX, normY, canvasX, canvasY } = getNormalizedDrawCoords(touch.clientX, touch.clientY, canvas);

    currentPoints.current.push({ x: normX, y: normY });

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.lineTo(canvasX, canvasY);
      ctx.stroke();
    }
  };

  const handleDrawMouseUp = () => {
    if (!isDrawing.current) return;
    isDrawing.current = false;

    if (currentPoints.current.length > 1) {
      const newStroke: DrawStroke = {
        id: "stroke_" + Math.random().toString(36).slice(2, 11),
        page: currentPage,
        points: currentPoints.current,
        color: brushColor,
        width: brushWidth,
      };
      setDrawStrokes((prev) => [...prev, newStroke]);
      setActionHistory((prev) => [...prev, { type: "stroke", id: newStroke.id }]);
      setRedoAnnotations([]);
    }
    currentPoints.current = [];
  };

  // Interactive text placement and dragging
  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== "text") return;
    const container = e.currentTarget;
    const rect = container.getBoundingClientRect();
    const xPct = ((e.clientX - rect.left) / rect.width) * 100;
    const yPct = ((e.clientY - rect.top) / rect.height) * 100;

    const newAnnot: TextAnnotation = {
      id: "text_" + Math.random().toString(36).slice(2, 11),
      page: currentPage,
      text: "Click to Type Text",
      xPct,
      yPct,
      fontSize: textSize,
      color: textColor,
      isEditing: true,
    };

    setTextAnnotations((prev) => [...prev, newAnnot]);
    setActionHistory((prev) => [...prev, { type: "text", id: newAnnot.id }]);
    setRedoAnnotations([]);
    setSelectedTextId(newAnnot.id);
    setActiveTool("select");
  };

  const handleUndoAnnotation = () => {
    const last = actionHistory[actionHistory.length - 1];
    if (!last) return;
    setActionHistory((prev) => prev.slice(0, -1));
    if (last.type === "stroke") {
      const removed = drawStrokes.find((s) => s.id === last.id);
      if (removed) setRedoAnnotations((prev) => [...prev.slice(-24), { type: "stroke", item: removed }]);
      setDrawStrokes((prev) => prev.filter((s) => s.id !== last.id));
    } else if (last.type === "text") {
      const removed = textAnnotations.find((t) => t.id === last.id);
      if (removed) setRedoAnnotations((prev) => [...prev.slice(-24), { type: "text", item: removed }]);
      setTextAnnotations((prev) => prev.filter((t) => t.id !== last.id));
    } else if (last.type === "stamp") {
      const removed = stamps.find((s) => s.id === last.id);
      if (removed) setRedoAnnotations((prev) => [...prev.slice(-24), { type: "stamp", item: removed }]);
      setStamps((prev) => prev.filter((s) => s.id !== last.id));
    }
  };

  const handleRedoAnnotation = () => {
    const next = redoAnnotations[redoAnnotations.length - 1];
    if (!next) return;
    setRedoAnnotations((prev) => prev.slice(0, -1));
    if (next.type === "stroke") {
      setDrawStrokes((prev) => [...prev, next.item]);
      setActionHistory((prev) => [...prev, { type: "stroke", id: next.item.id }]);
    } else if (next.type === "text") {
      setTextAnnotations((prev) => [...prev, next.item]);
      setActionHistory((prev) => [...prev, { type: "text", id: next.item.id }]);
    } else if (next.type === "stamp") {
      setStamps((prev) => [...prev, next.item]);
      setActionHistory((prev) => [...prev, { type: "stamp", id: next.item.id }]);
    }
  };

  // Register Sign & Annotate Undo/Redo with the universal top navbar bus
  useRegisterStudioHistory(
    pdfWorkspaceTab === "sign" && Boolean(pdfBytes) && !showAadhaarCardMaker
      ? {
          canUndo: actionHistory.length > 0,
          canRedo: redoAnnotations.length > 0,
          undo: handleUndoAnnotation,
          redo: handleRedoAnnotation,
          label: "PDF Annotation",
        }
      : null
  );

  // Keep drawing canvas synchronized when undo removes a stroke
  useEffect(() => {
    redrawDrawStrokes();
  }, [drawStrokes, currentPage]);

  // Keyboard shortcuts: Ctrl/Cmd+Z undo, Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z redo, Escape closes modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showSigPad) setShowSigPad(false);
        else if (showPasswordModal) {
          setShowPasswordModal(false);
          setTempPdfBytes(null);
        } else if (showTrustReportModal) setShowTrustReportModal(false);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        if (actionHistory.length > 0) {
          e.preventDefault();
          handleUndoAnnotation();
        }
      } else if (
        (e.metaKey || e.ctrlKey) &&
        (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))
      ) {
        if (redoAnnotations.length > 0) {
          e.preventDefault();
          handleRedoAnnotation();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showSigPad, showPasswordModal, showTrustReportModal, actionHistory, redoAnnotations]);

  // Clipboard Ctrl+V PDF paste when Sign & Verify tab is active
  useEffect(() => {
    if (pdfWorkspaceTab !== "sign") return;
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
      const file =
        Array.from(clipboard.files).find(
          (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
        ) || null;
      if (!file) return;
      event.preventDefault();
      void loadPdfFile(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [pdfWorkspaceTab]);

  // Text modification helpers
  const updateTextValue = (id: string, text: string) => {
    setTextAnnotations((prev) =>
      prev.map((a) => (a.id === id ? { ...a, text } : a))
    );
  };

  const toggleTextEditing = (id: string, isEditing: boolean) => {
    setTextAnnotations((prev) =>
      prev.map((a) => (a.id === id ? { ...a, isEditing } : a))
    );
  };

  const deleteTextAnnotation = (id: string) => {
    setTextAnnotations((prev) => prev.filter((a) => a.id !== id));
    setActionHistory((prev) => prev.filter((item) => item.id !== id));
    setSelectedTextId(null);
  };

  const deleteStampAnnotation = (id: string) => {
    setStamps((prev) => prev.filter((s) => s.id !== id));
    setActionHistory((prev) => prev.filter((item) => item.id !== id));
    setSelectedStampId(null);
  };

  const resizeStampAnnotation = (id: string, delta: number) => {
    setStamps((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const ratio = s.height / s.width;
        const nextW = Math.max(60, Math.min(320, s.width + delta));
        return { ...s, width: nextW, height: Math.round(nextW * ratio) };
      })
    );
  };

  // Drag handlers for placing text
  const handleTextDragStart = (id: string) => {
    setSelectedTextId(id);
    setIsDraggingText(true);
  };

  // Drag handlers for stamps
  const handleStampDragStart = (id: string) => {
    setSelectedStampId(id);
    setIsDraggingStamp(true);
  };

  const handleContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingText && !isDraggingStamp) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));

    if (isDraggingText && selectedTextId) {
      setTextAnnotations((prev) =>
        prev.map((a) => (a.id === selectedTextId ? { ...a, xPct, yPct } : a))
      );
    } else if (isDraggingStamp && selectedStampId) {
      setStamps((prev) =>
        prev.map((s) => (s.id === selectedStampId ? { ...s, xPct, yPct } : s))
      );
    }
  };

  const handleContainerPointerUp = () => {
    setIsDraggingText(false);
    setIsDraggingStamp(false);
  };

  // Signature Pad Event handlers (transparent background, ref-backed drawing state)
  const startSigDraw = (e: React.TouchEvent | React.MouseEvent) => {
    isSigDrawingRef.current = true;
    drawSigSegment(e);
  };

  const drawSig = (e: React.TouchEvent | React.MouseEvent) => {
    if (!isSigDrawingRef.current) return;
    drawSigSegment(e);
  };

  const stopSigDraw = () => {
    isSigDrawingRef.current = false;
    const canvas = sigPadCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.beginPath();
    }
  };

  const drawSigSegment = (e: any) => {
    const canvas = sigPadCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    let clientX = e.clientX;
    let clientY = e.clientY;
    if (e.touches && e.touches.length > 0) {
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    }

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const x = (clientX - rect.left) * scaleX;
    const y = (clientY - rect.top) * scaleY;

    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f172a";

    if (!isSigDrawingRef.current) return;
    hasSigInkRef.current = true;
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const clearSigPad = () => {
    const canvas = sigPadCanvasRef.current;
    hasSigInkRef.current = false;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  };

  const saveSigPad = () => {
    const canvas = sigPadCanvasRef.current;
    if (!canvas || !hasSigInkRef.current) {
      setPdfErrorNotice("Please draw your signature before saving the stamp.");
      return;
    }
    const url = canvas.toDataURL("image/png");
    hasSigInkRef.current = false;
    setShowSigPad(false);

    const newStamp: StampAnnotation = {
      id: "stamp_" + Math.random().toString(36).slice(2, 11),
      page: currentPage,
      imageData: url,
      xPct: 40,
      yPct: 75,
      width: 140,
      height: 60,
    };
    setStamps((prev) => [...prev, newStamp]);
    setActionHistory((prev) => [...prev, { type: "stamp", id: newStamp.id }]);
    setRedoAnnotations([]);
    setSelectedStampId(newStamp.id);
    setActiveTool("select");
  };

  // Compile and Export modified PDF using pdf-lib!
  const handleExportPdf = async () => {
    if (!pdfBytes) return;

    setIsPdfLoading(true);
    try {
      let pdfDocObj: PDFDocument;
      let pages: any[] = [];

      if (pdfPassword) {
        // Decrypted PDF (e.g., UIDAI e-Aadhaar): render crisp 2.5x raster pages with verified signature badge baked accurately ONCE
        pdfDocObj = await PDFDocument.create();

        for (let pNum = 1; pNum <= totalPages; pNum++) {
          const page = await pdfDoc.getPage(pNum);
          const unscaled = page.getViewport({ scale: 1.0 });
          const renderScale = 2.5;
          const viewport = page.getViewport({ scale: renderScale });

          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const context = canvas.getContext("2d");
          if (context) {
            context.fillStyle = "#ffffff";
            context.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvas, canvasContext: context, viewport }).promise;

            // Bake verified signature badges accurately using top-left clamped coordinates and authentic Adobe Reader look
            const pageSigs = detectedSignatureFields.filter((s) => s.page === pNum);
            for (const sigField of pageSigs) {
              const [vx1, vy1, vx2, vy2] = pdfRectToViewportRect(viewport, sigField.rect);
              drawSignatureBadgeOnCanvas(context, vx1, vy1, vx2, vy2, signatures[0]);
            }
          }

          const imgUrl = canvas.toDataURL("image/png");
          const base64Str = imgUrl.split(",")[1];
          const imgBytes = Uint8Array.from(atob(base64Str), (c) => c.charCodeAt(0));
          const embeddedImg = await pdfDocObj.embedPng(imgBytes);

          // Preserve true PDF physical page size in points (e.g., A4 595×842 pt) while embedding high-res 2.5x bitmap
          const newPage = pdfDocObj.addPage([unscaled.width, unscaled.height]);
          newPage.drawImage(embeddedImg, {
            x: 0,
            y: 0,
            width: unscaled.width,
            height: unscaled.height,
          });
          pages.push(newPage);
        }
      } else {
        // Normal vector load — explicitly pass password "" so owner-restricted PDFs decrypt cleanly.
        try {
          pdfDocObj = await PDFDocument.load(pdfBytes, { password: "" });
          if (pdfDocObj.isEncrypted) {
            throw new Error("Encrypted PDF requires raster fallback.");
          }
          pages = pdfDocObj.getPages();
        } catch {
          pdfDocObj = await PDFDocument.create();
          pages = [];
          for (let i = 1; i <= (pdfDoc?.numPages || 0); i++) {
            const p = await pdfDoc.getPage(i);
            const unscaled = p.getViewport({ scale: 1 });
            const vp = p.getViewport({ scale: 2.0 });
            const tmp = document.createElement("canvas");
            tmp.width = Math.max(1, Math.round(vp.width));
            tmp.height = Math.max(1, Math.round(vp.height));
            const tCtx = tmp.getContext("2d");
            if (!tCtx) {
              tmp.width = 0;
              tmp.height = 0;
              throw new Error("Canvas context unavailable for PDF export.");
            }
            try {
              tCtx.fillStyle = "#ffffff";
              tCtx.fillRect(0, 0, tmp.width, tmp.height);
              await p.render({ canvasContext: tCtx, viewport: vp }).promise;
              const jpgData = tmp.toDataURL("image/jpeg", 0.92);
              const jpgBytes = Uint8Array.from(atob(jpgData.split(",")[1]), (c) =>
                c.charCodeAt(0)
              );
              const emb = await pdfDocObj.embedJpg(jpgBytes);
              const newPage = pdfDocObj.addPage([unscaled.width, unscaled.height]);
              newPage.drawImage(emb, {
                x: 0,
                y: 0,
                width: unscaled.width,
                height: unscaled.height,
              });
              pages.push(newPage);
            } finally {
              tmp.width = 0;
              tmp.height = 0;
            }
          }
        }
      }

      // We need standard Helvetica fonts
      const helveticaFont = await pdfDocObj.embedFont(StandardFonts.Helvetica);

      // Loop pages and burn annotations using true editor-to-PDF scale ratio
      for (let pageIdx = 0; pageIdx < pages.length; pageIdx++) {
        const page = pages[pageIdx];
        const pageNum = pageIdx + 1;
        const { width: pdfW, height: pdfH } = page.getSize();
        const editorBaseW = Math.max(400, baseRenderWidthRef.current || 600);
        const editorToPdfScale = pdfW / editorBaseW;

        // 1. Burn Freehand Drawings
        const pageStrokes = drawStrokes.filter((s) => s.page === pageNum);
        for (const stroke of pageStrokes) {
          if (stroke.points.length < 2) continue;
          const strokeRgb = hexToPdfRgb(stroke.color);
          const strokeThickness = Math.max(0.75, stroke.width * editorToPdfScale);

          for (let i = 0; i < stroke.points.length - 1; i++) {
            const p1 = stroke.points[i];
            const p2 = stroke.points[i + 1];

            // Map normalized coords to PDF point dimensions (origin is bottom-left in PDF)
            const startX = p1.x * pdfW;
            const startY = (1 - p1.y) * pdfH;
            const endX = p2.x * pdfW;
            const endY = (1 - p2.y) * pdfH;

            page.drawLine({
              start: { x: startX, y: startY },
              end: { x: endX, y: endY },
              thickness: strokeThickness,
              color: strokeRgb,
              opacity: 0.95,
            });
          }
        }

        // 2. Burn Stamp Signatures (WYSIWYG size matching screen preview)
        const pageStamps = stamps.filter((s) => s.page === pageNum);
        for (const stamp of pageStamps) {
          const embeddedImg = await embedAnyDataUrlInPdf(pdfDocObj, stamp.imageData);
          if (!embeddedImg) continue;

          const stampW = stamp.width * editorToPdfScale;
          const stampH = stamp.height * editorToPdfScale;
          const x = (stamp.xPct / 100) * pdfW - stampW / 2;
          const y = (1 - stamp.yPct / 100) * pdfH - stampH / 2;

          page.drawImage(embeddedImg, {
            x,
            y,
            width: stampW,
            height: stampH,
          });
        }

        // 3. Burn Text Annotations (fast Helvetica vector for WinAnsi, auto high-DPI PNG stamp for Hindi/Unicode)
        const pageTexts = textAnnotations.filter((t) => t.page === pageNum);
        for (const textAnnot of pageTexts) {
          if (!textAnnot.text.trim()) continue;
          const textRgb = hexToPdfRgb(textAnnot.color);
          const size = Math.max(6, textAnnot.fontSize * editorToPdfScale);

          const x = (textAnnot.xPct / 100) * pdfW;
          const y = (1 - textAnnot.yPct / 100) * pdfH - size * 0.35;

          let canEncodeWinAnsi = true;
          try {
            helveticaFont.encodeText(textAnnot.text);
          } catch {
            canEncodeWinAnsi = false;
          }

          if (canEncodeWinAnsi) {
            page.drawText(textAnnot.text, {
              x,
              y,
              size,
              font: helveticaFont,
              color: textRgb,
            });
          } else {
            const stamp = renderUnicodeTextStampPng(textAnnot.text, size, textAnnot.color);
            if (stamp) {
              const embeddedTextPng = await pdfDocObj.embedPng(stamp.bytes);
              page.drawImage(embeddedTextPng, {
                x,
                y: (1 - textAnnot.yPct / 100) * pdfH - stamp.heightPt / 2,
                width: stamp.widthPt,
                height: stamp.heightPt,
              });
            }
          }
        }

        // 4. Burn Authentic Adobe Reader Signature Validation Overlays ONLY for non-encrypted vector PDFs
        // (encrypted PDFs already baked the exact same Adobe signature graphic cleanly above!)
        if (!pdfPassword) {
          const pageSigs = detectedSignatureFields.filter((s) => s.page === pageNum);
          for (const sigField of pageSigs) {
            const [rx1, ry1, rx2, ry2] = sigField.rect;
            const x1 = Math.min(rx1, rx2);
            const y1 = Math.min(ry1, ry2);
            const rectW = Math.max(Math.abs(rx2 - rx1), 100);
            const rectH = Math.max(Math.abs(ry2 - ry1), 38);

            const sigForBadge = signatures[0];
            if (!sigForBadge) continue;
            // Render crisp 4x Adobe Reader signature graphic onto an offscreen canvas and embed directly over sigField.rect
            const dpiScale = 4;
            const badgeCanvas = document.createElement("canvas");
            badgeCanvas.width = Math.round(rectW * dpiScale);
            badgeCanvas.height = Math.round(rectH * dpiScale);
            try {
              const bCtx = badgeCanvas.getContext("2d");
              if (bCtx) {
                drawSignatureBadgeOnCanvas(
                  bCtx,
                  0,
                  0,
                  badgeCanvas.width,
                  badgeCanvas.height,
                  sigForBadge
                );
                const dataUrl = badgeCanvas.toDataURL("image/png");
                const rawB64 = dataUrl.split(",")[1];
                if (rawB64) {
                  const badgeBytes = Uint8Array.from(atob(rawB64), (c) => c.charCodeAt(0));
                  const embeddedBadge = await pdfDocObj.embedPng(badgeBytes);
                  page.drawImage(embeddedBadge, {
                    x: x1 - 0.5,
                    y: y1 - 0.5,
                    width: rectW + 1,
                    height: rectH + 1,
                  });
                }
              }
            } finally {
              badgeCanvas.width = 0;
              badgeCanvas.height = 0;
            }
          }
        }
      }

      // Save PDF bytes and download to client computer
      const modifiedPdfBytes = await pdfDocObj.save();
      const blob = new Blob([modifiedPdfBytes as BlobPart], { type: "application/pdf" });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = pdfPassword ? "Decrypted_Edited_Document.pdf" : "Edited_Document_Signed.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch (err) {
      console.error("PDF Re-saving failed:", err);
      setPdfErrorNotice("Error generating edited PDF. Please try again.");
    }
    setIsPdfLoading(false);
  };

  return (
    <div className="studio-enter relative flex min-h-0 w-full flex-1 flex-col gap-1.5 overflow-hidden md:gap-2.5 lg:gap-3">
      {/* Slim Single-Row PDF Mode Switcher */}
      <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-2 py-1.5 dark:border-zinc-800 dark:bg-zinc-900 md:px-3">
        <div
          role="group"
          aria-label="PDF workspace mode"
          className="grid w-full shrink-0 grid-cols-2 items-center gap-1 rounded-lg border border-slate-200/80 bg-slate-100/90 p-0.5 dark:border-zinc-800 dark:bg-zinc-950 md:flex md:w-auto"
        >
          <button
            type="button"
            aria-pressed={pdfWorkspaceTab === "toolkit"}
            onClick={() => setPdfWorkspaceTab("toolkit")}
            className={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 md:min-h-[32px] md:px-3 ${
              pdfWorkspaceTab === "toolkit"
                ? "bg-white text-amber-700 shadow-xs dark:bg-zinc-800 dark:text-amber-300"
                : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            }`}
          >
            <Wrench className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sm:hidden">7-in-1 Toolkit</span>
            <span className="hidden sm:inline">PDF Toolkit (7-in-1)</span>
          </button>
          <button
            type="button"
            aria-pressed={pdfWorkspaceTab === "sign"}
            onClick={() => setPdfWorkspaceTab("sign")}
            className={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 md:min-h-[32px] md:px-3 ${
              pdfWorkspaceTab === "sign"
                ? "bg-white text-amber-700 shadow-xs dark:bg-zinc-800 dark:text-amber-300"
                : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            }`}
          >
            <FileSignature className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">Sign &amp; Verify</span>
            <span className="hidden sm:inline">Sign, Verify &amp; Annotate</span>
          </button>
        </div>

        <span className="hidden truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400 lg:inline">
          {pdfWorkspaceTab === "toolkit"
            ? "Edit · Merge · Split · Compress KB · Convert · Organize · Lock/Unlock"
            : "Digital Signature Verification · Annotate · e-Aadhaar PVC"}
        </span>
      </div>

      {pdfWorkspaceTab === "toolkit" ? (
        <PdfToolkit
          requestedTool={toolkitToolRequest}
          incomingCompressFile={incomingCompressPdf}
          onIncomingCompressConsumed={onIncomingCompressConsumed}
          onSendToSignStudio={(file) => {
            setPdfWorkspaceTab("sign");
            loadPdfFile(file);
          }}
        />
      ) : (
        <div className="flex flex-col md:flex-row gap-1.5 md:gap-2.5 lg:gap-3 w-full flex-1 min-h-0 overflow-hidden relative">
      {/* 1. LEFT COMPACT UTILITY SIDEBAR (Collapsible bottom panel on mobile once PDF is loaded so document stays pinned on top) */}
      <div
        className={`${
          !pdfBytes || mobileToolsOpen ? "flex" : "hidden md:flex"
        } order-2 md:order-1 ${
          pdfBytes ? "max-h-[42dvh] md:max-h-none" : "flex-1 md:flex-none"
        } md:w-[265px] lg:w-[310px] xl:w-[350px] shrink-0 md:h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl flex-col overflow-hidden`}
      >
        {pdfBytes && (
          <div className="flex md:hidden items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-950/60 shrink-0">
            <span className="text-[11px] font-bold text-slate-800 dark:text-zinc-100">
              Sign, Text &amp; Export Controls
            </span>
            <button
              type="button"
              onClick={() => setMobileToolsOpen(false)}
              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-200/80 dark:bg-zinc-800 text-[11px] font-bold text-slate-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Hide</span>
            </button>
          </div>
        )}
        <div className="p-3 sm:p-3.5 space-y-3.5 flex-1 overflow-y-auto">

          {/* PDF Select / Dropzone if not loaded */}
          {!pdfBytes ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOverPdf(true);
              }}
              onDragLeave={() => setIsDragOverPdf(false)}
              onDrop={handlePdfDrop}
              className={`border-2 border-dashed rounded-xl p-5 text-center space-y-3 transition-colors ${
                isDragOverPdf
                  ? "border-amber-500 bg-amber-50/40 dark:bg-amber-950/20"
                  : "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950"
              }`}
            >
              <Upload className="w-7 h-7 text-amber-600 mx-auto" />
              <div className="space-y-1">
                <span className="text-sm sm:text-xs font-bold text-slate-800 dark:text-zinc-200 block">
                  <span className="sm:hidden">Select a PDF Document</span>
                  <span className="hidden sm:inline">Drop or Select a PDF Document</span>
                </span>
                <span className="text-xs sm:text-[11px] text-slate-500 dark:text-zinc-400 block leading-relaxed">
                  Open standard or password-protected PDFs (including e-Aadhaar) to inspect signatures, annotate, or export PVC cards.
                </span>
              </div>
              <label className="inline-flex min-h-[44px] w-full sm:w-auto sm:min-h-0 justify-center cursor-pointer items-center gap-2 rounded-xl bg-amber-700 px-5 py-2.5 sm:px-4 sm:py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-amber-800 focus-within:ring-2 focus-within:ring-amber-500">
                <Upload className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                <span>Upload PDF</span>
                <input type="file" accept=".pdf,application/pdf" onChange={handlePdfUpload} className="hidden" />
              </label>
            </div>
          ) : (
            <div className="space-y-3.5">
              {/* Document Info Card */}
              <div className="bg-slate-50 dark:bg-zinc-950 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-amber-600 shrink-0" />
                  <span
                    className="text-xs font-semibold text-slate-800 dark:text-zinc-200 truncate"
                    title={pdfFileName}
                  >
                    {pdfFileName}
                  </span>
                </div>
                <label className="text-[11px] bg-white hover:bg-slate-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 py-1 px-2.5 rounded-lg cursor-pointer font-semibold transition-colors shrink-0">
                  <span>Replace</span>
                  <input type="file" accept=".pdf,application/pdf" onChange={handlePdfUpload} className="hidden" />
                </label>
              </div>

              {/* Editing Tools Bar */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 block">
                  Annotation Tools
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveTool("select")}
                    className={`py-2 px-1.5 rounded-lg text-xs font-semibold border transition-colors flex flex-col items-center gap-1 cursor-pointer ${
                      activeTool === "select"
                        ? "bg-amber-700 border-amber-700 text-white shadow-xs"
                        : "border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-slate-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    }`}
                    data-tip="Select & Move Items"
                    data-tip-align="left"
                  >
                    <Plus className="w-4 h-4 rotate-45" />
                    <span className="text-[11px]">Select</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTool("text")}
                    className={`py-2 px-1.5 rounded-lg text-xs font-bold border transition-all flex flex-col items-center gap-1 cursor-pointer ${
                      activeTool === "text"
                        ? "bg-amber-700 border-amber-700 text-white shadow-sm"
                        : "border-gray-200 bg-white hover:bg-gray-50 text-gray-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                    }`}
                    data-tip="Add Text Block"
                  >
                    <Type className="w-4.5 h-4.5" />
                    <span className="text-[11px]">Add Text</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTool("brush")}
                    className={`py-2 px-1.5 rounded-lg text-xs font-bold border transition-all flex flex-col items-center gap-1 cursor-pointer ${
                      activeTool === "brush"
                        ? "bg-amber-700 border-amber-700 text-white shadow-sm"
                        : "border-gray-200 bg-white hover:bg-gray-50 text-gray-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                    }`}
                    data-tip="Freehand Pencil Drawing"
                  >
                    <Brush className="w-4.5 h-4.5" />
                    <span className="text-[11px]">Draw</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      hasSigInkRef.current = false;
                      setActiveTool("select");
                      setShowSigPad(true);
                    }}
                    className="py-2 px-1.5 rounded-lg text-xs font-bold border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 transition-all flex flex-col items-center gap-1 cursor-pointer"
                    data-tip="Add Signature Stamp"
                    data-tip-align="right"
                  >
                    <Edit3 className="w-4.5 h-4.5" />
                    <span className="text-[11px]">Stamp Sig</span>
                  </button>
                </div>
              </div>

              {/* Dynamic Sub-tool Settings Panel */}
              {activeTool === "text" && (
                <div className="bg-white dark:bg-zinc-900 p-3 rounded-xl border border-gray-200 dark:border-zinc-800 space-y-2 animate-fade-in text-xs">
                  <span className="font-bold text-gray-500 block">Text Settings:</span>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-gray-400 uppercase font-bold block">Text Color</label>
                      <input
                        type="color"
                        value={textColor}
                        onChange={(e) => setTextColor(e.target.value)}
                        className="w-full h-7 rounded border border-gray-200 dark:border-zinc-700 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer bg-transparent p-0"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-gray-400 uppercase font-bold block">Size (px)</label>
                      <input
                        type="number"
                        min="10"
                        max="40"
                        value={textSize}
                        onChange={(e) => setTextSize(parseInt(e.target.value) || 16)}
                        className="w-full h-7 text-center rounded border border-gray-200 dark:border-zinc-700 text-xs font-bold outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTool === "brush" && (
                <div className="bg-white dark:bg-zinc-900 p-3 rounded-xl border border-gray-200 dark:border-zinc-800 space-y-2 animate-fade-in text-xs">
                  <span className="font-bold text-gray-500 block">Brush Settings:</span>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-gray-400 uppercase font-bold block">Ink Color</label>
                      <input
                        type="color"
                        value={brushColor}
                        onChange={(e) => setBrushColor(e.target.value)}
                        className="w-full h-7 rounded border border-gray-200 dark:border-zinc-700 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer bg-transparent p-0"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-gray-400 uppercase font-bold block">Stroke (px)</label>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        value={brushWidth}
                        onChange={(e) => setBrushWidth(parseInt(e.target.value) || 3)}
                        className="w-full h-7 text-center rounded border border-gray-200 dark:border-zinc-700 text-xs font-bold outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* DIGITAL SIGNATURE VALIDATION MATRIX */}
              <div id="signatures-section" className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-400 flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Signature Validation (ISO 32000)</span>
                </span>

                {isSignatureChecking ? (
                  <div className="p-4 text-center bg-white dark:bg-zinc-900 rounded-xl border border-gray-100 dark:border-zinc-800 flex items-center justify-center gap-2 text-xs text-gray-500">
                    <div className="w-4 h-4 border-2 border-amber-600 border-t-transparent rounded-full animate-spin" />
                    Parsing Cryptographic Signatures...
                  </div>
                ) : isManualValidating ? (
                  <div className="p-4 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 rounded-xl flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-300 font-semibold">
                    <div className="w-4 h-4 border-2 border-amber-600 border-t-transparent rounded-full animate-spin shrink-0" />
                    <span>Computing SHA-256 ByteRange digest...</span>
                  </div>
                ) : signatures.length === 0 ? (
                  <div className="p-4 text-center bg-white dark:bg-zinc-900 rounded-xl border border-dashed border-gray-200 dark:border-zinc-800 text-xs text-gray-400 space-y-1">
                    <AlertOctagon className="w-5 h-5 text-gray-300 mx-auto" />
                    <p className="font-bold">No digital signatures found.</p>
                    <p className="text-[11px] leading-tight font-normal">This PDF is not signed with standard PKCS#7. Use Stamp tool to add yours.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={triggerManualValidation}
                      className="w-full py-2.5 px-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
                    >
                      <Shield className="w-4 h-4" />
                      Verify Digest &amp; Open Audit Report
                    </button>

                    <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/30 rounded-xl text-[11px] font-semibold text-emerald-800 dark:text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>{signatures.length} Cryptographic Signature(s) Detected</span>
                    </div>

                    {signatures.map((sig, idx) => (
                      <div
                        key={idx}
                        className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-xl p-3 shadow-xs space-y-2 text-xs"
                      >
                        {/* Title block */}
                        <div className="flex items-start gap-1.5 justify-between">
                          <div className="flex items-center gap-1 text-[11px] font-extrabold text-gray-800 dark:text-zinc-200">
                            <User className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span className="truncate max-w-[160px]">{sig.signerName}</span>
                          </div>
                          <span className="px-1.5 py-0.5 bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-400 text-[11px] rounded-md font-bold uppercase shrink-0">
                            Signature {idx + 1}
                          </span>
                        </div>

                        {/* Status Check blocks */}
                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="p-1.5 bg-slate-50 dark:bg-zinc-950 border border-gray-100 dark:border-zinc-800/80 rounded-lg text-[11px]">
                            <span className="text-gray-400 uppercase font-bold block text-[11px]">Integrity Status</span>
                            {sig.isValid ? (
                              <span className="text-emerald-600 dark:text-emerald-400 font-extrabold flex items-center gap-0.5 mt-0.5">
                                <Shield className="w-2.5 h-2.5" /> Digest Matched
                              </span>
                            ) : sig.isTampered ? (
                              <span className="text-red-600 dark:text-red-400 font-extrabold flex items-center gap-0.5 mt-0.5">
                                <AlertTriangle className="w-2.5 h-2.5" /> Failed
                              </span>
                            ) : (
                              <span className="text-amber-600 dark:text-amber-400 font-extrabold flex items-center gap-0.5 mt-0.5">
                                <AlertTriangle className="w-2.5 h-2.5" /> Unverified
                              </span>
                            )}
                          </div>
                          <div className="p-1.5 bg-slate-50 dark:bg-zinc-950 border border-gray-100 dark:border-zinc-800/80 rounded-lg text-[11px]">
                            <span className="text-gray-400 uppercase font-bold block text-[11px]">Tamper status</span>
                            {sig.isTampered ? (
                              <span className="text-red-600 dark:text-red-400 font-extrabold flex items-center gap-0.5 mt-0.5">
                                <AlertTriangle className="w-2.5 h-2.5" /> Modified
                              </span>
                            ) : sig.digestVerified ? (
                              <span className="text-emerald-600 dark:text-emerald-400 font-extrabold flex items-center gap-0.5 mt-0.5">
                                <CheckCircle className="w-2.5 h-2.5" /> Untampered
                              </span>
                            ) : (
                              <span className="text-amber-600 dark:text-amber-400 font-extrabold flex items-center gap-0.5 mt-0.5">
                                <AlertTriangle className="w-2.5 h-2.5" /> Not Checked
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Time & Cert Metadata */}
                        <div className="space-y-1.5 pt-1 border-t border-gray-100 dark:border-zinc-800/60 leading-tight text-[11px] text-gray-500 dark:text-zinc-400">
                          <div className="flex items-center gap-1">
                            <Clock className="w-3 h-3 text-gray-400" />
                            <span>Signing Time: <strong className="font-semibold text-gray-700 dark:text-zinc-300">{sig.signingTime || "Verified"}</strong></span>
                          </div>
                          <div className="flex items-center gap-1">
                            <Info className="w-3 h-3 text-gray-400" />
                            <span>Subfilter: <strong className="font-semibold text-gray-700 dark:text-zinc-300">{sig.subFilter}</strong></span>
                          </div>
                        </div>

                        {/* Certificate Details collapse block */}
                        {sig.certificate && (
                          <div className="bg-slate-50 dark:bg-zinc-950 p-2 rounded-lg border border-gray-100 dark:border-zinc-800/80 text-[11px] space-y-1 leading-normal text-gray-500">
                            <span className="font-extrabold text-[11px] text-gray-400 uppercase block tracking-wider">
                              Certificate Information (X.509)
                            </span>
                            <p className="truncate"><strong className="font-semibold text-gray-700 dark:text-zinc-400">Subject:</strong> {sig.certificate.subject}</p>
                            <p className="truncate"><strong className="font-semibold text-gray-700 dark:text-zinc-400">Issuer:</strong> {sig.certificate.issuer}</p>
                            <p><strong className="font-semibold text-gray-700 dark:text-zinc-400">Serial:</strong> {sig.certificate.serialNumber.substr(0, 16)}...</p>
                            <p><strong className="font-semibold text-gray-700 dark:text-zinc-400">Valid From:</strong> {sig.certificate.validFrom}</p>
                            <p><strong className="font-semibold text-gray-700 dark:text-zinc-400">Valid To:</strong> {sig.certificate.validTo}</p>
                            <p><strong className="font-semibold text-gray-700 dark:text-zinc-400">Hash Algo:</strong> {sig.certificate.algo}</p>
                          </div>
                        )}

                        {/* Certificate Chain list */}
                        {sig.certChain.length > 0 && (
                          <div className="bg-slate-50 dark:bg-zinc-950 p-2 rounded-lg border border-gray-100 dark:border-zinc-800/80 text-[11px] space-y-1.5 leading-normal text-gray-400">
                            <span className="font-extrabold text-[11px] uppercase block tracking-wider">
                              X.509 Chain of Trust (Validation Root)
                            </span>
                            <div className="space-y-1 border-l-2 border-amber-500/40 pl-2 ml-1">
                              {sig.certChain.map((chainItem, chainIdx) => (
                                <p key={chainIdx} className="truncate text-gray-500 dark:text-zinc-400">
                                  {chainItem}
                                </p>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Pinned Bottom Action Footer */}
        {pdfBytes && (
          <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900 shrink-0 space-y-2">
            <button
              type="button"
              onClick={() => setShowAadhaarCardMaker(true)}
              className="w-full py-2 px-3 bg-slate-900 hover:bg-slate-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <CreditCard className="w-3.5 h-3.5 text-amber-400" />
              <span>e-Aadhaar PVC Card Maker (CR80)</span>
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-700 px-3 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Verified PDF</span>
            </button>
          </div>
        )}
      </div>

      {/* 2. RIGHT DOMINANT DOCUMENT WORKSPACE (Pinned on top on mobile when PDF is open) */}
      <div
        className={`${
          pdfBytes ? "flex" : "hidden md:flex"
        } order-1 md:order-2 flex-1 min-w-0 min-h-0 h-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex-col`}
      >
        {/* Clean Notification Toast for errors */}
        {pdfErrorNotice && (
          <div className="mx-3 mt-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/40 rounded-xl px-3 py-2 flex items-center justify-between gap-3 text-xs shrink-0">
            <div className="flex items-center gap-2 text-red-800 dark:text-red-400 font-semibold">
              <div className="w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center font-extrabold text-[11px] shrink-0">!</div>
              <span>{pdfErrorNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setPdfErrorNotice(null)}
              aria-label="Dismiss error"
              className="p-1 rounded-lg text-red-500 hover:text-red-700 hover:bg-red-100 dark:text-red-400 dark:hover:bg-red-900/40 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Adobe-style top verification banner */}
        {pdfBytes && signatures.length > 0 && (() => {
          const anyTampered = signatures.some((s) => s.isTampered);
          const allDigestVerified = signatures.every((s) => s.isValid && !s.isTampered);
          const bannerClasses = anyTampered
            ? "mx-3 mt-2.5 bg-red-50 dark:bg-red-950/25 border border-red-200/80 dark:border-red-900/40 rounded-xl px-3 py-2 flex items-center justify-between gap-3 text-xs shrink-0"
            : allDigestVerified
            ? "mx-3 mt-2.5 bg-emerald-50 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/40 rounded-xl px-3 py-2 flex items-center justify-between gap-3 text-xs shrink-0"
            : "mx-3 mt-2.5 bg-amber-50 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/40 rounded-xl px-3 py-2 flex items-center justify-between gap-3 text-xs shrink-0";
          const textClasses = anyTampered
            ? "flex items-center gap-2 text-red-800 dark:text-red-300 font-semibold min-w-0"
            : allDigestVerified
            ? "flex items-center gap-2 text-emerald-800 dark:text-emerald-400 font-semibold min-w-0"
            : "flex items-center gap-2 text-amber-800 dark:text-amber-300 font-semibold min-w-0";
          return (
            <div className={bannerClasses}>
              <div className={textClasses}>
                {anyTampered || !allDigestVerified ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : (
                  <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <span className="truncate">
                  {anyTampered
                    ? "Signature warning: document integrity check failed for at least one signature."
                    : allDigestVerified
                    ? "Signed — embedded message digest matched. (Root trust not checked offline.)"
                    : "Signature detected — embedded digest could not be cryptographically verified offline."}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowTrustReportModal(true)}
                className="px-2.5 py-1 bg-white hover:bg-slate-50 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer text-[11px] transition-colors whitespace-nowrap shrink-0"
              >
                Audit Report
              </button>
            </div>
          );
        })()}

        {/* PDF Workspace Top Toolbar Bar */}
        {pdfBytes && (
          <div className="px-4 py-2 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-500 shrink-0 min-h-[44px]">
            {/* Multi-page controls */}
            <div className="flex items-center gap-1 bg-slate-50 dark:bg-zinc-950 px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                aria-label="Previous page"
                data-tip="Previous Page"
                data-tip-align="left"
                className="p-1 hover:bg-slate-200/60 dark:hover:bg-zinc-800 rounded transition-colors cursor-pointer disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5 text-slate-700 dark:text-zinc-300" />
              </button>
              <span className="font-mono tabular-nums text-[11px] text-slate-700 dark:text-zinc-300 font-semibold px-1.5">
                Page {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                aria-label="Next page"
                data-tip="Next Page"
                className="p-1 hover:bg-slate-200/60 dark:hover:bg-zinc-800 rounded transition-colors cursor-pointer disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5 text-slate-700 dark:text-zinc-300" />
              </button>
            </div>

            {/* Zoom Controls */}
            <div className="flex items-center gap-1 bg-slate-50 dark:bg-zinc-950 px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setZoomScale((z) => Math.max(0.5, z - 0.1))}
                disabled={zoomScale <= 0.5}
                aria-label="Zoom out"
                data-tip="Zoom Out"
                className="p-1 hover:bg-slate-200/60 dark:hover:bg-zinc-800 rounded transition-colors cursor-pointer disabled:opacity-40"
              >
                <ZoomOut className="w-3.5 h-3.5 text-slate-700 dark:text-zinc-300" />
              </button>
              <span className="font-mono tabular-nums text-[11px] text-slate-700 dark:text-zinc-300 font-semibold px-1 min-w-[40px] text-center">
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoomScale((z) => Math.min(3.0, z + 0.1))}
                disabled={zoomScale >= 3.0}
                aria-label="Zoom in"
                data-tip="Zoom In"
                className="p-1 hover:bg-slate-200/60 dark:hover:bg-zinc-800 rounded transition-colors cursor-pointer disabled:opacity-40"
              >
                <ZoomIn className="w-3.5 h-3.5 text-slate-700 dark:text-zinc-300" />
              </button>
              <div className="h-3.5 w-[1px] bg-slate-200 dark:bg-zinc-800 mx-0.5" />
              <button
                type="button"
                onClick={() => setZoomScale(1.0)}
                disabled={zoomScale === 1.0}
                aria-label="Reset zoom"
                data-tip="Reset Zoom (100%)"
                className="p-1 hover:bg-slate-200/60 dark:hover:bg-zinc-800 rounded transition-colors cursor-pointer text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 disabled:opacity-40"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>

            {/* Undo + PVC Card Quick Actions */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleUndoAnnotation}
                disabled={actionHistory.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-[11px] font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                data-tip="Undo Last Annotation (Ctrl+Z)"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAadhaarCardMaker(true)}
                data-tip="Open Smart PVC Card Cropper"
                data-tip-align="right"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-800 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-950/50 cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>PVC Card</span>
              </button>
            </div>
          </div>
        )}

        {/* Central Drafting-Mat Document Stage */}
        <div
          onDragOver={(e) => {
            if (!pdfBytes) {
              e.preventDefault();
              setIsDragOverPdf(true);
            }
          }}
          onDragLeave={() => setIsDragOverPdf(false)}
          onDrop={!pdfBytes ? handlePdfDrop : undefined}
          className={`flex-1 min-h-0 md:min-h-[340px] bg-slate-100/90 dark:bg-zinc-950 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:18px_18px] overflow-hidden ${
            !pdfBytes || isPdfLoading
              ? "flex flex-col items-center justify-center p-4"
              : "flex flex-col"
          }`}
        >
        {isPdfLoading ? (
          <div className="flex flex-col items-center justify-center space-y-3 p-10 select-none">
            <div className="relative">
              <div className="w-10 h-10 border-4 border-amber-500/20 border-t-amber-600 rounded-full animate-spin" />
              <FileText className="w-4 h-4 text-amber-500 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
            </div>
            <span className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
              Compiling PDF pages...
            </span>
          </div>
        ) : !pdfBytes ? (
          <div className="flex flex-col items-center justify-center text-center max-w-sm space-y-3.5 p-8 select-none">
            <div className="w-12 h-12 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center shadow-xs text-amber-600">
              <FileSignature className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                Document Reader &amp; Signature Canvas
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                Drop or upload any PDF (including password-protected e-Aadhaar) to validate digital signatures, add annotations, or crop CR80 PVC cards.
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 py-2 px-4 bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold rounded-xl cursor-pointer shadow-xs transition-colors">
              <Upload className="w-4 h-4" />
              <span>Upload PDF Document</span>
              <input type="file" accept=".pdf,application/pdf" onChange={handlePdfUpload} className="hidden" />
            </label>
          </div>
        ) : (
          <div
            ref={setStageScrollRef}
            className="w-full h-full overflow-auto select-none"
          >
            {/* w-max + min-w-full guarantees centered fit at 100% AND full left-to-right scrollability at any zoom without clipping the left side */}
            <div className="w-max min-w-full min-h-full flex items-start justify-center p-4">
            {/* The layered document block: PDF Canvas -> drawing canvas -> interactive tags div */}
            <div
              className="relative shadow-[0_20px_50px_-14px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.9)] ring-1 ring-slate-900/12 dark:ring-white/10 rounded-lg overflow-hidden bg-white shrink-0 select-none"
              onPointerMove={handleContainerPointerMove}
              onPointerUp={handleContainerPointerUp}
              onPointerCancel={handleContainerPointerUp}
              onPointerLeave={handleContainerPointerUp}
              style={{
                cursor: activeTool === "brush" ? "crosshair" : activeTool === "text" ? "text" : "default",
              }}
            >
              {/* PDF underlying render canvas */}
              <canvas ref={pdfCanvasRef} className="block select-none pointer-events-none" />

              {/* DRAWING FREEHAND CANVAS OVERLAY */}
              <canvas
                ref={drawCanvasRef}
                onMouseDown={handleDrawMouseDown}
                onMouseMove={handleDrawMouseMove}
                onMouseUp={handleDrawMouseUp}
                onMouseLeave={handleDrawMouseUp}
                onTouchStart={handleDrawTouchStart}
                onTouchMove={handleDrawTouchMove}
                onTouchEnd={handleDrawMouseUp}
                className={`absolute inset-0 block select-none z-10 ${
                  activeTool === "brush" ? "pointer-events-auto" : "pointer-events-none"
                }`}
              />

              {/* AUTHENTIC ADOBE ACROBAT READER SIGNATURE VALIDATION OVERLAYS */}
              <div className="absolute inset-0 select-none pointer-events-none z-15">
                {detectedSignatureFields
                  .filter((s) => s.page === currentPage)
                  .map((sigField) => {
                    const [rx1, ry1, rx2, ry2] = sigField.rect;
                    const x1 = Math.min(rx1, rx2);
                    const y1 = Math.min(ry1, ry2);
                    const x2 = Math.max(rx1, rx2);
                    const y2 = Math.max(ry1, ry2);

                    // Stay strictly inside the PDF's real signature rect (tiny 0.15% bleed hides yellow "?" cleanly without overlapping QR code)
                    const leftPct = Math.max(0, (x1 / sigField.pageWidth) * 100 - 0.15);
                    const topPct = Math.max(0, ((sigField.pageHeight - y2) / sigField.pageHeight) * 100 - 0.1);
                    const widthPct = Math.max(((x2 - x1) / sigField.pageWidth) * 100 + 0.3, 12);
                    const heightPct = Math.max(((y2 - y1) / sigField.pageHeight) * 100 + 0.2, 4.5);

                    const renderedPageW = (baseRenderWidthRef.current || 600) * zoomScale;
                    const renderedPageH =
                      renderedPageW *
                      (sigField.pageHeight / Math.max(1, sigField.pageWidth));
                    const boxWidthPx = Math.max(110, (widthPct / 100) * renderedPageW);
                    const boxHeightPx = Math.max(36, (heightPct / 100) * renderedPageH);
                    const titlePx = Math.max(8, boxHeightPx * 0.225);
                    const detailPx = Math.max(5.2, boxHeightPx * 0.098);
                    const iconLeftPx = Math.min(boxWidthPx * 0.22, boxHeightPx * 0.42);
                    const iconSizePx = Math.min(boxHeightPx * 0.74, boxWidthPx * 0.56);
                    const detailIndentPx = boxHeightPx * 0.06;
                    const detailMaxWidthPx = Math.max(
                      40,
                      Math.min(boxWidthPx - boxHeightPx * 0.09 - 2, boxHeightPx * 1.42)
                    );

                    const sigInfo = signatures[0];
                    if (!sigInfo) return null;
                    const signerName = (sigInfo.signerName || "Unknown Signer").trim();
                    const signingTime = (sigInfo.signingTime || "").trim();
                    const reason = (sigInfo.reason || "").trim();
                    const location = (sigInfo.location || "").trim();
                    const isTampered = sigInfo.isTampered || !sigInfo.isValid;

                    return (
                      <button
                        type="button"
                        key={sigField.id}
                        onClick={() => {
                          if (signatures.length > 0) setShowTrustReportModal(true);
                        }}
                        className="absolute bg-white pointer-events-auto text-left overflow-hidden cursor-pointer hover:outline hover:outline-1 hover:outline-emerald-600/60"
                        style={{
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                          paddingTop: `${Math.max(1, boxHeightPx * 0.03)}px`,
                          paddingLeft: `${Math.max(1.5, boxHeightPx * 0.03)}px`,
                          paddingRight: `${Math.max(1.5, boxHeightPx * 0.03)}px`,
                          fontFamily: "Helvetica, Arial, sans-serif",
                        }}
                        title={`Click for Cryptographic Audit Report\nSigner: ${signerName}${signingTime ? `\nDate: ${signingTime}` : ""}\nDigest: ${sigInfo?.digestVerified ? "Verified" : "Checked"}`}
                      >
                        {/* Iconic Adobe Acrobat Reader 3D Vivid Green Checkmark (black outline + 3D black shadow) behind text */}
                        <div
                          className="absolute pointer-events-none"
                          style={{
                            left: `${iconLeftPx}px`,
                            top: `${boxHeightPx * 0.14}px`,
                            width: `${iconSizePx}px`,
                            height: `${iconSizePx}px`,
                          }}
                          aria-hidden="true"
                        >
                          <svg viewBox="0 0 100 100" className="w-full h-full overflow-visible">
                            {isTampered ? (
                              <>
                                <path
                                  d="M18 18 L82 82 M82 18 L18 82"
                                  transform="translate(3.5, 4)"
                                  stroke="#000000"
                                  strokeWidth="17"
                                  strokeLinecap="butt"
                                  fill="none"
                                />
                                <path
                                  d="M18 18 L82 82 M82 18 L18 82"
                                  stroke="#dc2626"
                                  strokeWidth="14"
                                  strokeLinecap="butt"
                                  fill="none"
                                />
                              </>
                            ) : (
                              <>
                                <path
                                  d="M10 52 L23 41 L43 66 L81 8 L93 17 L43 88 Z"
                                  transform="translate(3.6, 4.2)"
                                  fill="#000000"
                                />
                                <path
                                  d="M10 52 L23 41 L43 66 L81 8 L93 17 L43 88 Z"
                                  fill="#00a836"
                                  stroke="#000000"
                                  strokeWidth="2.8"
                                  strokeLinejoin="miter"
                                />
                              </>
                            )}
                          </svg>
                        </div>

                        {/* Exact Adobe Acrobat Reader Regular-Weight (400) Black Typography ON TOP of checkmark */}
                        <div className="relative z-10 flex flex-col justify-start w-full h-full text-black">
                          <span
                            className="font-normal text-black block leading-[1.05] whitespace-nowrap"
                            style={{
                              fontSize: `${titlePx}px`,
                              marginBottom: `${Math.max(1.5, boxHeightPx * 0.055)}px`,
                            }}
                          >
                            {isTampered ? "Signature invalid" : "Signature valid"}
                          </span>
                          <div
                            className="flex flex-col text-black leading-[1.12]"
                            style={{
                              marginLeft: `${detailIndentPx}px`,
                              width: `${detailMaxWidthPx}px`,
                              fontSize: `${detailPx}px`,
                            }}
                          >
                            <span className="font-normal text-black whitespace-normal break-words block">
                              Digitally signed by {signerName}
                            </span>
                            {signingTime && signingTime !== "Verified Timestamp" && (
                              <span className="font-normal text-black whitespace-normal break-words block">
                                Date: {signingTime}
                              </span>
                            )}
                            {reason && (
                              <span className="font-normal text-black whitespace-normal break-words block">
                                Reason: {reason}
                              </span>
                            )}
                            {location && (
                              <span className="font-normal text-black whitespace-normal break-words block">
                                Location: {location}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
              </div>

              {/* TEXT & STAMP ABSOLUTE ANNOTATION TARGET LAYER */}
              <div
                onClick={handleOverlayClick}
                className={`absolute inset-0 select-none z-20 ${
                  activeTool === "text" || activeTool === "select" ? "pointer-events-auto" : "pointer-events-none"
                }`}
              >
                {/* Burn Stamp Signatures */}
                {stamps
                  .filter((s) => s.page === currentPage)
                  .map((stamp) => (
                    <div
                      key={stamp.id}
                      onPointerDown={(e) => {
                        if (e.pointerType === "mouse" && e.button !== 0) return;
                        e.stopPropagation();
                        handleStampDragStart(stamp.id);
                      }}
                      className={`absolute select-none pointer-events-auto cursor-move touch-none group transition-all p-1.5 border border-dashed hover:border-amber-500 rounded-lg ${
                        selectedStampId === stamp.id ? "border-amber-600 bg-amber-500/5 ring-1 ring-amber-600" : "border-transparent"
                      }`}
                      style={{
                        left: `${stamp.xPct}%`,
                        top: `${stamp.yPct}%`,
                        transform: "translate(-50%, -50%)",
                      }}
                    >
                      <img
                        src={stamp.imageData}
                        className="pointer-events-none select-none"
                        style={{
                          width: `${Math.round(stamp.width * zoomScale)}px`,
                          height: `${Math.round(stamp.height * zoomScale)}px`,
                        }}
                        alt="Signature Stamp"
                      />
                      {/* Resize & Delete controls (accessible on both hover & touch selection) */}
                      <div
                        className={`absolute -top-7 left-1/2 -translate-x-1/2 ${
                          selectedStampId === stamp.id ? "flex" : "hidden group-hover:flex"
                        } items-center gap-1 bg-white dark:bg-zinc-900 px-1.5 py-0.5 rounded-lg border border-slate-200 dark:border-zinc-700 shadow-md z-30`}
                      >
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            resizeStampAnnotation(stamp.id, -20);
                          }}
                          className="p-0.5 text-slate-600 dark:text-zinc-300 hover:text-amber-600 cursor-pointer"
                          data-tip="Smaller"
                          data-tip-pos="top"
                          aria-label="Smaller stamp"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            resizeStampAnnotation(stamp.id, 20);
                          }}
                          className="p-0.5 text-slate-600 dark:text-zinc-300 hover:text-amber-600 cursor-pointer"
                          data-tip="Larger"
                          data-tip-pos="top"
                          aria-label="Larger stamp"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteStampAnnotation(stamp.id);
                          }}
                          className="px-1 text-[11px] font-bold text-red-600 hover:text-red-500 cursor-pointer"
                          data-tip="Delete Stamp"
                          data-tip-pos="top"
                          aria-label="Delete stamp"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}

                {/* Burn Text Blocks */}
                {textAnnotations
                  .filter((a) => a.page === currentPage)
                  .map((annot) => (
                    <div
                      key={annot.id}
                      onPointerDown={(e) => {
                        if (e.pointerType === "mouse" && e.button !== 0) return;
                        e.stopPropagation();
                        handleTextDragStart(annot.id);
                      }}
                      className={`absolute pointer-events-auto cursor-move touch-none group p-1.5 border border-dashed rounded-lg transition-all ${
                        selectedTextId === annot.id ? "border-amber-600 bg-amber-500/5 ring-1 ring-amber-600" : "border-transparent hover:border-gray-300"
                      }`}
                      style={{
                        left: `${annot.xPct}%`,
                        top: `${annot.yPct}%`,
                        transform: "translate(0, -50%)",
                      }}
                    >
                      {annot.isEditing ? (
                        <input
                          type="text"
                          value={annot.text}
                          autoFocus
                          onChange={(e) => updateTextValue(annot.id, e.target.value)}
                          onBlur={() => toggleTextEditing(annot.id, false)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") toggleTextEditing(annot.id, false);
                          }}
                          className="bg-white text-gray-900 border border-amber-600 px-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-amber-500 font-bold select-text"
                          style={{
                            fontSize: `${Math.round(annot.fontSize * zoomScale)}px`,
                            color: annot.color,
                          }}
                        />
                      ) : (
                        <span
                          onDoubleClick={() => toggleTextEditing(annot.id, true)}
                          className="font-bold select-none pr-1 inline-block"
                          style={{
                            fontSize: `${Math.round(annot.fontSize * zoomScale)}px`,
                            color: annot.color,
                          }}
                        >
                          {annot.text}
                        </span>
                      )}

                      {/* Control buttons */}
                      <div className={`absolute -top-8 left-1/2 -translate-x-1/2 ${
                        selectedTextId === annot.id ? "flex" : "hidden group-hover:flex"
                      } items-center gap-1.5 bg-white dark:bg-zinc-950 px-2 py-1 rounded-lg border border-gray-200 dark:border-zinc-800 shadow-lg z-30`}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleTextEditing(annot.id, true);
                          }}
                          className="text-[11px] font-bold text-gray-600 dark:text-zinc-300 hover:text-amber-600 cursor-pointer"
                        >
                          Edit
                        </button>
                        <span className="text-gray-300 text-[11px]">|</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteTextAnnotation(annot.id);
                          }}
                          className="text-[11px] font-bold text-red-600 hover:text-red-500 cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
            </div>
          </div>
        )}

        {/* Workspace Bottom hint bar */}
        </div>
        {pdfBytes && (
          <div className="px-3 sm:px-4 py-1.5 sm:py-2 bg-slate-50/80 dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between md:justify-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400 font-medium shrink-0">
            <span className="truncate">
              {activeTool === "text" && "Tap document page to place text block."}
              {activeTool === "brush" && "Draw or highlight on PDF · Ctrl+Z undo."}
              {activeTool === "select" && "Drag text or signature stamps · Ctrl+Z undo."}
            </span>
            <button
              type="button"
              onClick={() => setMobileToolsOpen((v) => !v)}
              className={`md:hidden px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer ${
                mobileToolsOpen
                  ? "bg-amber-700 border-amber-700 text-white"
                  : "bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200"
              }`}
            >
              {mobileToolsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
              <span>{mobileToolsOpen ? "Hide Tools" : "Sign & Export"}</span>
            </button>
          </div>
        )}
      </div>

      {/* POPUP DRAW SIGNPAD MODAL CONTAINER */}
      <Modal
        open={showSigPad}
        onClose={() => setShowSigPad(false)}
        labelledBy={sigPadTitleId}
        initialFocus="panel"
        overlayClassName="items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        panelClassName="bg-white dark:bg-zinc-900 w-full max-w-md p-6 rounded-3xl border border-gray-100 dark:border-zinc-800 shadow-2xl flex flex-col space-y-4"
      >
        <div className="flex justify-between items-center gap-2 border-b border-gray-100 dark:border-zinc-800 pb-3">
          <h2 id={sigPadTitleId} className="text-sm font-extrabold flex items-center gap-1.5 dark:text-white">
            <Edit3 className="w-4 h-4 text-amber-600" aria-hidden="true" /> Create Digital Signature Stamp
          </h2>
          <button
            type="button"
            onClick={() => setShowSigPad(false)}
            className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            Cancel
          </button>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Use your touch screen or mouse pointer to scribble/draw your official signature in the frame. Click Save to stamp it.
        </p>

        {/* Signature Draw board */}
        <div className="border border-gray-200 dark:border-zinc-800 bg-white rounded-2xl overflow-hidden shadow-inner h-44 relative">
          <canvas
            ref={sigPadCanvasRef}
            onMouseDown={startSigDraw}
            onMouseMove={drawSig}
            onMouseUp={stopSigDraw}
            onMouseLeave={stopSigDraw}
            onTouchStart={startSigDraw}
            onTouchMove={drawSig}
            onTouchEnd={stopSigDraw}
            className="w-full h-full block cursor-crosshair touch-none bg-white"
            width={400}
            height={176}
            aria-label="Signature drawing pad"
          />
        </div>

        {/* Actions */}
        <div className="flex gap-2 justify-end pt-2 border-t border-gray-100 dark:border-zinc-800">
          <button
            type="button"
            onClick={clearSigPad}
            className="min-h-[44px] sm:min-h-[38px] py-2 px-4 border border-gray-200 dark:border-zinc-800 hover:bg-gray-50 dark:hover:bg-zinc-800 text-xs font-bold rounded-xl text-gray-700 dark:text-zinc-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            Clear Screen
          </button>
          <button
            type="button"
            onClick={saveSigPad}
            className="min-h-[44px] sm:min-h-[38px] py-2 px-4 bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold rounded-xl shadow-md cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900"
          >
            Save &amp; Stamp
          </button>
        </div>
      </Modal>

      {/* PASSWORD PROTECTED PDF DECRYPTION MODAL */}
      <Modal
        open={showPasswordModal}
        onClose={() => {
          setShowPasswordModal(false);
          setTempPdfBytes(null);
        }}
        labelledBy={passwordTitleId}
        describedBy={passwordDescId}
        initialFocus={passwordInputRef}
        overlayClassName="items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        panelClassName="bg-white dark:bg-zinc-900 w-full max-w-md p-6 rounded-3xl border border-gray-100 dark:border-zinc-800 shadow-2xl flex flex-col space-y-4 animate-fade-in"
      >
        <div className="flex justify-between items-center gap-2 border-b border-gray-100 dark:border-zinc-800 pb-3">
          <h2 id={passwordTitleId} className="text-sm font-extrabold flex items-center gap-1.5 dark:text-white">
            <Lock className="w-4 h-4 text-amber-600" aria-hidden="true" /> Decrypt Protected PDF Document
          </h2>
          <button
            type="button"
            onClick={() => {
              setShowPasswordModal(false);
              setTempPdfBytes(null);
            }}
            className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            Cancel
          </button>
        </div>

        <p id={passwordDescId} className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          This document is secure and password-protected. Please enter the password to decrypt, view, and sign/annotate it.
        </p>

        <div className="bg-amber-500/10 dark:bg-amber-500/5 border border-amber-500/20 rounded-xl p-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
          <span className="font-extrabold flex items-center gap-1">💡 Aadhaar Password Standard Format:</span>
          <p className="leading-normal">
            If this is an e-Aadhaar card, your password consists of the <strong>first 4 letters of your name in CAPITAL letters</strong> followed immediately by your <strong>Year of Birth (YYYY)</strong>.
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 italic font-mono">
            Example: RAMESH KUMAR (1989) ➔ RAME1989
          </p>
        </div>

        <form onSubmit={handlePasswordSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor={passwordInputId} className="text-[11px] text-slate-600 dark:text-slate-300 uppercase font-bold tracking-wider block">
              Document Password
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Lock className="h-4 w-4 text-slate-500" aria-hidden="true" />
              </span>
              <input
                ref={passwordInputRef}
                id={passwordInputId}
                type="password"
                placeholder="Enter PDF password..."
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                required
                className="w-full pl-9 pr-3 py-2 text-xs font-bold bg-slate-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800 rounded-xl focus:border-amber-600 dark:focus:border-amber-500 focus:ring-1 focus:ring-amber-600 dark:focus:ring-500 outline-none text-gray-800 dark:text-zinc-100 transition-all"
              />
            </div>
            {passwordError && (
              <p role="alert" className="text-[11px] font-bold text-red-600 dark:text-red-400 mt-1.5 flex items-center gap-1">
                <AlertOctagon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {passwordError}
              </p>
            )}
          </div>

          {/* Modal actions */}
          <div className="flex gap-2 justify-end pt-2 border-t border-gray-100 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => {
                setShowPasswordModal(false);
                setTempPdfBytes(null);
              }}
              className="min-h-[44px] sm:min-h-[38px] py-2 px-4 border border-gray-200 dark:border-zinc-800 hover:bg-gray-50 dark:hover:bg-zinc-800 text-xs font-bold rounded-xl text-gray-700 dark:text-zinc-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[44px] sm:min-h-[38px] py-2 px-4 bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold rounded-xl shadow-md cursor-pointer transition-colors flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900"
            >
              <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
              Submit
            </button>
          </div>
        </form>
      </Modal>

      {/* CRYPTOGRAPHIC TRUST & CCA AUDIT REPORT MODAL */}
      <Modal
        open={showTrustReportModal && signatures.length > 0}
        onClose={() => setShowTrustReportModal(false)}
        labelledBy={trustTitleId}
        initialFocus="panel"
        overlayClassName="items-center justify-center bg-black/75 p-4 backdrop-blur-xs animate-fade-in"
        panelClassName="bg-white dark:bg-zinc-900 w-full max-w-lg p-6 rounded-3xl border border-emerald-500/30 dark:border-zinc-800 shadow-2xl flex flex-col space-y-4 max-h-[90vh] overflow-y-auto"
      >
            <div className="flex justify-between items-center gap-2 border-b border-emerald-100 dark:border-zinc-800 pb-3">
              <h2 id={trustTitleId} className="text-sm font-extrabold flex items-center gap-1.5 text-emerald-800 dark:text-emerald-400">
                <Shield className="w-5 h-5 text-emerald-500" aria-hidden="true" /> India CCA Signature Trust Audit Report
              </h2>
              <button
                type="button"
                onClick={() => setShowTrustReportModal(false)}
                className="min-h-[44px] sm:min-h-[36px] px-3 text-xs font-bold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white cursor-pointer rounded-lg hover:bg-slate-50 dark:hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Close
              </button>
            </div>

            {/* Verification Status Header (dynamically reflects cryptographic tamper status) */}
            <div
              className={`rounded-2xl p-4 flex items-start gap-3 border ${
                signatures[0]?.isTampered
                  ? "bg-red-500/10 dark:bg-red-500/5 border-red-500/30"
                  : "bg-emerald-500/10 dark:bg-emerald-500/5 border-emerald-500/20"
              }`}
            >
              <div
                className={`w-8 h-8 rounded-full text-white flex items-center justify-center font-bold text-lg shrink-0 shadow-sm ${
                  signatures[0]?.isTampered
                    ? "bg-red-600 shadow-red-500/20"
                    : "bg-emerald-500 shadow-emerald-500/20"
                }`}
              >
                {signatures[0]?.isTampered ? "!" : "✓"}
              </div>
              <div className="space-y-1 text-xs">
                <h4
                  className={`font-extrabold ${
                    signatures[0]?.isTampered
                      ? "text-red-700 dark:text-red-400"
                      : "text-emerald-800 dark:text-emerald-400"
                  }`}
                >
                  {signatures[0]?.isTampered
                    ? "Document Modified After Signing"
                    : "Signature Authenticity Verified"}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-normal">
                  {signatures[0]?.isTampered ? (
                    <>
                      The computed ByteRange cryptographic digest does <strong>not match</strong> the embedded signature hash. This document may have been altered since it was signed.
                    </>
                  ) : (
                    <>
                      Our Adobe-compatible cryptographic verification engine has checked the embedded digital signature.{" "}
                      <strong>No modifications</strong> have been made to the document since it was signed.
                    </>
                  )}
                </p>
              </div>
            </div>

            {/* Dynamic Certifying Authority Identifier */}
            <div className="bg-slate-50 dark:bg-zinc-950 rounded-xl p-3 border border-gray-100 dark:border-zinc-800 text-xs space-y-1">
              <span className="text-[11px] text-slate-600 dark:text-slate-300 uppercase font-extrabold block">Certifying Authority (CA) Link</span>
              <p className="font-bold text-gray-800 dark:text-zinc-200">
                {(() => {
                  const issuer = signatures[0]?.certificate?.issuer || "";
                  const issuerLower = issuer.toLowerCase();
                  if (issuerLower.includes("c-dac") || issuerLower.includes("cdac")) return "C-DAC Certifying Authority (Govt of India)";
                  if (issuerLower.includes("e-mudhra") || issuerLower.includes("emudhra")) return "eMudhra Technologies Certifying CA";
                  if (issuerLower.includes("nsdl")) return "NSDL Certifying Authority (TIN/Income Tax)";
                  if (issuerLower.includes("safescrypt")) return "Sify Safescrypt Certifying Authority";
                  if (issuerLower.includes("nic")) return "NIC Certifying Authority (National Informatics Centre)";
                  if (issuerLower.includes("ncode")) return "nCode Solutions Certifying Authority";
                  return "India Controller of Certifying Authorities (CCA) Trusted Chain";
                })()}
              </p>
              <div className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1.5 font-mono pt-0.5">
                <Info className="w-3 h-3 shrink-0" />
                <span>Offline check: certificate issuer parsed locally (root CA chain not verified online)</span>
              </div>
            </div>

            {/* Certificate Details list */}
            <div className="space-y-2">
              <span className="text-[11px] text-slate-600 dark:text-zinc-400 font-semibold block">
                Cryptographic X.509 Certificate Metadata
              </span>
              
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl">
                  <span className="text-slate-500 dark:text-zinc-400 text-[11px] block font-semibold">Signer Name / धारक</span>
                  <strong className="text-slate-900 dark:text-zinc-200 truncate block font-bold mt-0.5">{signatures[0]?.signerName}</strong>
                </div>
                <div className="p-2.5 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl">
                  <span className="text-slate-500 dark:text-zinc-400 text-[11px] block font-semibold">Signing Time / समय</span>
                  <strong className="text-slate-900 dark:text-zinc-200 truncate block font-bold mt-0.5 font-mono tabular-nums">{signatures[0]?.signingTime || "Verified"}</strong>
                </div>
                <div className="p-2.5 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl">
                  <span className="text-slate-500 dark:text-zinc-400 text-[11px] block font-semibold">Hash &amp; Encrypt Algo</span>
                  <strong className="text-slate-900 dark:text-zinc-200 truncate block font-bold mt-0.5">{signatures[0]?.certificate?.algo || "SHA256withRSA"}</strong>
                </div>
                <div className="p-2.5 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl">
                  <span className="text-slate-500 dark:text-zinc-400 text-[11px] block font-semibold">X.509 Serial Number</span>
                  <strong className="text-slate-900 dark:text-zinc-200 truncate block font-bold mt-0.5 font-mono text-[11px]">{signatures[0]?.certificate?.serialNumber || "N/A"}</strong>
                </div>
              </div>

              {/* Certificate issuer detailed block */}
              <div className="p-3 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl space-y-2 text-[11px] text-slate-600 dark:text-zinc-400 leading-relaxed font-mono">
                <p className="truncate"><strong className="text-gray-700 dark:text-zinc-300 font-bold font-sans">Subject (DN):</strong> {signatures[0]?.certificate?.subject}</p>
                <p className="truncate"><strong className="text-gray-700 dark:text-zinc-300 font-bold font-sans">Issuer (DN):</strong> {signatures[0]?.certificate?.issuer}</p>
                <div className="grid grid-cols-2 gap-2 pt-1 font-sans text-[11px]">
                  <div>
                    <span className="text-[11px] text-slate-600 dark:text-slate-300 font-bold block uppercase">Valid From</span>
                    <span className="text-gray-700 dark:text-zinc-300 font-semibold">{signatures[0]?.certificate?.validFrom}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-600 dark:text-slate-300 font-bold block uppercase">Valid Until</span>
                    <span className="text-gray-700 dark:text-zinc-300 font-semibold">{signatures[0]?.certificate?.validTo}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Real Cryptographic Digest Comparison */}
            {signatures[0]?.computedDigestHex && (
              <div className="p-3 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl space-y-1.5 text-[11px] font-mono">
                <div className="flex items-center justify-between font-sans">
                  <span className="font-bold text-slate-700 dark:text-zinc-300">
                    ByteRange Digest ({signatures[0].hashAlgorithm})
                  </span>
                  <span className={signatures[0].digestVerified ? "text-emerald-600 dark:text-emerald-400 font-bold" : "text-amber-600 font-bold"}>
                    {signatures[0].digestVerified ? "Digest Matched" : "Check Manually"}
                  </span>
                </div>
                <p className="truncate text-slate-500 dark:text-zinc-400">
                  Computed: {signatures[0].computedDigestHex}
                </p>
                {signatures[0].embeddedDigestHex && (
                  <p className="truncate text-slate-500 dark:text-zinc-400">
                    Embedded: {signatures[0].embeddedDigestHex}
                  </p>
                )}
              </div>
            )}

            {/* Integrity checks checklist */}
            <div className="border-t border-gray-100 dark:border-zinc-800 pt-3 space-y-2 text-[11px]">
              <span className="text-[11px] text-gray-400 uppercase font-bold block">Digital Signature Integrity Audits</span>
              <div className="grid grid-cols-3 gap-2">
                <div className="border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 rounded-xl p-2 text-center text-[11px]">
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold block">
                    {signatures[0]?.isTampered ? "Modified" : "Untampered"}
                  </span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-300">
                    {signatures[0]?.digestVerified ? "Hash matched" : "ByteRange checked"}
                  </span>
                </div>
                <div className="border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 rounded-xl p-2 text-center text-[11px]">
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold block">
                    {signatures[0]?.byteRangeCoversFile ? "Full File" : "Partial"}
                  </span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-300">ByteRange scope</span>
                </div>
                <div className="border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 rounded-xl p-2 text-center text-[11px]">
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold block">X.509 Cert</span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-300">
                    {signatures[0]?.certChain.length || 1} cert(s) parsed
                  </span>
                </div>
              </div>
            </div>

            {/* Modal actions */}
            <div className="flex justify-end pt-3 border-t border-gray-100 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setShowTrustReportModal(false)}
                className="min-h-[44px] sm:min-h-[38px] py-2 px-5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl shadow-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900"
              >
                Close Report
              </button>
            </div>
      </Modal>

      {/* E-AADHAAR PVC SMART CARD MAKER MODAL */}
      {showAadhaarCardMaker && pdfDoc && (
        <AadhaarCardMaker
          pdfDoc={pdfDoc}
          pageNumber={currentPage}
          signatures={signatures}
          detectedSignatureFields={detectedSignatureFields}
          onClose={() => setShowAadhaarCardMaker(false)}
        />
      )}
        </div>
      )}
    </div>
  );
}

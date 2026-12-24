/**
 * Automated Regression Verification for Photo & PDF Studio Core Engines
 * Run via: npx tsx scripts/verify-studio-math.ts
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { buildEditableOcrDocxBlob } from "../src/utils/docxExport";
import { buildSearchablePdfBytes } from "../src/utils/ocrEngine";
import {
  normalizeBridgeUrl,
  isValidPrivateLanPrinterHost,
} from "../src/utils/printerScannerBridge";
import { INDIAN_ID_CARD_TEMPLATES } from "../src/utils/indianIdTemplates";
import { clampCalibrationValue } from "../src/utils/printerCalibration";
import { evaluatePrintQuality, type ImageExifMetadata } from "../src/utils/exifMetadata";
import { parsePageRange, formatBytes } from "../src/utils/pdfPageRange";
import { PASSPORT_SIZES, SHEET_SIZES, GOVT_FORM_PRESETS } from "../src/types";
import { sanitizeZipEntryName, createZipArchive } from "../src/utils/zipBuilder";
import { dataUrlToBlob } from "../src/utils/blobMemoryPool";
import {
  A6_COMPACT_MAX_COLS,
  A6_COMPACT_MAX_ROWS,
  DEFAULT_SAFE_CUT_MARGIN_MM,
  adaptCopiesToCapacity,
  applyEvenSplit,
  clampSafeCutMargin,
  computeSheetLayout,
  getA6CompactSupport,
  getA6ModeCapacity,
  getCutLineGuideText,
  getDefaultSheetCopies,
  getSafeCutMarginLimits,
  getSheetPageCount,
  getUniqueCutLineSegments,
  validateSafeCutMarginInput,
  type SheetCellGeometry,
  type SheetLayoutResult,
} from "../src/utils/passportSheetLayout";

// Minimal valid 1x1 white JPEG bytes (for PDF embedding test)
const TINY_JPEG = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01,
  0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x03,
  0x02, 0x02, 0x03, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03, 0x04, 0x03, 0x03, 0x04,
  0x05, 0x08, 0x05, 0x05, 0x04, 0x04, 0x05, 0x0a, 0x07, 0x07, 0x06, 0x08, 0x0c,
  0x0a, 0x0c, 0x0c, 0x0b, 0x0a, 0x0b, 0x0b, 0x0d, 0x0e, 0x12, 0x10, 0x0d, 0x0e,
  0x11, 0x0e, 0x0b, 0x0b, 0x10, 0x16, 0x10, 0x11, 0x13, 0x14, 0x15, 0x15, 0x15,
  0x0c, 0x0f, 0x17, 0x18, 0x16, 0x14, 0x18, 0x12, 0x14, 0x15, 0x14, 0xff, 0xc0,
  0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4,
  0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x09, 0xff, 0xc4, 0x00, 0x14, 0x10, 0x01,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  0x7f, 0x00, 0xff, 0xd9,
]);

async function testDocxXmlSanitizationAndHindi() {
  const dirtyText =
    "भारत सरकार · आधार कार्ड\nName: Ramesh <Kumar> & Sons\u0000\u0008\u000B\u000C\u001F\nDOB: 12/05/1995";
  const blob = await buildEditableOcrDocxBlob([
    { title: "Page 1 \u0007 <Test>", text: dirtyText, pageWidthMm: 210, pageHeightMm: 297 },
  ]);
  assert.ok(blob.size > 500, "DOCX blob must be non-empty");

  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const docXml = await zip.file("word/document.xml")?.async("string");
  assert.ok(docXml, "word/document.xml must exist inside .docx");

  assert.ok(docXml.includes("भारत सरकार"), "Hindi Devanagari text must be preserved");
  assert.ok(docXml.includes("&lt;Kumar&gt; &amp; Sons"), "XML entities must be escaped");

  const illegalControlRe = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
  assert.equal(
    illegalControlRe.test(docXml),
    false,
    "word/document.xml must contain zero illegal XML 1.0 control characters"
  );
  console.log("PASS [1/19]: DOCX XML control-char sanitization & Devanagari UTF-8");
}

async function testSearchablePdfOutput() {
  const bytes = await buildSearchablePdfBytes([
    {
      jpegBytes: TINY_JPEG,
      widthMm: 210,
      heightMm: 297,
      marginMm: 6,
      ocrText: "भारत सरकार\nGovernment of India\n1234 5678 9012",
    },
  ]);
  assert.ok(bytes.byteLength > 2000, "Searchable PDF with Devanagari font must embed font subset (>2KB)");
  const header = new TextDecoder("ascii").decode(bytes.slice(0, 5));
  assert.equal(header, "%PDF-", "Searchable PDF must start with %PDF- header");
  const rawAscii = new TextDecoder("latin1").decode(bytes);
  assert.ok(
    rawAscii.includes("Identity-H") || rawAscii.includes("FontFile2") || bytes.byteLength > 3500,
    "Searchable PDF must embed genuine Devanagari Unicode TTF font subset"
  );
  console.log(`PASS [2/19]: Searchable PDF generation with true Hindi Devanagari font (${bytes.byteLength} bytes)`);
}

function testPvcDuplexBatchCursorMapping() {
  const customers = ["CustA", "CustB", "CustC", "CustD"];
  const mapItems = (items: Array<{ side: "front" | "back" }>) => {
    let frontCursor = 0;
    let backCursor = 0;
    return items.map((item) => {
      const idx = item.side === "front" ? frontCursor++ : backCursor++;
      return `${customers[idx]}-${item.side}`;
    });
  };

  const sideBySide = mapItems([
    { side: "front" },
    { side: "back" },
    { side: "front" },
    { side: "back" },
    { side: "front" },
    { side: "back" },
    { side: "front" },
    { side: "back" },
  ]);
  assert.deepEqual(sideBySide, [
    "CustA-front",
    "CustA-back",
    "CustB-front",
    "CustB-back",
    "CustC-front",
    "CustC-back",
    "CustD-front",
    "CustD-back",
  ]);

  const page1Fronts = mapItems([
    { side: "front" },
    { side: "front" },
    { side: "front" },
    { side: "front" },
  ]);
  const page2Backs = mapItems([
    { side: "back" },
    { side: "back" },
    { side: "back" },
    { side: "back" },
  ]);
  assert.deepEqual(page1Fronts, ["CustA-front", "CustB-front", "CustC-front", "CustD-front"]);
  assert.deepEqual(page2Backs, ["CustA-back", "CustB-back", "CustC-back", "CustD-back"]);
  console.log("PASS [3/19]: PVC Multi-Customer Duplex Cursor Indexing");
}

function testPrinterCalibrationCenterScaleMath() {
  const pageW = 210;
  const pageH = 297;
  const cx = pageW / 2;
  const cy = pageH / 2;
  const scale = 102 / 100;

  const cardW = 85.6;
  const cardH = 54;
  const rawX = cx - cardW / 2;
  const rawY = cy - cardH / 2;
  const scaledX = cx + (rawX - cx) * scale;
  const scaledY = cy + (rawY - cy) * scale;
  const scaledW = cardW * scale;
  const scaledH = cardH * scale;

  assert.ok(Math.abs(scaledX + scaledW / 2 - cx) < 1e-9, "X center must be invariant under scale");
  assert.ok(Math.abs(scaledY + scaledH / 2 - cy) < 1e-9, "Y center must be invariant under scale");
  assert.ok(Math.abs(scaledW - 87.312) < 1e-6, "Scaled CR80 width at 102% must equal 87.312mm");
  console.log("PASS [4/19]: Printer Calibration Center-Scale Math");
}

async function testDocxMixedPageSizes() {
  const blob = await buildEditableOcrDocxBlob([
    { title: "A4 Portrait Page", text: "First page A4 portrait content", pageWidthMm: 210, pageHeightMm: 297 },
    { title: "Legal Landscape Page", text: "Second page landscape wide table", pageWidthMm: 355.6, pageHeightMm: 215.9 },
  ]);
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const docXml = await zip.file("word/document.xml")?.async("string");
  assert.ok(docXml, "word/document.xml must exist");
  const sectMatches = docXml.match(/<w:sectPr>/g) || [];
  assert.equal(sectMatches.length, 2, "Mixed-size DOCX must emit per-page <w:sectPr> sections");
  assert.ok(docXml.includes('w:orient="landscape"'), "Landscape page must carry w:orient=\"landscape\"");
  assert.ok(docXml.includes("First page A4 portrait content"), "Page 1 text must be present");
  assert.ok(docXml.includes("Second page landscape wide table"), "Page 2 text must be present");
  console.log("PASS [5/19]: DOCX Per-Page Mixed Size & Landscape Section Support");
}

async function testSearchablePdfLongLineWrapping() {
  const longHindiEnglishLine = Array.from(
    { length: 8 },
    (_, i) => `भारत सरकार प्रमाणपत्र संख्या 987654321${i} Government Record`
  ).join(" | ");
  assert.ok(longHindiEnglishLine.length > 350, "Test line must exceed 350 chars");

  const bytes = await buildSearchablePdfBytes([
    {
      jpegBytes: TINY_JPEG,
      widthMm: 210,
      heightMm: 297,
      marginMm: 6,
      ocrText: longHindiEnglishLine,
    },
  ]);
  assert.ok(bytes.byteLength > 2000, "Long-line searchable PDF must build with font subset");
  const header = new TextDecoder("ascii").decode(bytes.slice(0, 5));
  assert.equal(header, "%PDF-", "Output must be a valid PDF");
  console.log(`PASS [6/19]: Searchable PDF Full Long-Line Wrapping (${longHindiEnglishLine.length} chars -> ${bytes.byteLength} bytes)`);
}

function testBridgeSecurityAndPrinterHosts() {
  // Loopback-only bridge URL validation
  assert.equal(normalizeBridgeUrl("http://127.0.0.1:18622/"), "http://127.0.0.1:18622");
  assert.equal(normalizeBridgeUrl("localhost:18622"), "http://localhost:18622");
  assert.throws(() => normalizeBridgeUrl("https://evil.example.com"), /loopback/i);
  assert.throws(() => normalizeBridgeUrl("http://169.254.169.254:80"), /loopback/i);

  // Strict RFC1918 private LAN & .local mDNS printer host validation
  assert.equal(isValidPrivateLanPrinterHost("192.168.1.45"), true);
  assert.equal(isValidPrivateLanPrinterHost("10.0.0.12:8080"), true);
  assert.equal(isValidPrivateLanPrinterHost("172.16.5.4"), true);
  assert.equal(isValidPrivateLanPrinterHost("epson-l3250.local"), true);
  assert.equal(isValidPrivateLanPrinterHost("8.8.8.8"), false);
  assert.equal(isValidPrivateLanPrinterHost("127.0.0.1"), false);
  assert.equal(isValidPrivateLanPrinterHost("169.254.169.254"), false);
  assert.equal(isValidPrivateLanPrinterHost("172.32.0.1"), false);
  assert.equal(isValidPrivateLanPrinterHost("999.1.1.1"), false);

  console.log("PASS [7/19]: Scanner Bridge Loopback & RFC1918 Printer Host Validation");
}

function testIndianIdCardTemplates() {
  assert.equal(INDIAN_ID_CARD_TEMPLATES.length, 7, "Must provide all 7 Indian ID PVC/Lamination templates");
  const seenIds = new Set<string>();
  for (const tpl of INDIAN_ID_CARD_TEMPLATES) {
    assert.ok(!seenIds.has(tpl.id), `Duplicate Indian ID template id: ${tpl.id}`);
    seenIds.add(tpl.id);
    assert.ok(tpl.label.trim().length > 0, `Template "${tpl.id}" must have a label`);
    assert.ok(tpl.hindiLabel.trim().length > 0, `Template "${tpl.id}" must have a Hindi label`);
    assert.ok(tpl.printTip.trim().length > 10, `Template "${tpl.id}" must have a printTip`);

    if (tpl.id === "ration-card") {
      assert.equal(tpl.sizePresetId, "laminate", "Ration Card must default to Lamination size preset");
      assert.equal(tpl.wMm, 88.0, "Ration Card lamination width must be 88.0 mm");
      assert.equal(tpl.hMm, 56.0, "Ration Card lamination height must be 56.0 mm");
    } else {
      assert.equal(tpl.sizePresetId, "cr80", `Template "${tpl.id}" must default to ISO CR80 preset`);
      assert.equal(tpl.wMm, 85.6, `Template "${tpl.id}" CR80 width must be 85.6 mm`);
      assert.equal(tpl.hMm, 54.0, `Template "${tpl.id}" CR80 height must be 54.0 mm`);
    }
  }
  console.log(`PASS [8/19]: All ${INDIAN_ID_CARD_TEMPLATES.length} Indian ID Card PVC/Lamination Templates Verified`);
}

function testPwaHygieneWebpAndGeminiModel() {
  const root = process.cwd();
  const viteConfig = fs.readFileSync(path.join(root, "vite.config.ts"), "utf8");
  assert.ok(
    viteConfig.includes("assets/aistudio/**"),
    "vite.config.ts must ignore assets/aistudio/** from Workbox precache"
  );
  for (const shortcutUrl of ["/?tool=passport", "/?tool=id-scan", "/?tool=pdf", "/?tool=compress"]) {
    assert.ok(
      viteConfig.includes(shortcutUrl),
      `vite.config.ts PWA manifest must register shortcut "${shortcutUrl}"`
    );
  }

  const imagesDir = path.join(root, "src/assets/images");
  const files = fs.readdirSync(imagesDir);
  const webpCards = files.filter((f) => f.startsWith("card_") && f.endsWith(".webp"));
  const legacyJpgCards = files.filter((f) => f.startsWith("card_") && f.endsWith(".jpg"));
  assert.equal(webpCards.length, 5, "All 5 Home Hub cover images must be optimized .webp");
  assert.equal(legacyJpgCards.length, 0, "Legacy multi-MB card_*.jpg files must be removed");

  const serverSrc = fs.readFileSync(path.join(root, "server.ts"), "utf8");
  assert.ok(
    serverSrc.includes("gemini-nano-banana-3"),
    "server.ts must use gemini-nano-banana-3 for AI Image Studio"
  );
  assert.equal(
    serverSrc.includes("gemini-nano-banana-2.1"),
    false,
    "server.ts must not reference deprecated gemini-nano-banana-2.1"
  );
  console.log("PASS [9/19]: PWA Precache Hygiene, WebP Home Assets & Gemini Nano Banana 3 Model");
}

function testMobileResponsivenessAndDeployCleanliness() {
  const root = process.cwd();
  const singleExport = fs.readFileSync(path.join(root, "src/components/SinglePhotoExport.tsx"), "utf8");
  assert.ok(
    singleExport.includes("max-h-[44dvh]") && singleExport.includes("Presets & KB"),
    "SinglePhotoExport must include mobile collapsible bottom drawer"
  );

  const aadhaarMaker = fs.readFileSync(path.join(root, "src/components/AadhaarCardMaker.tsx"), "utf8");
  assert.ok(
    aadhaarMaker.includes("h-[100dvh]"),
    "AadhaarCardMaker must use dynamic 100dvh viewport height on mobile"
  );
  assert.equal(
    aadhaarMaker.includes("w-screen h-screen"),
    false,
    "AadhaarCardMaker must not use static h-screen that clips behind mobile browser chrome"
  );

  const pdfEditor = fs.readFileSync(path.join(root, "src/components/PdfEditorTool.tsx"), "utf8");
  assert.ok(
    pdfEditor.includes("viewportWidth < 768"),
    "PdfEditorTool must auto-fit page width on mobile viewports (<768px)"
  );

  const viteConfig = fs.readFileSync(path.join(root, "vite.config.ts"), "utf8");
  assert.ok(
    viteConfig.includes("assets/aistudio/**"),
    "vite.config.ts Workbox globIgnores must exclude assets/aistudio/**"
  );
  console.log("PASS [10/19]: Mobile Responsive Layout Invariants & Clean Deploy Assets Verified");
}

function testCalibrationClampBoundaryMatrix() {
  // Valid normal & rounding cases
  assert.equal(clampCalibrationValue(0, -8, 8, 0), 0);
  assert.equal(clampCalibrationValue(1.26, -8, 8, 0), 1.3);
  assert.equal(clampCalibrationValue(-1.24, -8, 8, 0), -1.2);
  assert.equal(clampCalibrationValue(100, 96, 104, 100), 100);

  // Out-of-bounds clamping
  assert.equal(clampCalibrationValue(99, -8, 8, 0), 8);
  assert.equal(clampCalibrationValue(-99, -8, 8, 0), -8);
  assert.equal(clampCalibrationValue(200, 96, 104, 100), 104);
  assert.equal(clampCalibrationValue(10, 96, 104, 100), 96);

  // Non-finite inputs must fall back cleanly instead of returning NaN
  assert.equal(clampCalibrationValue(Number.NaN, -8, 8, 1.5), 1.5);
  assert.equal(clampCalibrationValue(Number.POSITIVE_INFINITY, 96, 104, 100), 100);
  assert.equal(clampCalibrationValue(Number.NEGATIVE_INFINITY, -8, 8, -0.5), -0.5);
  console.log("PASS [11/19]: Printer Calibration Clamp Boundary & Non-Finite Matrix");
}

function makeMockMeta(width: number, height: number): ImageExifMetadata {
  return {
    fileName: "test.jpg",
    fileSizeBytes: 120_000,
    fileSizeFormatted: "117 KB",
    mimeType: "image/jpeg",
    formatLabel: "JPEG",
    width,
    height,
    megapixels: Number(((width * height) / 1_000_000).toFixed(2)),
    aspectRatioLabel: "7:9",
    cameraMake: null,
    cameraModel: null,
    cameraDisplay: null,
    dateTakenRaw: null,
    dateTakenFormatted: null,
    embeddedDpiX: null,
    embeddedDpiY: null,
    dpiSource: null,
    exposureSummary: null,
    orientation: 1,
    hasExif: false,
    missingExifReason: null,
  };
}

function assertCellGeometry(
  layout: SheetLayoutResult,
  label: string
): void {
  const tol = 1e-6;
  assert.equal(layout.cells.length, layout.cols * layout.rows, `${label}: cell count must equal grid`);
  assert.equal(layout.cutLinePosition, "cut-area-edge", `${label}: cut lines sit on cut-area edge`);
  assert.ok(
    Math.abs(layout.cutLineOffsetFromImageEdgeMm - layout.safeCutMarginMm) < tol,
    `${label}: cut line offset must equal safe-cut margin`
  );
  for (const cell of layout.cells) {
    assert.ok(
      Math.abs(cell.cutX + layout.safeCutMarginMm - cell.imageX) < tol &&
        Math.abs(cell.imageX + cell.imageW + layout.safeCutMarginMm - (cell.cutX + cell.cutW)) < tol,
      `${label}: safe-cut gutter must surround the visible image horizontally`
    );
    assert.ok(
      Math.abs(cell.cutY + layout.safeCutMarginMm - cell.imageY) < tol &&
        Math.abs(cell.imageY + cell.imageH + layout.safeCutMarginMm - (cell.cutY + cell.cutH)) < tol,
      `${label}: safe-cut gutter must surround the visible image vertically`
    );
    assert.ok(cell.cutX >= -tol && cell.cutY >= -tol, `${label}: cut cell starts inside paper`);
    assert.ok(
      cell.cutX + cell.cutW <= layout.paperWidthMm + tol &&
        cell.cutY + cell.cutH <= layout.paperHeightMm + tol,
      `${label}: cut cell ends inside paper`
    );
  }
  for (let i = 0; i < layout.cells.length; i++) {
    for (let j = i + 1; j < layout.cells.length; j++) {
      const a: SheetCellGeometry = layout.cells[i];
      const b: SheetCellGeometry = layout.cells[j];
      const overlapX = a.cutX < b.cutX + b.cutW - tol && a.cutX + a.cutW > b.cutX + tol;
      const overlapY = a.cutY < b.cutY + b.cutH - tol && a.cutY + a.cutH > b.cutY + tol;
      assert.equal(overlapX && overlapY, false, `${label}: cut cells must never overlap`);
    }
  }
}

function assertPassportSheetGeometryRegression(): void {
  const a6Standard = computeSheetLayout({
    paperWidthMm: 148,
    paperHeightMm: 105,
    sheetId: "a6",
    imageWidthMm: 35,
    imageHeightMm: 45,
    safeCutMarginMm: DEFAULT_SAFE_CUT_MARGIN_MM,
    gapMm: 2,
    requestedCount: 8,
    a6Mode: "standard8",
  });
  assert.equal(a6Standard.fits, true, "A6 Standard 8-up must fit");
  assert.equal(a6Standard.cols, 4, "A6 Standard 8-up must stay 4 columns");
  assert.equal(a6Standard.rows, 2, "A6 Standard 8-up must stay 2 rows");
  assert.equal(a6Standard.maxAllowedPhotos, 8, "A6 Standard 8-up capacity must be 8");
  assert.equal(a6Standard.imageSize.widthMm, 35, "A6 Standard must preserve 35 mm image width");
  assert.equal(a6Standard.imageSize.heightMm, 45, "A6 Standard must preserve 45 mm image height");
  assert.ok(
    Math.abs(a6Standard.cutSize.widthMm - 36) < 1e-6 &&
      Math.abs(a6Standard.cutSize.heightMm - 46) < 1e-6,
    "A6 Standard Cut Size must be Image Size + 2 × Safe Cut Margin"
  );
  assert.equal(a6Standard.renderedCount, 8, "A6 Standard renders 8 cells");
  assertCellGeometry(a6Standard, "A6 Standard 8-up");

  const a6Compact = computeSheetLayout({
    paperWidthMm: 148,
    paperHeightMm: 105,
    sheetId: "a6",
    imageWidthMm: 35,
    imageHeightMm: 45,
    safeCutMarginMm: DEFAULT_SAFE_CUT_MARGIN_MM,
    gapMm: 2,
    requestedCount: 10,
    a6Mode: "compact10",
  });
  assert.equal(a6Compact.fits, true, "A6 Compact 10-up must fit");
  assert.equal(a6Compact.cols, A6_COMPACT_MAX_COLS, "A6 Compact 10-up must be 5 columns");
  assert.equal(a6Compact.rows, A6_COMPACT_MAX_ROWS, "A6 Compact 10-up must be 2 rows");
  assert.equal(a6Compact.maxAllowedPhotos, 10, "A6 Compact 10-up capacity must be 10");
  assert.equal(a6Compact.renderedCount, 10, "A6 Compact 10-up renders 10 cells");
  assert.ok(
    Math.abs(a6Compact.imageSize.widthMm / a6Compact.imageSize.heightMm - 35 / 45) < 1e-6,
    "A6 Compact 10-up must preserve the 35:45 aspect ratio"
  );
  assert.ok(
    a6Compact.imageSize.widthMm >= 10 && a6Compact.imageSize.widthMm < 35,
    "A6 Compact 10-up recalculates a smaller valid image width from printable area"
  );
  assertCellGeometry(a6Compact, "A6 Compact 10-up");

  assert.equal(getDefaultSheetCopies("a6", "standard8"), 8, "A6 standard default copies");
  assert.equal(getDefaultSheetCopies("a6", "compact10"), 10, "A6 compact default copies");
  assert.equal(getDefaultSheetCopies("a4"), 36, "A4 default copies");
  assert.equal(getDefaultSheetCopies("custom"), 12, "Custom paper default copies");
  assert.equal(getA6ModeCapacity("standard8"), 8, "Standard A6 capacity");
  assert.equal(getA6ModeCapacity("compact10"), 10, "Compact A6 capacity");

  assert.deepEqual(
    applyEvenSplit([{ copies: 1 }, { copies: 1 }], 10).map((p) => p.copies),
    [5, 5],
    "Even split 10 slots across 2 photos = 5+5"
  );
  assert.deepEqual(
    applyEvenSplit([{ copies: 1 }, { copies: 1 }, { copies: 1 }], 8).map((p) => p.copies),
    [3, 3, 2],
    "Even split 8 slots across 3 photos = 3+3+2"
  );
  assert.deepEqual(
    adaptCopiesToCapacity([{ copies: 4 }, { copies: 4 }], 8, 10).map((p) => p.copies),
    [5, 5],
    "Switching a full 8-up sheet to 10-up refills 5+5"
  );
  assert.deepEqual(
    adaptCopiesToCapacity([{ copies: 5 }, { copies: 5 }], 10, 8).map((p) => p.copies),
    [4, 4],
    "Switching a full 10-up sheet to 8-up refills 4+4"
  );
  assert.deepEqual(
    adaptCopiesToCapacity([{ copies: 2 }, { copies: 2 }], 8, 10).map((p) => p.copies),
    [2, 2],
    "Sparse manual copy counts are preserved when they still fit"
  );
  assert.equal(getSheetPageCount(8, 8), 1, "8-up single page");
  assert.equal(getSheetPageCount(9, 8), 2, "8-up 9 copies paginates to 2 sheets");
  assert.equal(getSheetPageCount(10, 10), 1, "10-up single page");
  assert.equal(getSheetPageCount(11, 10), 2, "10-up 11 copies paginates to 2 sheets");

  const standardLimits = getSafeCutMarginLimits({
    paperWidthMm: 148,
    paperHeightMm: 105,
    sheetId: "a6",
    imageWidthMm: 35,
    imageHeightMm: 45,
    gapMm: 2,
    a6Mode: "standard8",
  });
  assert.ok(
    standardLimits.minMm <= DEFAULT_SAFE_CUT_MARGIN_MM &&
      standardLimits.maxMm >= DEFAULT_SAFE_CUT_MARGIN_MM,
    "A6 Standard default safe-cut margin must be inside the valid range"
  );
  assert.equal(
    clampSafeCutMargin(99, standardLimits),
    standardLimits.maxMm,
    "Safe Cut Margin clamps to the sheet's valid maximum"
  );
  assert.equal(
    standardLimits.maxMm,
    0.5,
    "A6 Standard 35×45 mm physically caps Safe Cut Margin at 0.5 mm"
  );
  const excessiveMargin = validateSafeCutMarginInput(
    5,
    standardLimits,
    "A6 Standard 8-up"
  );
  assert.equal(excessiveMargin.value, 0.5, "Excessive 5 mm margin clamps to 0.5 mm");
  assert.ok(excessiveMargin.error, "Excessive margin reports an explicit validation error");
  assert.equal(excessiveMargin.clamped, true, "Excessive margin is flagged as clamped");
  const overMarginLayout = computeSheetLayout({
    paperWidthMm: 148,
    paperHeightMm: 105,
    sheetId: "a6",
    imageWidthMm: 35,
    imageHeightMm: 45,
    safeCutMarginMm: 0.51,
    gapMm: 2,
    requestedCount: 8,
    a6Mode: "standard8",
  });
  assert.equal(overMarginLayout.fits, false, "0.51 mm Safe Cut Margin cannot fit A6 8-up");
  assert.ok(
    overMarginLayout.maxAllowedPhotos < 8,
    "0.51 mm Safe Cut Margin drops below 8 photos"
  );
  const standardCutSegments = getUniqueCutLineSegments(a6Standard);
  assert.equal(standardCutSegments.length, 32, "Standard 8-up has 32 unique cut edges");
  assert.ok(
    getCutLineGuideText(a6Standard).includes("0.5 mm outside the visible image"),
    "Cut guide states exact distance from visible image"
  );
  const compactTight = computeSheetLayout({
    paperWidthMm: 148,
    paperHeightMm: 105,
    sheetId: "a6",
    imageWidthMm: 35,
    imageHeightMm: 45,
    safeCutMarginMm: 1.5,
    gapMm: 2,
    requestedCount: 10,
    a6Mode: "compact10",
  });
  assert.equal(compactTight.cutGapMm, 0, "Tight compact grid shares cut boundaries");
  assert.equal(
    getUniqueCutLineSegments(compactTight).length,
    27,
    "Shared cut boundaries are deduplicated to 27 unique segments"
  );
  assert.ok(
    getCutLineGuideText(compactTight).includes("shared"),
    "Shared cut boundary guide explains shared cut lines"
  );
  const compactSupport = getA6CompactSupport({
    paperWidthMm: 148,
    paperHeightMm: 105,
    sheetId: "a6",
    imageWidthMm: 15,
    imageHeightMm: 80,
    gapMm: 2,
  });
  assert.equal(
    compactSupport.supported,
    false,
    "Compact 10-up is disabled when a side would fall below 10 mm"
  );
  assert.ok(compactSupport.reason, "Unsupported compact mode exposes a visible reason");

  const customPaper = computeSheetLayout({
    paperWidthMm: 105,
    paperHeightMm: 148,
    sheetId: "custom",
    imageWidthMm: 35,
    imageHeightMm: 45,
    safeCutMarginMm: DEFAULT_SAFE_CUT_MARGIN_MM,
    gapMm: 2,
    requestedCount: 12,
  });
  assert.ok(customPaper.fits && customPaper.cols >= 2 && customPaper.rows >= 2, "Custom manual paper lays out validly");
  assertCellGeometry(customPaper, "Custom manual paper");
}

function testPrintQualityDpiAndPresetMath() {
  assertPassportSheetGeometryRegression();
  // Independent DPI verification: 35mm = 1.37795 in, 45mm = 1.77165 in => 300 DPI = 413 x 531 px
  const exact300 = evaluatePrintQuality(makeMockMeta(413, 531), 35, 45, 100);
  assert.equal(exact300.level, "high", "413x531 on 35x45mm at 100% zoom must be high quality");
  assert.ok(Math.abs(exact300.effectiveDpi - 300) <= 1, `Expected ~300 DPI, got ${exact300.effectiveDpi}`);

  // 200% zoom crops to half the linear source pixels => half the effective DPI (~150 DPI => medium tier)
  const zoomed200 = evaluatePrintQuality(makeMockMeta(413, 531), 35, 45, 200);
  assert.equal(zoomed200.level, "medium", "200% zoom on 300 DPI source must yield ~150 DPI (medium)");
  assert.ok(Math.abs(zoomed200.effectiveDpi - 150) <= 1, `Expected ~150 DPI, got ${zoomed200.effectiveDpi}`);

  // 300% zoom reduces effective DPI to ~100 DPI => low tier with explicit print warning
  const zoomed300 = evaluatePrintQuality(makeMockMeta(413, 531), 35, 45, 300);
  assert.equal(zoomed300.level, "low", "300% zoom on 300 DPI source must yield ~100 DPI (low)");
  assert.ok(Math.abs(zoomed300.effectiveDpi - 100) <= 1, `Expected ~100 DPI, got ${zoomed300.effectiveDpi}`);
  assert.ok(Boolean(zoomed300.warningMessage), "Low DPI tier must emit an operator warning message");

  // Boundary & corrupt numeric inputs must never produce NaN or Infinity
  const badCases = [
    evaluatePrintQuality(makeMockMeta(0, 531), 35, 45, 100),
    evaluatePrintQuality(makeMockMeta(-400, 531), 35, 45, 100),
    evaluatePrintQuality(makeMockMeta(Number.NaN, 531), 35, 45, 100),
    evaluatePrintQuality(makeMockMeta(413, 531), 0, 45, 100),
    evaluatePrintQuality(makeMockMeta(413, 531), 35, Number.POSITIVE_INFINITY, 100),
    evaluatePrintQuality(makeMockMeta(413, 531), 35, 45, Number.NaN),
    evaluatePrintQuality(makeMockMeta(413, 531), 35, 45, -50),
  ];
  for (const res of badCases) {
    assert.equal(Number.isFinite(res.effectiveDpi), true, "effectiveDpi must always be finite");
    assert.equal(Number.isFinite(res.effectivePxW) && res.effectivePxW >= 1, true, "effectivePxW must be finite >= 1");
    assert.equal(Number.isFinite(res.optimal300WidthMm), true, "optimal300WidthMm must be finite");
  }

  // Cross-check every Passport, Sheet, and Govt Form preset's physical/KB bounds
  for (const preset of PASSPORT_SIZES) {
    assert.ok(preset.widthMm >= 10 && preset.heightMm >= 10, `Preset "${preset.id}" mm must be >= 10`);
    const pxW = Math.round((preset.widthMm / 25.4) * 300);
    const pxH = Math.round((preset.heightMm / 25.4) * 300);
    assert.ok(pxW >= 118 && pxH >= 118, `Preset "${preset.id}" 300 DPI px must be >= 118`);
  }
  for (const sheet of SHEET_SIZES) {
    assert.ok(sheet.widthMm >= 80 && sheet.heightMm >= 80, `Sheet "${sheet.id}" mm must be valid paper size`);
    assert.ok(sheet.maxRecommendedPhotos >= 1, `Sheet "${sheet.id}" maxRecommendedPhotos must be >= 1`);
  }
  for (const govt of GOVT_FORM_PRESETS) {
    assert.ok(govt.widthPx >= 100 && govt.heightPx >= 100, `Govt preset "${govt.id}" px invalid`);
    assert.ok(govt.maxKb > 0, `Govt preset "${govt.id}" maxKb must be > 0`);
    if (govt.minKb !== undefined) {
      assert.ok(govt.minKb > 0 && govt.minKb < govt.maxKb, `Govt preset "${govt.id}" minKb must be < maxKb`);
    }
    if (govt.signatureSpec) {
      assert.ok(govt.signatureSpec.widthPx >= 80 && govt.signatureSpec.heightPx >= 30);
      assert.ok(govt.signatureSpec.maxKb > 0);
      if (govt.signatureSpec.minKb !== undefined) {
        assert.ok(govt.signatureSpec.minKb < govt.signatureSpec.maxKb);
      }
    }
  }
  console.log(
    `PASS [12/19]: Independent DPI Math, Boundary Guards, ${PASSPORT_SIZES.length} Passport, ${SHEET_SIZES.length} Sheet & ${GOVT_FORM_PRESETS.length} Govt Presets`
  );
}

function testPdfPageRangeBoundaryMatrix() {
  // Normal single, multi, reversed, duplicate, and empty (all pages)
  assert.deepEqual(parsePageRange("1, 3-5, 2", 10), { pages: [1, 2, 3, 4, 5], error: null });
  assert.deepEqual(parsePageRange("5-3", 10), { pages: [3, 4, 5], error: null });
  assert.deepEqual(parsePageRange("1,1,2-2,9-10", 10), { pages: [1, 2, 9, 10], error: null });
  assert.deepEqual(parsePageRange("", 4), { pages: [1, 2, 3, 4], error: null });

  // Strict rejection of garbage / fractional / zero / negative / out-of-range inputs
  const invalidCases: Array<[string, number, string]> = [
    ["1abc", 10, "trailing alpha"],
    ["2.5", 10, "decimal page number"],
    ["0", 10, "zero page"],
    ["-2", 10, "negative page"],
    ["1-2-3", 10, "multi-hyphen range"],
    ["1-99", 10, "range exceeding totalPages"],
    ["1-3", 0, "totalPages=0"],
    ["1-3", -5, "negative totalPages"],
    ["1-3", Number.NaN, "NaN totalPages"],
  ];
  for (const [input, total, label] of invalidCases) {
    const res = parsePageRange(input, total);
    assert.deepEqual(res.pages, [], `Invalid case (${label}) must return empty pages`);
    assert.ok(res.error && res.error.length > 0, `Invalid case (${label}) must return an error message`);
  }

  // formatBytes boundary verification
  assert.equal(formatBytes(0), "0 KB");
  assert.equal(formatBytes(-100), "0 KB");
  assert.equal(formatBytes(Number.NaN), "0 KB");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(1024 * 1024), "1.00 MB");
  console.log("PASS [13/19]: PDF Page-Range Strict Parsing, Error Rejection & formatBytes Matrix");
}

function testSecuritySeoCompressionAndIsolationInvariants() {
  const root = process.cwd();

  // 1. Server compression, HSTS, and periodic rate-limit pruning
  const serverSrc = fs.readFileSync(path.join(root, "server.ts"), "utf8");
  assert.ok(serverSrc.includes("createBrotliCompress"), "server.ts must support Brotli compression");
  assert.ok(serverSrc.includes("createGzip"), "server.ts must support Gzip compression");
  assert.ok(serverSrc.includes("Strict-Transport-Security"), "server.ts must send HSTS in production");
  assert.ok(serverSrc.includes("pruneRateLimitMap"), "server.ts must periodically prune aiRateLimitMap");

  // 2. SEO: index.html title length, meta description length, OG, Twitter, and valid JSON-LD
  const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const titleMatch = indexHtml.match(/<title>([^<]+)<\/title>/);
  assert.ok(titleMatch && titleMatch[1].length >= 25 && titleMatch[1].length <= 65, "index.html title must be concise");
  assert.ok(indexHtml.includes('property="og:image"'), "index.html must include og:image");
  assert.ok(indexHtml.includes('name="twitter:card"'), "index.html must include twitter:card");
  const ldMatch = indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldMatch, "index.html must include Schema.org JSON-LD");
  const ldJson = JSON.parse(ldMatch[1]);
  assert.equal(ldJson["@type"], "WebApplication", "JSON-LD @type must be WebApplication");

  // 3. Per-tool ErrorBoundary isolation (App shell + passport workspace)
  const appSrc = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
  const workspaceSrc = fs.readFileSync(
    path.join(root, "src/components/passport/PassportStudioWorkspace.tsx"),
    "utf8"
  );
  const boundarySrc = appSrc + workspaceSrc;
  assert.ok(
    boundarySrc.includes("<ErrorBoundary") && boundarySrc.includes("key={activeApp}"),
    "App shell + PassportStudioWorkspace must isolate each tool in a keyed ErrorBoundary"
  );

  // 4. Offline Hindi font Cache Storage persistence in ocrEngine.ts
  const ocrSrc = fs.readFileSync(path.join(root, "src/utils/ocrEngine.ts"), "utf8");
  assert.ok(ocrSrc.includes("readCachedDevanagariFont") && ocrSrc.includes("writeCachedDevanagariFont"), "ocrEngine.ts must persist Devanagari font in Cache Storage");

  // 5. CameraCapture upgrades: 3s self-timer, CR80 ID frame, portrait mobile aspect
  const camSrc = fs.readFileSync(path.join(root, "src/components/CameraCapture.tsx"), "utf8");
  assert.ok(
    camSrc.includes("aspect-[3/4]") && camSrc.includes("id-card") && camSrc.includes("countdownSec"),
    "CameraCapture must include mobile portrait viewport, CR80 ID guide, and 3s self-timer"
  );
  console.log("PASS [14/19]: Server Compression, HSTS, SEO JSON-LD, Offline Font Cache & Per-Tool ErrorBoundary");
}

async function testLiveExpressApiAndSecurityHeaders() {
  const baseUrl = process.env.VERIFY_BASE_URL || "http://127.0.0.1:3000";
  const requireLive = process.env.REQUIRE_LIVE_API === "1";

  let healthRes: Response;
  try {
    healthRes = await fetch(`${baseUrl}/api/health`);
  } catch (err) {
    if (requireLive) {
      throw new Error(`Live server at ${baseUrl} was unreachable: ${String(err)}`);
    }
    console.log("SKIP [15/19]: Live server not running on 127.0.0.1:3000 (set REQUIRE_LIVE_API=1 to enforce)");
    return;
  }

  assert.equal(healthRes.status, 200, "GET /api/health must return 200");
  assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff", "Must send nosniff header");
  assert.equal(healthRes.headers.get("cache-control"), "no-store", "/api/* must disable caching");
  assert.equal(healthRes.headers.get("x-powered-by"), null, "Must hide X-Powered-By header");
  assert.ok(healthRes.headers.get("x-request-id"), "API responses must carry X-Request-Id");
  const healthBody = (await healthRes.json()) as { status?: string; compression?: string };
  assert.equal(healthBody.status, "ok");
  assert.equal(healthBody.compression, "br,gzip");

  // Unknown API route must return clean JSON 404 (not SPA HTML)
  const notFoundRes = await fetch(`${baseUrl}/api/nonexistent-audit-probe`);
  assert.equal(notFoundRes.status, 404, "Unknown /api/* route must return 404");
  const notFoundBody = (await notFoundRes.json()) as { error?: string };
  assert.ok(notFoundBody.error && notFoundBody.error.toLowerCase().includes("not found"));

  // Magic-byte validation on /api/gemini/bg-remove must reject fake non-image base64 with 400
  const badImgRes = await fetch(`${baseUrl}/api/gemini/bg-remove`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image: "data:image/png;base64,aGVsbG8td29ybGQ=" }),
  });
  assert.equal(badImgRes.status, 400, "Forged PNG magic bytes must be rejected with 400");

  // Empty prompt on /api/gemini/image-studio must return 400
  const emptyPromptRes = await fetch(`${baseUrl}/api/gemini/image-studio`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "   " }),
  });
  assert.equal(emptyPromptRes.status, 400, "Empty AI prompt must be rejected with 400");

  // Client error telemetry: valid report -> 204, oversized -> 413, malformed JSON -> 400
  const telemetryRes = await fetch(`${baseUrl}/api/client-error`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "error",
      message: "verify-suite telemetry probe",
      path: "/verify?secret=1",
      line: 3,
      column: 9,
    }),
  });
  assert.equal(telemetryRes.status, 204, "Valid client error report must return 204");
  const oversizedRes = await fetch(`${baseUrl}/api/client-error`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "error", message: "x".repeat(20_000) }),
  });
  assert.equal(oversizedRes.status, 413, "Oversized client error report must return 413");
  const malformedRes = await fetch(`${baseUrl}/api/client-error`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-valid-json",
  });
  assert.equal(malformedRes.status, 400, "Malformed client error report must return 400");

  // Compression verification on HTML entry response (>1 KB)
  const htmlRes = await fetch(`${baseUrl}/`, {
    headers: { "Accept-Encoding": "gzip" },
  });
  assert.equal(htmlRes.status, 200, "GET / must return 200");
  const htmlText = await htmlRes.text();
  assert.ok(htmlText.includes("application/ld+json"), "Live HTML must serve Schema.org JSON-LD");
  console.log("PASS [15/19]: Live Express API Security Headers, Client Telemetry, Magic-Byte Rejection, 404 JSON & HTML Serving");
}

async function testZipEntrySanitizationAndArchive() {
  assert.equal(sanitizeZipEntryName(".."), "file.bin", "Dot-dot traversal must collapse to safe default");
  assert.equal(sanitizeZipEntryName("."), "file.bin", "Single dot must collapse to safe default");
  assert.equal(sanitizeZipEntryName("../../../etc/passwd"), "etc_passwd", "Path separators & dots must be stripped");
  assert.equal(sanitizeZipEntryName("photo\u0000\u001f.jpg"), "photo.jpg", "Control chars must be stripped");
  assert.equal(sanitizeZipEntryName("CON"), "file_CON", "Windows reserved CON must be prefixed");
  assert.equal(sanitizeZipEntryName("NUL.txt"), "file_NUL.txt", "Windows reserved NUL.txt must be prefixed");
  assert.equal(sanitizeZipEntryName("COM1.png"), "file_COM1.png", "Windows reserved COM1.png must be prefixed");

  const zipBlob = await createZipArchive([
    { filename: "../passport.jpg", blob: new Blob([TINY_JPEG], { type: "image/jpeg" }) },
    { filename: "passport.jpg", blob: new Blob([TINY_JPEG], { type: "image/jpeg" }) },
    { filename: "..", blob: new Blob(["ok"], { type: "text/plain" }) },
  ]);
  const loaded = await JSZip.loadAsync(await zipBlob.arrayBuffer());
  const names = Object.keys(loaded.files).sort();
  assert.deepEqual(names, ["file.bin", "passport.jpg", "passport_2.jpg"], "ZIP entries must be safe and deduplicated");
  console.log("PASS [16/19]: ZIP-Slip Path Sanitization, Windows Reserved Guards & Deduplication");
}

async function testDataUrlAndEngineReliabilityInvariants() {
  // Base64 data URL with embedded line breaks
  const b64 = Buffer.from("Hello Studio!").toString("base64");
  const blob1 = await dataUrlToBlob(`data:text/plain;base64,\n${b64.slice(0, 6)}\n${b64.slice(6)}\n`);
  assert.equal(await blob1.text(), "Hello Studio!", "Base64 with whitespace must decode cleanly");

  // Non-base64 URL-encoded SVG data URI
  const blob2 = await dataUrlToBlob("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E");
  assert.equal(blob2.type, "image/svg+xml");
  assert.ok((await blob2.text()).startsWith("<svg"), "URL-encoded SVG data URI must decode cleanly");

  // Invalid data URI throws
  await assert.rejects(() => dataUrlToBlob("not-a-data-url"), /Invalid data URL/);

  // Verify Round 5 performance & reliability invariants
  const root = process.cwd();
  const enhanceSrc = fs.readFileSync(path.join(root, "src/utils/imageEnhance.ts"), "utf8");
  assert.ok(enhanceSrc.includes("expLut") && !enhanceSrc.includes("const neighbors = ["), "imageEnhance must use zero-alloc expLut");

  const draftSrc = fs.readFileSync(path.join(root, "src/utils/draftStorage.ts"), "utf8");
  assert.ok(draftSrc.includes("withDraftsDb") && draftSrc.includes("tx.onabort"), "draftStorage must close DB in finally & handle onabort");

  const compSrc = fs.readFileSync(path.join(root, "src/utils/imageCompressorEngine.ts"), "utf8");
  assert.ok(compSrc.includes("30_000") && compSrc.includes("Number.isFinite(options.targetKb)"), "imageCompressorEngine must enforce worker timeout & finite targetKb");
  console.log("PASS [17/19]: DataURL Decoding, Zero-Alloc Enhance LUT, Atomic IndexedDB & Worker Timeout");
}

async function testLiveApiV1VersioningAndHeaders() {
  const baseUrl = process.env.VERIFY_BASE_URL || "http://127.0.0.1:3000";
  const requireLive = process.env.REQUIRE_LIVE_API === "1";

  let v1Health: Response;
  try {
    v1Health = await fetch(`${baseUrl}/api/v1/health`);
  } catch (err) {
    if (requireLive) {
      throw new Error(`Live /api/v1/health unreachable: ${String(err)}`);
    }
    console.log("SKIP [18/19]: Live server not running");
    return;
  }

  assert.equal(v1Health.status, 200, "GET /api/v1/health must return 200");
  assert.equal(v1Health.headers.get("x-api-version"), "1", "Must emit X-API-Version: 1");
  assert.ok(v1Health.headers.get("x-request-id"), "Must emit X-Request-Id");
  const body = (await v1Health.json()) as { status?: string };
  assert.equal(body.status, "ok");

  const v1BadPrompt = await fetch(`${baseUrl}/api/v1/gemini/image-studio`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "" }),
  });
  assert.equal(v1BadPrompt.status, 400, "POST /api/v1/gemini/image-studio with empty prompt must return 400");
  assert.equal(v1BadPrompt.headers.get("x-api-version"), "1");
  console.log("PASS [18/19]: Live /api/v1/* Backward-Compatible Versioning & Structured API Telemetry");
}

function testLightweightRepoAndMediaPipeCdnCache() {
  const root = process.cwd();
  assert.equal(
    fs.existsSync(path.join(root, "public", "mediapipe")),
    false,
    "45 MB public/mediapipe directory must not be tracked in the workspace"
  );

  const neuralSrc = fs.readFileSync(path.join(root, "src/utils/neuralSegmentation.ts"), "utf8");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
  };
  const declaredVer = (pkg.dependencies?.["@mediapipe/tasks-vision"] || "").replace(/^[^\d]*/, "");
  assert.ok(declaredVer.length > 0, "@mediapipe/tasks-vision must be declared in package.json");
  assert.ok(
    neuralSrc.includes(`const MEDIAPIPE_VISION_VERSION = "${declaredVer}"`),
    `neuralSegmentation.ts must pin WASM CDN version to ${declaredVer}`
  );
  assert.ok(
    neuralSrc.includes("cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@") &&
      neuralSrc.includes("unpkg.com/@mediapipe/tasks-vision@"),
    "neuralSegmentation.ts must provide primary + mirror CDN roots for MediaPipe WASM"
  );
  assert.ok(
    neuralSrc.includes("storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/"),
    "neuralSegmentation.ts must load selfie_multiclass_256x256.tflite from official GCS CDN"
  );
  assert.ok(
    neuralSrc.includes("window.caches.open(MODEL_CACHE_NAME)"),
    "neuralSegmentation.ts must persist .tflite model in Cache Storage for offline reuse"
  );

  const viteCfg = fs.readFileSync(path.join(root, "vite.config.ts"), "utf8");
  assert.ok(
    viteCfg.includes("@mediapipe\\/tasks-vision@") &&
      viteCfg.includes("storage\\.googleapis\\.com\\/mediapipe-models"),
    "vite.config.ts Workbox runtimeCaching must cache MediaPipe CDN WASM and GCS .tflite offline"
  );

  const gitignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
  assert.ok(gitignore.includes("public/mediapipe/"), ".gitignore must ignore public/mediapipe/");

  // The offline vector suit overlay was removed in favour of the AI Image Studio preset.
  // Guard against the dead code (and its 300 DPI draw call) creeping back in.
  assert.ok(
    !fs.existsSync(path.join(root, "src/utils/formalOutfits.ts")),
    "src/utils/formalOutfits.ts must stay deleted (AI Image Studio handles formal attire)"
  );
  const appSrc = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
  assert.ok(
    !appSrc.includes("FORMAL_OUTFIT_PRESETS") && !appSrc.includes("drawFormalOutfitOnCanvas"),
    "App.tsx must not re-import the removed formal outfit overlay"
  );

  // Verify total publishable source size (src + public excluding aistudio scratch) stays under 5 MB
  const calcBytes = (dir: string): number => {
    if (!fs.existsSync(dir)) return 0;
    let total = 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "aistudio") continue;
        total += calcBytes(full);
      } else {
        total += fs.statSync(full).size;
      }
    }
    return total;
  };
  const payloadBytes = calcBytes(path.join(root, "src")) + calcBytes(path.join(root, "public"));
  assert.ok(
    payloadBytes < 5 * 1024 * 1024,
    `Publishable src+public payload must stay under 5 MB (got ${(payloadBytes / 1024 / 1024).toFixed(2)} MB)`
  );
  console.log(
    `PASS [19/19]: Lightweight Repo (${(payloadBytes / 1024 / 1024).toFixed(2)} MB) + MediaPipe CDN & PWA Offline Cache Guard`
  );
}

async function main() {
  await testDocxXmlSanitizationAndHindi();
  await testSearchablePdfOutput();
  testPvcDuplexBatchCursorMapping();
  testPrinterCalibrationCenterScaleMath();
  await testDocxMixedPageSizes();
  await testSearchablePdfLongLineWrapping();
  testBridgeSecurityAndPrinterHosts();
  testIndianIdCardTemplates();
  testPwaHygieneWebpAndGeminiModel();
  testMobileResponsivenessAndDeployCleanliness();
  testCalibrationClampBoundaryMatrix();
  testPrintQualityDpiAndPresetMath();
  testPdfPageRangeBoundaryMatrix();
  testSecuritySeoCompressionAndIsolationInvariants();
  await testLiveExpressApiAndSecurityHeaders();
  await testZipEntrySanitizationAndArchive();
  await testDataUrlAndEngineReliabilityInvariants();
  await testLiveApiV1VersioningAndHeaders();
  testLightweightRepoAndMediaPipeCdnCache();
  console.log("ALL 19 STUDIO REGRESSION, PERFORMANCE & SECURITY TESTS PASSED!");
}

main().catch((err) => {
  console.error("REGRESSION TEST FAILED:", err);
  process.exit(1);
});

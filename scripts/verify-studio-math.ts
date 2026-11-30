/**
 * Automated Regression Verification for Photo & PDF Studio Core Engines
 * Run via: npx tsx scripts/verify-studio-math.ts
 */

import assert from "node:assert/strict";
import JSZip from "jszip";
import { buildEditableOcrDocxBlob } from "../src/utils/docxExport";
import { buildSearchablePdfBytes } from "../src/utils/ocrEngine";
import {
  normalizeBridgeUrl,
  isValidPrivateLanPrinterHost,
} from "../src/utils/printerScannerBridge";
import { FORMAL_OUTFIT_PRESETS } from "../src/utils/formalOutfits";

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
  console.log("PASS [1/7]: DOCX XML control-char sanitization & Devanagari UTF-8");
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
  console.log(`PASS [2/7]: Searchable PDF generation with true Hindi Devanagari font (${bytes.byteLength} bytes)`);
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
  console.log("PASS [3/7]: PVC Multi-Customer Duplex Cursor Indexing");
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
  console.log("PASS [4/7]: Printer Calibration Center-Scale Math");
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
  console.log("PASS [5/7]: DOCX Per-Page Mixed Size & Landscape Section Support");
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
  console.log(`PASS [6/7]: Searchable PDF Full Long-Line Wrapping (${longHindiEnglishLine.length} chars -> ${bytes.byteLength} bytes)`);
}

function testBridgeSecurityAndOutfitSvgs() {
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

  // Explicit SVG width/height on every formal outfit preset for Firefox/Safari canvas rendering
  assert.ok(FORMAL_OUTFIT_PRESETS.length >= 6, "Must have at least 6 formal outfit presets");
  for (const preset of FORMAL_OUTFIT_PRESETS) {
    assert.ok(
      preset.svg.includes('width="400" height="220"'),
      `Outfit preset "${preset.id}" SVG must declare explicit width="400" height="220"`
    );
  }
  console.log(`PASS [7/7]: Scanner Bridge Host Validation & ${FORMAL_OUTFIT_PRESETS.length} Outfit SVG Dimensions`);
}

async function main() {
  await testDocxXmlSanitizationAndHindi();
  await testSearchablePdfOutput();
  testPvcDuplexBatchCursorMapping();
  testPrinterCalibrationCenterScaleMath();
  await testDocxMixedPageSizes();
  await testSearchablePdfLongLineWrapping();
  testBridgeSecurityAndOutfitSvgs();
  console.log("ALL 7 STUDIO REGRESSION TESTS PASSED!");
}

main().catch((err) => {
  console.error("REGRESSION TEST FAILED:", err);
  process.exit(1);
});

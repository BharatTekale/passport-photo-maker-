/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import JSZip from "jszip";

export interface DocxPageInput {
  /** High-res JPEG bytes of the scanned/flattened page */
  jpegBytes: Uint8Array;
  /** Natural image pixel width */
  imgWidthPx: number;
  /** Natural image pixel height */
  imgHeightPx: number;
  /** Target physical page width in mm */
  pageWidthMm: number;
  /** Target physical page height in mm */
  pageHeightMm: number;
  /** Margin on all 4 sides in mm */
  marginMm: number;
  /** Optional title/label for accessibility */
  label?: string;
}

const TWIPS_PER_MM = 1440 / 25.4;
const EMU_PER_MM = 36000;

function escapeXml(str: string): string {
  return str
    // Strip C0 controls, XML-invalid non-characters, and lone UTF-16 surrogates
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildSectionPrXml(pageWidthMm: number, pageHeightMm: number, marginMm: number): string {
  const safeW = Math.max(50, Math.min(558, pageWidthMm));
  const safeH = Math.max(50, Math.min(558, pageHeightMm));
  const safeMargin = Math.max(0, Math.min(Math.min(safeW, safeH) * 0.25, marginMm));

  const wTwips = Math.round(safeW * TWIPS_PER_MM);
  const hTwips = Math.round(safeH * TWIPS_PER_MM);
  const mTwips = Math.round(safeMargin * TWIPS_PER_MM);
  const orientAttr = safeW > safeH ? ` w:orient="landscape"` : "";

  return (
    `<w:sectPr>` +
    `<w:pgSz w:w="${wTwips}" w:h="${hTwips}"${orientAttr}/>` +
    `<w:pgMar w:top="${mTwips}" w:right="${mTwips}" w:bottom="${mTwips}" w:left="${mTwips}" w:header="0" w:footer="0" w:gutter="0"/>` +
    `</w:sectPr>`
  );
}

/**
 * Generates a valid native Microsoft Word (.docx) OOXML package from 1 or more scanned pages,
 * supporting mixed physical page sizes (A4, Legal, Letter, A5, Receipt, Custom) and exact margins.
 */
export async function buildScannedDocxBlob(pages: DocxPageInput[]): Promise<Blob> {
  if (pages.length === 0) {
    throw new Error("No pages provided for Word document export.");
  }

  const zip = new JSZip();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRels: string[] = [];
  const bodyParagraphs: string[] = [];

  pages.forEach((pg, idx) => {
    const num = idx + 1;
    const relId = `rIdImg${num}`;
    const mediaPath = `media/scan_page_${num}.jpg`;

    zip.file(`word/${mediaPath}`, pg.jpegBytes);
    docRels.push(
      `  <Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${mediaPath}"/>`
    );

    const safeW = Math.max(50, Math.min(558, pg.pageWidthMm));
    const safeH = Math.max(50, Math.min(558, pg.pageHeightMm));
    const safeMargin = Math.max(0, Math.min(Math.min(safeW, safeH) * 0.25, pg.marginMm));

    // Tiny 1.5mm safety buffer prevents Word from pushing the last line onto an unintended blank page
    const availWmm = Math.max(10, safeW - safeMargin * 2 - 0.8);
    const availHmm = Math.max(10, safeH - safeMargin * 2 - 1.5);

    const imgRatio = Math.max(0.1, pg.imgWidthPx / Math.max(1, pg.imgHeightPx));
    const boxRatio = availWmm / availHmm;

    let drawWmm = availWmm;
    let drawHmm = availHmm;
    if (imgRatio > boxRatio) {
      drawWmm = availWmm;
      drawHmm = availWmm / imgRatio;
    } else {
      drawHmm = availHmm;
      drawWmm = availHmm * imgRatio;
    }

    const cx = Math.max(100000, Math.round(drawWmm * EMU_PER_MM));
    const cy = Math.max(100000, Math.round(drawHmm * EMU_PER_MM));
    const safeName = escapeXml(pg.label || `Scanned Page ${num}`);

    const drawingXml = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${num}" name="${safeName}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${num}" name="scan_page_${num}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

    const isLast = idx === pages.length - 1;
    if (isLast) {
      bodyParagraphs.push(
        `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0"/></w:pPr>${drawingXml}</w:p>`
      );
    } else {
      // Embedding per-page sectPr starts a new page AND preserves individual page sizes in Word
      const sectXml = buildSectionPrXml(safeW, safeH, safeMargin);
      bodyParagraphs.push(
        `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0"/>${sectXml}</w:pPr>${drawingXml}</w:p>`
      );
    }
  });

  const lastPage = pages[pages.length - 1];
  const finalSectXml = buildSectionPrXml(
    lastPage.pageWidthMm,
    lastPage.pageHeightMm,
    lastPage.marginMm
  );

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    ${bodyParagraphs.join("\n    ")}
    ${finalSectXml}
  </w:body>
</w:document>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${docRels.join("\n")}
</Relationships>`;

  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", rootRelsXml);
  zip.file("word/document.xml", documentXml);
  zip.file("word/_rels/document.xml.rels", docRelsXml);

  return await zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

export interface EditableOcrDocxPage {
  title?: string;
  text: string;
  pageWidthMm?: number;
  pageHeightMm?: number;
}

/**
 * Generates an EDITABLE Microsoft Word (.docx) document containing real selectable
 * UTF-8 Hindi (Devanagari) & English text paragraphs extracted via Hybrid OCR.
 */
export async function buildEditableOcrDocxBlob(pages: EditableOcrDocxPage[]): Promise<Blob> {
  if (pages.length === 0) {
    throw new Error("No OCR text pages available to export.");
  }

  const zip = new JSZip();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;

  const paragraphsXml: string[] = [];

  pages.forEach((pg, idx) => {
    const cleanText = (pg.text || "").replace(/\r\n/g, "\n").trim();
    const lines = cleanText ? cleanText.split("\n") : ["(No text detected on this page)"];
    const isLastPage = idx === pages.length - 1;
    const pgW = pg.pageWidthMm || 210;
    const pgH = pg.pageHeightMm || 297;

    if (pages.length > 1) {
      const heading = escapeXml(pg.title || `Page ${idx + 1}`);
      paragraphsXml.push(
        `<w:p><w:pPr><w:spacing w:before="80" w:after="140"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Nirmala UI" w:hAnsi="Nirmala UI" w:cs="Nirmala UI" w:eastAsia="Nirmala UI"/><w:b/><w:color w:val="475569"/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${heading}</w:t></w:r></w:p>`
      );
    }

    lines.forEach((line, lineIdx) => {
      const safeLine = escapeXml(line);
      const isLastLineOfNonFinalPage = !isLastPage && lineIdx === lines.length - 1;
      const pageSectXml = isLastLineOfNonFinalPage ? buildSectionPrXml(pgW, pgH, 18) : "";
      paragraphsXml.push(
        `<w:p><w:pPr><w:spacing w:before="0" w:after="100" w:line="276" w:lineRule="auto"/>${pageSectXml}</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Nirmala UI" w:hAnsi="Nirmala UI" w:cs="Nirmala UI" w:eastAsia="Nirmala UI"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t xml:space="preserve">${safeLine}</w:t></w:r></w:p>`
      );
    });
  });

  const lastPg = pages[pages.length - 1];
  const finalSectXml = buildSectionPrXml(
    lastPg.pageWidthMm || 210,
    lastPg.pageHeightMm || 297,
    18
  );

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphsXml.join("\n    ")}
    ${finalSectXml}
  </w:body>
</w:document>`;

  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", rootRelsXml);
  zip.file("word/document.xml", documentXml);
  zip.file("word/_rels/document.xml.rels", docRelsXml);

  return await zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}


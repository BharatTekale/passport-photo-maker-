/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PDFDocument } from "@cantoo/pdf-lib";

export interface PrintableSheetPage {
  dataUrl: string;
  widthMm: number;
  heightMm: number;
}

/**
 * Builds a local, print-ready PDF from already rendered 300 DPI sheet images.
 * Used to file one-click Print actions into the recent-reprint queue.
 */
export async function buildSheetPdfBlob(
  pages: PrintableSheetPage[]
): Promise<Blob> {
  if (pages.length === 0) {
    throw new Error("No printable pages supplied.");
  }

  const pdf = await PDFDocument.create();
  const ptPerMm = 72 / 25.4;

  for (const page of pages) {
    const base64 = page.dataUrl.split(",")[1];
    if (!base64) continue;

    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const isJpeg = /^data:image\/jpe?g/i.test(page.dataUrl);
    const isPng = /^data:image\/png/i.test(page.dataUrl);
    if (!isJpeg && !isPng) continue;
    const image = isJpeg ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
    const width = Math.max(1, Number(page.widthMm) || 210) * ptPerMm;
    const height = Math.max(1, Number(page.heightMm) || 297) * ptPerMm;
    const pdfPage = pdf.addPage([width, height]);

    pdfPage.drawImage(image, { x: 0, y: 0, width, height });
  }

  if (pdf.getPageCount() === 0) {
    throw new Error("Could not embed any valid printable pages into the PDF.");
  }

  const savedBytes = await pdf.save({ useObjectStreams: true });
  return new Blob([savedBytes as BlobPart], { type: "application/pdf" });
}

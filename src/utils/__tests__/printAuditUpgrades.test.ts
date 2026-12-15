import { describe, it, expect } from "vitest";
import {
  PAPER_MEDIA_SPECS,
  SHOP_PRINTER_PROFILES,
  buildPrintMediaCssFilter,
  buildPrintRequirementsSummary,
  detectPrinterFamilyProfile,
  getShopPrinterProfile,
} from "../printMediaProfiles";
import { expandPrintPagesForCopies } from "../localPrintBridge";
import {
  computePrecisionCutMarksMetrics,
  detectAadhaarCardBoundsFromPixels,
} from "../aadhaarAutoCapture";

describe("printMediaProfiles", () => {
  it("provides real distinct printer profiles with accurate margins and defaults", () => {
    expect(SHOP_PRINTER_PROFILES.length).toBeGreaterThanOrEqual(5);
    const epson = getShopPrinterProfile("epson-ecotank");
    const laser = getShopPrinterProfile("laser-xerox");
    const pvc = getShopPrinterProfile("pvc-dragon");

    expect(epson.supportsBorderless).toBe(true);
    expect(laser.supportsBorderless).toBe(false);
    expect(laser.safeMarginMm).toBeGreaterThanOrEqual(4);
    expect(laser.defaultColorMode).toBe("grayscale");
    expect(pvc.defaultMedia).toBe("pvc");
    expect(pvc.defaultMirror).toBe(true);
  });

  it("matches real OS printer names to their correct printer family", () => {
    expect(detectPrinterFamilyProfile("EPSON L3250 Series").id).toBe("epson-ecotank");
    expect(detectPrinterFamilyProfile("Canon G3010 series").id).toBe("canon-pixma");
    expect(detectPrinterFamilyProfile("HP Smart Tank 580").id).toBe("hp-smarttank");
    expect(detectPrinterFamilyProfile("HP LaserJet M1005 MFP").id).toBe("laser-xerox");
    expect(detectPrinterFamilyProfile("Evolis Primacy PVC Card Printer").id).toBe("pvc-dragon");
  });

  it("builds real CSS ink compensation filters that differ by paper type and color mode", () => {
    const glossyColor = buildPrintMediaCssFilter({
      paperTypePreset: "glossy",
      colorMode: "color",
      printerProfileId: "epson-ecotank",
    });
    const plainColor = buildPrintMediaCssFilter({
      paperTypePreset: "plain",
      colorMode: "color",
      printerProfileId: "epson-ecotank",
    });
    const pvcColor = buildPrintMediaCssFilter({
      paperTypePreset: "pvc",
      colorMode: "color",
      printerProfileId: "pvc-dragon",
    });
    const bwFilter = buildPrintMediaCssFilter({
      paperTypePreset: "plain",
      colorMode: "grayscale",
      printerProfileId: "laser-xerox",
    });

    expect(glossyColor).not.toBe("none");
    expect(glossyColor).not.toBe(plainColor);
    expect(pvcColor).toContain("saturate");
    expect(bwFilter).toContain("grayscale(100%)");
    expect(PAPER_MEDIA_SPECS.pvc.recommendedMirror).toBe(true);
  });

  it("produces clear print requirement summaries including mirror warning when PVC mirror is ON", () => {
    const pvcProfile = getShopPrinterProfile("pvc-dragon");
    const summary = buildPrintRequirementsSummary({
      printerProfile: pvcProfile,
      paperTypePreset: "pvc",
      borderless: true,
      mirrorHorizontal: true,
      colorMode: "color",
    });
    expect(summary.paperGsm).toContain("PVC");
    expect(summary.inkTuningLabel).toContain("Mirrored (PVC)");
    expect(summary.tip).toMatch(/Mirror Print ACTIVE/i);
  });
});

describe("expandPrintPagesForCopies", () => {
  it("repeats pages accurately for collated and uncollated multi-copy print jobs", () => {
    const pages = ["P1", "P2"];
    expect(expandPrintPagesForCopies(pages, 1, true)).toEqual(["P1", "P2"]);
    expect(expandPrintPagesForCopies(pages, 3, true)).toEqual([
      "P1",
      "P2",
      "P1",
      "P2",
      "P1",
      "P2",
    ]);
    expect(expandPrintPagesForCopies(pages, 3, false)).toEqual([
      "P1",
      "P1",
      "P1",
      "P2",
      "P2",
      "P2",
    ]);
  });
});

describe("aadhaarAutoCapture", () => {
  it("guarantees minimum 2px stroke width and minimum 2px exterior clearance for cut marks", () => {
    const lowDpi = computePrecisionCutMarksMetrics(3.5);
    const highDpi = computePrecisionCutMarksMetrics(300 / 25.4);

    expect(lowDpi.lineWidthPx).toBeGreaterThanOrEqual(2);
    expect(lowDpi.sideOffsetPx).toBeGreaterThanOrEqual(2);
    expect(highDpi.lineWidthPx).toBeGreaterThanOrEqual(3);
    expect(highDpi.sideOffsetPx).toBeGreaterThanOrEqual(10);
    expect(highDpi.cornerArmPx).toBeGreaterThan(highDpi.midTickPx);
  });

  it("auto-detects Front & Back Aadhaar card rectangles from synthetic UIDAI e-Aadhaar cut lines", () => {
    // Synthetic portrait A4 page (300 x 424 px) with dashed/dark card box in bottom third
    const aw = 300;
    const ah = 424;
    const data = new Uint8ClampedArray(aw * ah * 4);
    data.fill(255); // White sheet

    const setPx = (x: number, y: number, gray: number) => {
      if (x < 0 || y < 0 || x >= aw || y >= ah) return;
      const idx = (y * aw + x) * 4;
      data[idx] = gray;
      data[idx + 1] = gray;
      data[idx + 2] = gray;
      data[idx + 3] = 255;
    };

    const topY = 290;
    const botY = 374; // height 84px; half-width ~134px -> aspect ~1.595 (exact CR80!)
    const leftX = 16;
    const rightX = 284;
    const midX = 150;

    // Draw top & bottom dark borders + left, center, right vertical borders
    for (let x = leftX; x <= rightX; x++) {
      setPx(x, topY, 30);
      setPx(x, botY, 30);
    }
    for (let y = topY; y <= botY; y++) {
      setPx(leftX, y, 30);
      setPx(midX, y, 40);
      setPx(rightX, y, 30);
    }
    // Draw interior text/QR ink inside Front and Back panels
    for (let y = topY + 12; y < botY - 12; y += 4) {
      for (let x = leftX + 10; x < rightX - 10; x += 3) {
        if (Math.abs(x - midX) > 6) setPx(x, y, 70);
      }
    }

    const detected = detectAadhaarCardBoundsFromPixels(data, aw, ah);
    expect(detected.confidence).toBe("border");
    expect(detected.front.x).toBeGreaterThanOrEqual(4);
    expect(detected.front.x).toBeLessThanOrEqual(8);
    expect(detected.back.x).toBeGreaterThanOrEqual(48);
    expect(detected.back.x).toBeLessThanOrEqual(53);
    expect(detected.front.y).toBeGreaterThanOrEqual(66);
    expect(detected.front.y).toBeLessThanOrEqual(71);
    expect(detected.front.h).toBeGreaterThanOrEqual(18);
    expect(detected.front.h).toBeLessThanOrEqual(22);
  });
});

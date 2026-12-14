import { describe, expect, it } from "vitest";
import {
  resolveDriverColorMode,
  resolveDriverMediaType,
  resolveDriverPaperSize,
  resolveDriverPaperSource,
  resolveDriverQuality,
  sanitizeCopies,
  type WindowsPaperSizeOption,
  type WindowsPrinterCapabilityOption,
  type WindowsPrinterPaperSourceOption,
} from "../../../server/windowsPrint";
import {
  UNIVERSAL_FALLBACK_MEDIA_TYPES,
  UNIVERSAL_FALLBACK_PAPER_SOURCES,
  hasDriverMediaSupport,
  inferPaperPresetFromMedia,
  matchDriverMediaType,
  matchDriverPaperSizeLabel,
  matchDriverPaperSource,
  matchDriverQualityLabel,
  normalizePrintPaperSizeId,
  parsePageRangeIndices,
  pickInitialPrinter,
  resolvePrintDimensionsMm,
  type WindowsPrinterInfo,
} from "../localPrintBridge";

const HP_INKJET_MEDIA: WindowsPrinterCapabilityOption[] = [
  { name: "psk:Plain", displayName: "Plain Paper" },
  { name: "ns0000:HP_PHOTO", displayName: "HP Photo Papers" },
  { name: "ns0000:HP_GLOSSY", displayName: "HP Glossy Brochure or Professional Paper" },
  { name: "ns0000:OTHER_GLOSSY", displayName: "Other Glossy Inkjet Papers" },
  { name: "ns0000:HP_MATTE", displayName: "HP Matte Brochure or Professional Paper" },
];

const HP_QUALITIES: WindowsPrinterCapabilityOption[] = [
  { name: "psk:Draft", displayName: "Fast Draft" },
  { name: "psk:Normal", displayName: "Normal" },
  { name: "psk:High", displayName: "Best" },
];

const HP_COLORS: WindowsPrinterCapabilityOption[] = [
  { name: "psk:Color", displayName: "Color" },
  { name: "psk:Grayscale", displayName: "Grayscale" },
];

const HP_SOURCES: WindowsPrinterPaperSourceOption[] = [
  { name: "psk:AutoSelect", displayName: "Automatically Select", featureName: "psk:JobInputBin" },
  { name: "ns0000:MAIN_TRAY", displayName: "Main Tray", featureName: "psk:JobInputBin" },
  { name: "ns0000:PHOTO_TRAY", displayName: "Photo Tray", featureName: "psk:JobInputBin" },
];

const HP_LASER_MEDIA: WindowsPrinterCapabilityOption[] = [
  { name: "ns0000:UNSPECIFIED", displayName: "Unspecified" },
  { name: "ns0000:PLAIN", displayName: "Plain" },
  { name: "ns0000:HEAVY_111_130", displayName: "Heavy 111-130g" },
  { name: "ns0000:LABELS", displayName: "Labels" },
];

const HP_SIZES: WindowsPaperSizeOption[] = [
  { name: "psk:ISOA4", displayName: "A4", widthMm: 210, heightMm: 297 },
  { name: "psk:ISOA6", displayName: "A6", widthMm: 105, heightMm: 148 },
  { name: "psk:ISOA6Rotated", displayName: "A6 Rotated", widthMm: 148, heightMm: 105 },
  { name: "psk:NorthAmerica4x6", displayName: "4 x 6 in", widthMm: 101.6, heightMm: 152.4 },
  { name: "psk:CustomMediaSize", displayName: "Custom", widthMm: null, heightMm: null },
];

describe("server/windowsPrint driver capability resolution", () => {
  it("resolves exact and semantic glossy/matte/plain media types", () => {
    expect(resolveDriverMediaType("ns0000:OTHER_GLOSSY", HP_INKJET_MEDIA)?.name).toBe(
      "ns0000:OTHER_GLOSSY"
    );
    expect(resolveDriverMediaType("Glossy", HP_INKJET_MEDIA)?.name).toBe("ns0000:HP_GLOSSY");
    expect(resolveDriverMediaType("Matte", HP_INKJET_MEDIA)?.name).toBe("ns0000:HP_MATTE");
    expect(resolveDriverMediaType("Plain", HP_INKJET_MEDIA)?.name).toBe("psk:Plain");
    expect(resolveDriverMediaType(undefined, HP_INKJET_MEDIA)?.name).toBe("ns0000:HP_GLOSSY");
  });

  it("maps Best / Normal / Draft quality options accurately", () => {
    expect(resolveDriverQuality("best", HP_QUALITIES)?.name).toBe("psk:High");
    expect(resolveDriverQuality("normal", HP_QUALITIES)?.name).toBe("psk:Normal");
    expect(resolveDriverQuality("draft", HP_QUALITIES)?.name).toBe("psk:Draft");
  });

  it("maps Color and Grayscale/Monochrome output modes", () => {
    expect(resolveDriverColorMode("color", HP_COLORS)?.name).toBe("psk:Color");
    expect(resolveDriverColorMode("grayscale", HP_COLORS)?.name).toBe("psk:Grayscale");
    expect(
      resolveDriverColorMode("bw", [{ name: "psk:Monochrome", displayName: "Black & White" }])?.name
    ).toBe("psk:Monochrome");
  });

  it("matches A6, 4x6, A4, and Custom sizes without picking rotated duplicates first", () => {
    const a6 = resolveDriverPaperSize("a6", 148, 105, HP_SIZES);
    expect(a6.optionName).toBe("psk:ISOA6");
    expect(a6.isCustom).toBe(false);

    const p4x6 = resolveDriverPaperSize("4x6", 152.4, 101.6, HP_SIZES);
    expect(p4x6.optionName).toBe("psk:NorthAmerica4x6");

    const custom = resolveDriverPaperSize("custom", 120, 180, HP_SIZES);
    expect(custom.optionName).toBe("psk:CustomMediaSize");
    expect(custom.isCustom).toBe(true);
    expect(custom.shortMicrons).toBe(120_000);
    expect(custom.longMicrons).toBe(180_000);
  });

  it("clamps print copies into 1..99", () => {
    expect(sanitizeCopies(0)).toBe(1);
    expect(sanitizeCopies(-4)).toBe(1);
    expect(sanitizeCopies(Number.NaN)).toBe(1);
    expect(sanitizeCopies(5)).toBe(5);
    expect(sanitizeCopies(500)).toBe(99);
  });

  it("resolves driver paper sources (Main Tray, Photo Tray, AutoSelect)", () => {
    expect(resolveDriverPaperSource(undefined, HP_SOURCES)?.name).toBe("psk:AutoSelect");
    expect(resolveDriverPaperSource("Main Tray", HP_SOURCES)?.name).toBe("ns0000:MAIN_TRAY");
    expect(resolveDriverPaperSource("Photo Tray", HP_SOURCES)?.name).toBe("ns0000:PHOTO_TRAY");
  });
});

describe("client localPrintBridge helpers", () => {
  it("matches quick paper presets to printer media options and infers presets back", () => {
    expect(matchDriverMediaType("glossy", HP_INKJET_MEDIA)).toBe("ns0000:HP_GLOSSY");
    expect(matchDriverMediaType("matte", HP_INKJET_MEDIA)).toBe("ns0000:HP_MATTE");
    expect(matchDriverMediaType("plain", HP_INKJET_MEDIA)).toBe("psk:Plain");

    expect(inferPaperPresetFromMedia("HP Glossy Brochure or Professional Paper")).toBe("glossy");
    expect(inferPaperPresetFromMedia("HP Matte Brochure or Professional Paper")).toBe("matte");
    expect(inferPaperPresetFromMedia("Plain Paper")).toBe("plain");
  });

  it("picks saved shop preset printer first, then default printer", () => {
    const printers: WindowsPrinterInfo[] = [
      {
        name: "Microsoft Print to PDF",
        isDefault: false,
        driverName: "PDF",
        portName: "PORTPROMPT:",
        status: "Ready",
        isOffline: false,
        isPaperOut: false,
        hasError: false,
        isVirtual: true,
        mediaTypes: [],
        paperSizes: [],
        qualities: [],
        colorModes: [],
      },
      {
        name: "HP Smart Tank 520_540",
        isDefault: true,
        driverName: "HP",
        portName: "USB001",
        status: "Ready",
        isOffline: false,
        isPaperOut: false,
        hasError: false,
        isVirtual: false,
        mediaTypes: HP_INKJET_MEDIA,
        paperSizes: HP_SIZES,
        qualities: HP_QUALITIES,
        colorModes: HP_COLORS,
      },
    ];

    expect(
      pickInitialPrinter(printers, "HP Smart Tank 520_540", {
        printerName: "Microsoft Print to PDF",
        paperTypePreset: "glossy",
        driverMediaType: "Glossy",
        printQuality: "best",
        colorMode: "color",
        savedAt: 1,
      })?.name
    ).toBe("Microsoft Print to PDF");

    expect(pickInitialPrinter(printers, "HP Smart Tank 520_540", null)?.name).toBe(
      "HP Smart Tank 520_540"
    );
  });

  it("distinguishes inkjet glossy support from laser drivers and matches trays/sizes/qualities", () => {
    expect(hasDriverMediaSupport("glossy", HP_INKJET_MEDIA)).toBe(true);
    expect(hasDriverMediaSupport("glossy", HP_LASER_MEDIA)).toBe(false);
    expect(hasDriverMediaSupport("plain", HP_LASER_MEDIA)).toBe(true);
    expect(hasDriverMediaSupport("glossy", [])).toBe(true);

    expect(matchDriverPaperSource(HP_SOURCES)).toBe("ns0000:MAIN_TRAY");
    expect(matchDriverPaperSource(undefined)).toBe("MainTray");
    expect(matchDriverPaperSizeLabel("A6", 148, 105, HP_SIZES)).toBe("A6");
    expect(matchDriverQualityLabel("best", HP_QUALITIES)).toBe("Best");
    expect(UNIVERSAL_FALLBACK_MEDIA_TYPES.some((m) => /HP Glossy/i.test(m.displayName))).toBe(true);
    expect(UNIVERSAL_FALLBACK_PAPER_SOURCES.some((s) => /Main Tray/i.test(s.displayName))).toBe(true);
  });

  it("normalizes standard paper sizes, flips dimensions cleanly, and parses page ranges", () => {
    expect(normalizePrintPaperSizeId("4×6 Photo")).toBe("4x6");
    expect(normalizePrintPaperSizeId("A6")).toBe("a6");
    expect(normalizePrintPaperSizeId("A4")).toBe("a4");

    expect(resolvePrintDimensionsMm("a6", "landscape")).toEqual({
      shortName: "A6",
      widthMm: 148,
      heightMm: 105,
    });
    expect(resolvePrintDimensionsMm("a6", "portrait")).toEqual({
      shortName: "A6",
      widthMm: 105,
      heightMm: 148,
    });
    expect(resolvePrintDimensionsMm("4x6", "landscape")).toEqual({
      shortName: "4×6",
      widthMm: 152,
      heightMm: 102,
    });
    expect(resolvePrintDimensionsMm("a4", "portrait")).toEqual({
      shortName: "A4",
      widthMm: 210,
      heightMm: 297,
    });

    expect(parsePageRangeIndices("1-3, 5", 6)).toEqual([0, 1, 2, 4]);
    expect(parsePageRangeIndices("2", 4)).toEqual([1]);
    expect(parsePageRangeIndices("bad-input", 3)).toEqual([0]);
  });
});

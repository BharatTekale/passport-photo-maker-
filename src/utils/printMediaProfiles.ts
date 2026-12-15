/**
 * Real printer-aware paper/media profiles, ink tone compensation curves,
 * and shop print requirement specifications used across PrintStudioModal,
 * live sheet previews, and browser/native print execution.
 */

export type ShopPrinterProfileId =
  | "epson-ecotank"
  | "canon-pixma"
  | "hp-smarttank"
  | "laser-xerox"
  | "pvc-dragon";

export type PrintMediaPresetId = "glossy" | "matte" | "plain" | "pvc";

export interface ShopPrinterProfile {
  id: ShopPrinterProfileId;
  name: string;
  shortName: string;
  modelsHint: string;
  category: "inkjet-photo" | "laser-office" | "pvc-card";
  supportsBorderless: boolean;
  safeMarginMm: number;
  defaultMedia: PrintMediaPresetId;
  defaultColorMode: "color" | "grayscale";
  defaultMirror: boolean;
  recommendedFeedTray: string;
  availableMedia: PrintMediaPresetId[];
  driverMediaNames: Record<PrintMediaPresetId, string>;
  /** Printer-specific subtle tone tuning combined with paper-type curve */
  toneAdjust: {
    brightness: number;
    contrast: number;
    saturate: number;
  };
  requirementsNote: string;
}

export interface PaperMediaSpec {
  id: PrintMediaPresetId;
  label: string;
  shortLabel: string;
  gsmRange: string;
  bestFor: string;
  recommendedQuality: "best" | "normal" | "draft";
  recommendedMirror: boolean;
  dryingTip: string;
  /** Real optical/ink compensation applied to preview & browser print output */
  inkCurve: {
    brightness: number;
    contrast: number;
    saturate: number;
  };
  curveSummary: string;
}

export const PAPER_MEDIA_SPECS: Record<PrintMediaPresetId, PaperMediaSpec> = {
  glossy: {
    id: "glossy",
    label: "Glossy Photo Paper",
    shortLabel: "Glossy",
    gsmRange: "180–260 GSM",
    bestFor: "Passport photos, 4×6 sheets, vibrant color prints",
    recommendedQuality: "best",
    recommendedMirror: false,
    dryingTip: "Use Photo Glossy mode in OS dialog · let ink dry 20s",
    inkCurve: {
      brightness: 1.01,
      contrast: 1.05,
      saturate: 1.07,
    },
    curveSummary: "Vivid Glossy (+5% contrast, +7% color)",
  },
  matte: {
    id: "matte",
    label: "Matte Photo Paper",
    shortLabel: "Matte",
    gsmRange: "120–180 GSM",
    bestFor: "Non-glare ID sheets, studio portraits, thick forms",
    recommendedQuality: "best",
    recommendedMirror: false,
    dryingTip: "Shadow lift applied (+4% brightness) to prevent dark matte ink soak",
    inkCurve: {
      brightness: 1.04,
      contrast: 1.03,
      saturate: 1.02,
    },
    curveSummary: "Matte Shadow Lift (+4% bright, +3% contrast)",
  },
  plain: {
    id: "plain",
    label: "Plain / Xerox Paper",
    shortLabel: "Plain",
    gsmRange: "70–80 GSM",
    bestFor: "Aadhaar/PAN Xerox, forms, documents, laser prints",
    recommendedQuality: "normal",
    recommendedMirror: false,
    dryingTip: "Ink-saver lift (+6% bright, crisp text contrast) prevents 75 GSM soak",
    inkCurve: {
      brightness: 1.06,
      contrast: 1.09,
      saturate: 0.94,
    },
    curveSummary: "Plain Crisp (+6% bright, +9% text contrast)",
  },
  pvc: {
    id: "pvc",
    label: "PVC / Dragon Sheet",
    shortLabel: "PVC Sheet",
    gsmRange: "PVC Inkjet / CR80",
    bestFor: "Aadhaar, PAN, Voter & Ayushman laminated PVC cards",
    recommendedQuality: "best",
    recommendedMirror: true,
    dryingTip: "Mirror Print ON for inkjet Dragon Sheet heat-fusing · disable for direct PVC tray",
    inkCurve: {
      brightness: 1.02,
      contrast: 1.07,
      saturate: 1.09,
    },
    curveSummary: "PVC Lamination Punch (+7% contrast, +9% color)",
  },
};

export const SHOP_PRINTER_PROFILES: ShopPrinterProfile[] = [
  {
    id: "epson-ecotank",
    name: "Epson EcoTank / Photo (L805 / L3250 / L3110)",
    shortName: "Epson EcoTank",
    modelsHint: "L805, L8050, L3250, L3210, L130",
    category: "inkjet-photo",
    supportsBorderless: true,
    safeMarginMm: 3,
    defaultMedia: "glossy",
    defaultColorMode: "color",
    defaultMirror: false,
    recommendedFeedTray: "Rear Photo Feed",
    availableMedia: ["glossy", "matte", "plain", "pvc"],
    driverMediaNames: {
      glossy: "Epson Premium Glossy",
      matte: "Epson Matte",
      plain: "Plain Papers",
      pvc: "Epson Photo Quality Ink Jet",
    },
    toneAdjust: { brightness: 1.01, contrast: 1.01, saturate: 1.02 },
    requirementsNote:
      "Rear feed · 180–260 GSM Glossy for photos, High Quality (300 DPI), Borderless ready.",
  },
  {
    id: "canon-pixma",
    name: "Canon PIXMA / MegaTank (G2010 / G3010 / G570)",
    shortName: "Canon PIXMA",
    modelsHint: "G2010, G3010, G2020, G570, IP2770",
    category: "inkjet-photo",
    supportsBorderless: true,
    safeMarginMm: 3.4,
    defaultMedia: "glossy",
    defaultColorMode: "color",
    defaultMirror: false,
    recommendedFeedTray: "Rear Tray",
    availableMedia: ["glossy", "matte", "plain", "pvc"],
    driverMediaNames: {
      glossy: "Photo Paper Plus Glossy II",
      matte: "Matte Photo Paper",
      plain: "Plain Paper",
      pvc: "Photo Paper Plus Glossy II",
    },
    toneAdjust: { brightness: 1.0, contrast: 1.02, saturate: 1.0 },
    requirementsNote:
      "Rear tray · Glossy II for passport photos, 3.4 mm safe margin when border is ON.",
  },
  {
    id: "hp-smarttank",
    name: "HP Smart Tank / DeskJet (580 / 515 / 319)",
    shortName: "HP Smart Tank",
    modelsHint: "Smart Tank 580, 515, 520, Ink Tank 319",
    category: "inkjet-photo",
    supportsBorderless: true,
    safeMarginMm: 3.5,
    defaultMedia: "glossy",
    defaultColorMode: "color",
    defaultMirror: false,
    recommendedFeedTray: "Input Tray",
    availableMedia: ["glossy", "matte", "plain", "pvc"],
    driverMediaNames: {
      glossy: "HP Photo Papers",
      matte: "HP Matte Presentation",
      plain: "Plain Paper",
      pvc: "HP Photo Papers",
    },
    toneAdjust: { brightness: 1.03, contrast: 1.01, saturate: 1.02 },
    requirementsNote:
      "Slight +3% highlight lift tuned for HP dye ink · 3.5 mm safe margin for standard sheets.",
  },
  {
    id: "laser-xerox",
    name: "LaserJet / Xerox Copier (HP 1020 / Brother / Kyocera)",
    shortName: "Laser / Xerox",
    modelsHint: "HP 1020, M1005, Brother HL/DCP, Canon LBP2900",
    category: "laser-office",
    supportsBorderless: false,
    safeMarginMm: 4.5,
    defaultMedia: "plain",
    defaultColorMode: "grayscale",
    defaultMirror: false,
    recommendedFeedTray: "Main Cassette (75 GSM)",
    availableMedia: ["plain", "matte"],
    driverMediaNames: {
      glossy: "Heavy 111-130g",
      matte: "Matte 120g",
      plain: "Plain Paper",
      pvc: "Cardstock",
    },
    toneAdjust: { brightness: 1.03, contrast: 1.1, saturate: 0.9 },
    requirementsNote:
      "4.5 mm non-printable margin · Use 70–80 GSM Plain paper · High-contrast toner sharpness.",
  },
  {
    id: "pvc-dragon",
    name: "PVC Card / Dragon Sheet (Inkjet Heat-Fuse & CR80 Tray)",
    shortName: "PVC / Dragon",
    modelsHint: "Epson L805 PVC Tray, Dragon Sheet A4, Evolis, Fargo",
    category: "pvc-card",
    supportsBorderless: true,
    safeMarginMm: 4,
    defaultMedia: "pvc",
    defaultColorMode: "color",
    defaultMirror: true,
    recommendedFeedTray: "Rear Feed / PVC Tray",
    availableMedia: ["pvc", "glossy", "matte"],
    driverMediaNames: {
      glossy: "Photo Paper Glossy",
      matte: "Matte Paper",
      plain: "Plain Paper",
      pvc: "PVC / Dragon Sheet",
    },
    toneAdjust: { brightness: 1.01, contrast: 1.04, saturate: 1.05 },
    requirementsNote:
      "Mirror Print ON for Inkjet Dragon Sheet (peel & heat-fuse at 140°C). Turn Mirror OFF for direct L805/Evolis tray.",
  },
];

export function getShopPrinterProfile(id?: string | null): ShopPrinterProfile {
  return (
    SHOP_PRINTER_PROFILES.find((p) => p.id === id) || SHOP_PRINTER_PROFILES[0]
  );
}

/**
 * Matches a real Windows OS printer name (e.g. "EPSON L3250 Series", "HP LaserJet M1005")
 * to its closest ShopPrinterProfile so paper requirements & ink curves remain printer-accurate.
 */
export function detectPrinterFamilyProfile(printerName?: string | null): ShopPrinterProfile {
  const n = (printerName || "").toLowerCase();
  if (/pvc|evolis|fargo|zebra|magicard|datacard|card\s*printer|dragon/.test(n)) {
    return getShopPrinterProfile("pvc-dragon");
  }
  if (/laser|m1005|1020|lbp|kyocera|ricoh|xerox|brother\s*(hl|dcp-l|mfc-l)/.test(n)) {
    return getShopPrinterProfile("laser-xerox");
  }
  if (/canon|pixma|megatank|g2010|g3010|g2020|g570/.test(n)) {
    return getShopPrinterProfile("canon-pixma");
  }
  if (/\bhp\b|deskjet|smart\s*tank|ink\s*tank|officejet|envy/.test(n)) {
    return getShopPrinterProfile("hp-smarttank");
  }
  if (/epson|ecotank|l805|l3250|l3110|l130/.test(n)) {
    return getShopPrinterProfile("epson-ecotank");
  }
  return getShopPrinterProfile("epson-ecotank");
}

/**
 * Computes the exact CSS / Canvas 2D filter string for the active printer profile,
 * paper media type, and color mode so live preview and printed output match 1:1.
 */
export function buildPrintMediaCssFilter(options: {
  paperTypePreset?: PrintMediaPresetId;
  colorMode?: "color" | "grayscale";
  printerProfileId?: ShopPrinterProfileId | string | null;
}): string {
  const media =
    PAPER_MEDIA_SPECS[options.paperTypePreset || "glossy"] ||
    PAPER_MEDIA_SPECS.glossy;
  const profile = options.printerProfileId
    ? getShopPrinterProfile(options.printerProfileId)
    : null;

  const brightness = Number(
    (media.inkCurve.brightness * (profile?.toneAdjust.brightness ?? 1)).toFixed(3)
  );
  const contrast = Number(
    (media.inkCurve.contrast * (profile?.toneAdjust.contrast ?? 1)).toFixed(3)
  );
  const saturate = Number(
    (media.inkCurve.saturate * (profile?.toneAdjust.saturate ?? 1)).toFixed(3)
  );

  const parts: string[] = [];
  if (options.colorMode === "grayscale") {
    parts.push("grayscale(100%)");
  } else if (Math.abs(saturate - 1) > 0.005) {
    parts.push(`saturate(${saturate})`);
  }
  if (Math.abs(brightness - 1) > 0.005) {
    parts.push(`brightness(${brightness})`);
  }
  if (Math.abs(contrast - 1) > 0.005) {
    parts.push(`contrast(${contrast})`);
  }
  return parts.length > 0 ? parts.join(" ") : "none";
}

export interface PrintRequirementsSummary {
  paperGsm: string;
  feedTray: string;
  safeMarginLabel: string;
  inkTuningLabel: string;
  tip: string;
}

export function buildPrintRequirementsSummary(options: {
  printerProfile: ShopPrinterProfile;
  paperTypePreset: PrintMediaPresetId;
  borderless: boolean;
  mirrorHorizontal: boolean;
  colorMode: "color" | "grayscale";
}): PrintRequirementsSummary {
  const media = PAPER_MEDIA_SPECS[options.paperTypePreset] || PAPER_MEDIA_SPECS.glossy;
  const safeMarginLabel =
    options.borderless && options.printerProfile.supportsBorderless
      ? "0 mm (Borderless)"
      : `${options.printerProfile.safeMarginMm} mm Safe Margin`;

  const inkParts = [
    options.colorMode === "grayscale" ? "B&W Crisp" : media.curveSummary,
  ];
  if (options.mirrorHorizontal) {
    inkParts.push("Mirrored (PVC)");
  }

  return {
    paperGsm: `${media.shortLabel} · ${media.gsmRange}`,
    feedTray: options.printerProfile.recommendedFeedTray,
    safeMarginLabel,
    inkTuningLabel: inkParts.join(" · "),
    tip: options.mirrorHorizontal
      ? "Mirror Print ACTIVE: Image is flipped horizontally for Inkjet PVC Dragon Sheet heat-lamination."
      : media.dryingTip,
  };
}

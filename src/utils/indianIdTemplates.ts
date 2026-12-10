/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Authentic physical millimeter dimensions & smart print presets
 * for Indian Government ID cards (ISO/IEC 7810 ID-1 CR80 & lamination formats).
 */

import type { ScanFilterPreset } from "./perspectiveWarp";

export type IndianCardTypeTag =
  | "Aadhaar"
  | "PAN"
  | "Voter ID"
  | "Driving License"
  | "Ayushman"
  | "e-Shram"
  | "Ration Card"
  | "DL / Other";

export interface IndianIdCardTemplate {
  id: string;
  label: string;
  hindiLabel: string;
  cardType: IndianCardTypeTag;
  sizePresetId: "cr80" | "laminate" | "custom";
  wMm: number;
  hMm: number;
  recommendedFilter: ScanFilterPreset;
  printTip: string;
}

export const INDIAN_ID_CARD_TEMPLATES: IndianIdCardTemplate[] = [
  {
    id: "aadhaar-pvc",
    label: "Aadhaar PVC",
    hindiLabel: "आधार कार्ड",
    cardType: "Aadhaar",
    sizePresetId: "cr80",
    wMm: 85.6,
    hMm: 54.0,
    recommendedFilter: "smart-card",
    printTip: "ISO CR80 (85.6×54 mm) · Keep QR code sharp at 300 DPI.",
  },
  {
    id: "pan-card",
    label: "PAN Card",
    hindiLabel: "पैन कार्ड",
    cardType: "PAN",
    sizePresetId: "cr80",
    wMm: 85.6,
    hMm: 54.0,
    recommendedFilter: "smart-card",
    printTip: "ISO CR80 (85.6×54 mm) · Magic Color preserves blue NSDL/UTIITSL tint.",
  },
  {
    id: "voter-epic",
    label: "Voter ID (EPIC)",
    hindiLabel: "वोटर आईडी",
    cardType: "Voter ID",
    sizePresetId: "cr80",
    wMm: 85.6,
    hMm: 54.0,
    recommendedFilter: "smart-card",
    printTip: "Smart PVC EPIC (85.6×54 mm) · Switch to Lamination (88×56 mm) for paper cards.",
  },
  {
    id: "driving-license",
    label: "Driving License",
    hindiLabel: "ड्राइविंग लाइसेंस",
    cardType: "Driving License",
    sizePresetId: "cr80",
    wMm: 85.6,
    hMm: 54.0,
    recommendedFilter: "smart-card",
    printTip: "Smart Parivahan DL (85.6×54 mm) · Front & Back side-by-side ready.",
  },
  {
    id: "ayushman-pmjay",
    label: "Ayushman Bharat",
    hindiLabel: "आयुष्मान कार्ड",
    cardType: "Ayushman",
    sizePresetId: "cr80",
    wMm: 85.6,
    hMm: 54.0,
    recommendedFilter: "smart-card",
    printTip: "PM-JAY Golden Card (85.6×54 mm) · High-contrast barcode & photo clarity.",
  },
  {
    id: "eshram-card",
    label: "e-Shram Card",
    hindiLabel: "ई-श्रम कार्ड",
    cardType: "e-Shram",
    sizePresetId: "cr80",
    wMm: 85.6,
    hMm: 54.0,
    recommendedFilter: "smart-card",
    printTip: "UAN e-Shram PVC (85.6×54 mm) · Ideal for 4-customer A4 duplex batch sheets.",
  },
  {
    id: "ration-card",
    label: "Ration Card",
    hindiLabel: "राशन कार्ड",
    cardType: "Ration Card",
    sizePresetId: "laminate",
    wMm: 88.0,
    hMm: 56.0,
    recommendedFilter: "clean-scan",
    printTip: "Lamination Pouch (88×56 mm) · Clean Scan brightens paper background.",
  },
];

# Mathematical Verification Report

All geometry, print DPI, scaling, calibration, byte-formatting, and page-range calculations were independently cross-checked using automated assertions in `scripts/verify-studio-math.ts`.

## 1. Physical Print DPI & Zoom Scaling (`src/utils/exifMetadata.ts`)
- **Formula**:
  - $\text{inchW} = \frac{\text{widthMm}}{25.4}$, $\text{inchH} = \frac{\text{heightMm}}{25.4}$
  - $\text{zoomDivisor} = \max\left(1, \frac{\text{cropScalePct}}{100}\right)$
  - $\text{effectiveDpi} = \text{round}\left(\min\left(\frac{\text{effectivePxW}}{\text{inchW}}, \frac{\text{effectivePxH}}{\text{inchH}}\right)\right)$
- **Independent Cross-Check Results (Test 12)**:
  - `413 × 531 px` printed at `35 × 45 mm` (`100%` zoom): $\frac{413}{35/25.4} = 299.72 \approx 300\text{ DPI}$ → Tier `high` (`>= 250 DPI`). **PASS**
  - Same photo at `200%` zoom: effective linear pixels halve → `150 DPI` → Tier `medium` (`150–249 DPI`). **PASS**
  - Same photo at `300%` zoom: effective linear pixels divide by 3 → `100 DPI` → Tier `low` (`< 150 DPI`) + non-null `warningMessage`. **PASS**
  - Boundary inputs (`width=0`, `width=-400`, `width=NaN`, `wMm=0`, `hMm=Infinity`, `zoom=NaN`, `zoom=-50`): always produce finite `effectiveDpi`, finite `effectivePxW >= 1`, and finite `optimal300WidthMm` (zero `NaN`/`Infinity` leaks). **PASS**

## 2. Center-Invariant Printer Calibration & Clamping (`src/utils/printerCalibration.ts`)
- **Center-Scale Formula**:
  - $x' = c_x + (x - c_x) \cdot s$, $w' = w \cdot s \implies x' + \frac{w'}{2} = c_x + \left(x + \frac{w}{2} - c_x\right)\cdot s$
  - When $x + \frac{w}{2} = c_x$ (centered card), $x' + \frac{w'}{2} = c_x$ identically for all $s \in [0.96, 1.04]$.
- **Independent Cross-Check Results (Tests 4 & 11)**:
  - CR80 card (`85.6 × 54.0 mm`) on A4 (`210 × 297 mm`) at `102%` scale: scaled width = `87.312 mm` (error `< 1e-6`), center invariance error `< 1e-9`. **PASS**
  - `clampCalibrationValue` rounding & bounds:
    - `1.26` → `1.3`, `-1.24` → `-1.2`, `0` → `0`
    - `99` clamped to `8`, `-99` clamped to `-8`, `200` clamped to `104`, `10` clamped to `96`
    - `NaN` → preserves fallback (`1.5`), `+Infinity` → preserves fallback (`100`), `-Infinity` → preserves fallback (`-0.5`). **PASS**

## 3. ISO / Indian ID Card & Govt Exam Preset Invariants (`src/types.ts`, `src/utils/indianIdTemplates.ts`)
- **Verified Counts & Bounds (Tests 8 & 12)**:
  - 7 Indian ID templates: 6 ISO CR80 cards exact `85.6 × 54.0 mm`, 1 Ration Card exact `88.0 × 56.0 mm`. **PASS**
  - 8 Passport Size presets: all `widthMm >= 10`, `heightMm >= 10`, 300 DPI pixel outputs `>= 118 px`. **PASS**
  - 4 Print Sheet presets: all `widthMm >= 80`, `heightMm >= 80`, `maxRecommendedPhotos >= 1`. **PASS**
  - 11 Government Exam presets + signature specs: all `0 < minKb < maxKb` and positive pixel geometry. **PASS**

## 4. PDF Page Range & Byte Size Conversions (`src/utils/pdfPageRange.ts`)
- **Verified Cases (Test 13)**:
  - `"1, 3-5, 2"` (10 pages) → `[1, 2, 3, 4, 5]`; `"5-3"` → `[3, 4, 5]`; `"1,1,2-2,9-10"` → `[1, 2, 9, 10]`; `""` (4 pages) → `[1, 2, 3, 4]`. **PASS**
  - Rejected with non-empty error & empty pages: `"1abc"`, `"2.5"`, `"0"`, `"-2"`, `"1-2-3"`, `"1-99"` (max 10), `totalPages = 0`, `-5`, `NaN`. **PASS**
  - `formatBytes`: `0`, `-100`, `NaN` → `"0 KB"`; `512` → `"512 B"`; `1024` → `"1.0 KB"`; `1048576` → `"1.00 MB"`. **PASS**

## 5. Multi-Customer Duplex Cursor Indexing (`IdCardScannerStudio.tsx`)
- **Verified Mapping (Test 3)**:
  - Side-by-side 4-customer layout: `[CustA-front, CustA-back, CustB-front, CustB-back, CustC-front, CustC-back, CustD-front, CustD-back]`. **PASS**
  - 2-page duplex layout: Page 1 `[CustA..CustD front]`, Page 2 `[CustA..CustD back]`. **PASS**

# Business Logic Verification Report

Every core studio workflow was audited end-to-end from the perspective of an Indian photo studio / CSC / e-Mitra operator and individual applicant.

## Verified Business Workflows

### 1. Passport Photo Creation & Multi-Photo Print Sheet (`App.tsx`, `PrintLayoutPreview.tsx`)
- **Purpose**: Produce legally compliant 300 DPI passport/visa photographs and multi-customer A4 / 4×6 / A6 print sheets with crop/cut marks.
- **Rules Verified**:
  - All 8 Passport presets (`35×45 mm` India/UK/EU, `51×51 mm` US 2×2, `35×35 mm` PAN/Stamp, etc.) compute physical dimensions `>= 10 mm` and 300 DPI pixel outputs `>= 118 px` (Test 12).
  - Switching between multiple customers (`Photo A`, `Photo B`, ...) on a shared print sheet snapshots the active edited canvas before loading the next customer so edits are never lost.
  - Removing the active photo safely transfers focus to the next remaining photo and prevents deleting the final photo in the queue.
  - Draft auto-save writes debounced snapshots (1.5s) to IndexedDB (`draftStorage.ts`) and recovers gracefully if browser storage quota is exceeded.

### 2. Indian Government Exam Exact KB Export (`SinglePhotoExport.tsx`, `types.ts`)
- **Purpose**: Guarantee photo & signature uploads pass strict SSC, Railway RRB, UPSC, NEET, JEE, PAN, Passport, and DigiLocker byte/dimension portals.
- **Rules Verified**:
  - All 11 `GOVT_FORM_PRESETS` satisfy `widthPx >= 100`, `heightPx >= 100`, `maxKb > 0`, and whenever `minKb` is defined, `0 < minKb < maxKb` (Test 12).
  - Every `signatureSpec` satisfies `widthPx >= 80`, `heightPx >= 30`, and `minKb < maxKb`.
  - Mobile drawer (`Presets & KB` toggle) allows full exam selection without hiding the live preview canvas.

### 3. CR80 PVC / Lamination ID Card Duplex Printing (`IdCardScannerStudio.tsx`, `AadhaarCardMaker.tsx`, `indianIdTemplates.ts`)
- **Purpose**: Print exact ISO/IEC 7810 CR80 (`85.6 × 54.0 mm`) front/back ID cards (Aadhaar, PAN, Voter ID, Driving Licence, Ayushman, e-Shram) and `88.0 × 56.0 mm` laminated Ration Cards.
- **Rules Verified**:
  - All 7 Indian ID templates have unique IDs, English + Hindi labels, print tips, and exact mm geometry (`85.6×54.0 mm` for CR80; `88.0×56.0 mm` for Ration Card) (Test 8).
  - Multi-customer duplex cursor indexing maps `CustA..CustD` fronts and backs consistently in both side-by-side and separate Front-Page / Back-Page duplex modes (Test 3).
  - Printer calibration profiles (`offsetXmm`, `offsetYmm`, `scalePct`) scale around page center `(pageW/2, pageH/2)` so duplex front-to-back alignment remains mathematically invariant (Test 4 & Test 11).

### 4. Hybrid Hindi + English OCR & Editable Document Export (`ocrEngine.ts`, `docxExport.ts`)
- **Purpose**: Extract bilingual Devanagari Hindi + English text offline (Tesseract.js) or via AI HD OCR and export searchable PDFs and editable Word `.docx` files.
- **Rules Verified**:
  - Word `.docx` export strips illegal XML 1.0 control characters (`\x00-\x08`, `\x0B`, `\x0C`, `\x0E-\x1F`, `\x7F`), escapes `&`, `<`, `>`, preserves UTF-8 Devanagari, and emits per-page `<w:sectPr>` sections for mixed A4 Portrait + Legal Landscape documents (Tests 1 & 5).
  - Searchable PDF export wraps long OCR lines (>350 chars) cleanly on word boundaries without truncation, embeds real Devanagari TTF font subsets, and now persists the font in Cache Storage for true offline reuse (Tests 2, 6, 14).

### 5. Secure PDF Toolkit & Page Range Operations (`pdfPageRange.ts`, `pdfToolkitEngine.ts`, `PdfStudio.tsx`)
- **Purpose**: Merge, split, compress, protect/unlock, rotate, and edit PDFs locally without uploading private government documents.
- **Rules Verified**:
  - Empty range selects all pages `1..totalPages`.
  - Reversed ranges (`5-3`) normalize safely to `[3, 4, 5]`; duplicates (`1,1,2-2`) deduplicate and sort ascending.
  - Hostile/malformed inputs (`"1abc"`, `"2.5"`, `"0"`, `"-2"`, `"1-2-3"`, `"1-99"`, `totalPages <= 0`, `NaN`) return `{ pages: [], error: "..." }` with zero silent corruption (Test 13).

### 6. Local Hardware Printer/Scanner Bridge (`printerScannerBridge.ts`)
- **Purpose**: Connect optional local studio companion bridges or LAN network printers without exposing SSRF vectors.
- **Rules Verified**:
  - Bridge URLs are restricted strictly to loopback (`127.0.0.1` / `localhost`); external domains and cloud metadata IPs (`169.254.169.254`) throw immediately (Test 7).
  - LAN printer discovery restricts hosts strictly to RFC1918 private networks (`10/8`, `172.16/12`, `192.168/16`) and `.local` mDNS names; public IPs (`8.8.8.8`), loopback, link-local, and invalid octets (`999.1.1.1`) are rejected (Test 7).

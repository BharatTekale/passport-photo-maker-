/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy } from "react";
import { CameraCapture } from "./components/CameraCapture";
import { ShortcutHelpModal } from "./components/ShortcutHelpModal";
import { CommandPaletteModal } from "./components/CommandPaletteModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { StudioWorkspaceSkeleton } from "./components/studio/StudioWorkspaceSkeleton";
import { CrashRecoveryBar } from "./components/studio/CrashRecoveryBar";
import { PassportUploadStage } from "./components/passport/PassportUploadStage";
import { PassportCanvasStage } from "./components/passport/PassportCanvasStage";
import { StudioHeader } from "./components/StudioHeader";
import { CropControlsPanel } from "./components/passport/CropControlsPanel";
import { BackgroundControlsPanel } from "./components/passport/BackgroundControlsPanel";
import { AdjustControlsPanel } from "./components/passport/AdjustControlsPanel";
import { PassportToolSidebar } from "./components/passport/PassportToolSidebar";
import { PassportStepDock } from "./components/mobile/PassportStepDock";
import { MobileAppDock } from "./components/mobile/MobileAppDock";
import { MobileMoreSheet } from "./components/mobile/MobileMoreSheet";
import { usePassportStudioController } from "./hooks/usePassportStudioController";
import { PASSPORT_SIZES, type SheetPhotoItem } from "./types";
import {
  type PassportDraftPayload,
} from "./constants/passportStudio";
import { blobToDataUrl } from "./utils/blobMemoryPool";
import { loadWorkspaceDraft, clearAllWorkspaceDrafts } from "./utils/draftStorage";
import {
  OfflineIndicator,
  PWAUpdatePrompt,
} from "./components/PWAInstallButton";
// Code-split heavy studio workspaces so initial boot stays fast on 4GB/8GB studio PCs
const PdfStudio = lazy(() =>
  import("./components/PdfStudio").then((m) => ({ default: m.PdfStudio }))
);
const ImageStudio = lazy(() =>
  import("./components/ImageStudio").then((m) => ({ default: m.ImageStudio }))
);
const ImageCompressor = lazy(() =>
  import("./components/ImageCompressor").then((m) => ({ default: m.ImageCompressor }))
);
const IdCardScannerStudio = lazy(() =>
  import("./components/IdCardScannerStudio").then((m) => ({
    default: m.IdCardScannerStudio,
  }))
);
const StudioHomeHub = lazy(() =>
  import("./components/StudioHomeHub").then((m) => ({ default: m.StudioHomeHub }))
);
const PrintLayoutPreview = lazy(() =>
  import("./components/PrintLayoutPreview").then((m) => ({
    default: m.PrintLayoutPreview,
  }))
);
import {
  Loader2,
} from "lucide-react";

export default function App() {
  const {
    activeApp,
    activeHistory,
    activeSheetPhotoId,
    activeToolHint,
    addNextPhotoInputRef,
    aiActionLabel,
    aiError,
    autoEnhance,
    backgroundColor,
    beforeCanvasRef,
    bgColorDropdownOpen,
    bgColorDropdownRef,
    bgMethod,
    bgTool,
    borderColor,
    borderWidthPx,
    brushCursor,
    brushSize,
    canPassportRedo,
    canPassportUndo,
    compareSplitPct,
    cropRotate,
    cropScale,
    cropViewMode,
    cropX,
    cropY,
    currentStep,
    customSheetSize,
    customSize,
    dismissedRecoveryBar,
    edgeDefringe,
    edgeTrimPx,
    editorCanvasRef,
    enhanceMode,
    enhanceStrength,
    extractMetadataForDataUrl,
    faceCenterNotice,
    featherAmount,
    filters,
    finalProcessedImage,
    fullCropLockAspect,
    fullCropRotation90,
    fullCropStageRef,
    gapMm,
    getEditorCanvasDataUrl,
    handleAddNextPhotoFileChange,
    handleAiBackgroundRemove,
    handleAiStudioEnhance,
    handleApplyFullImageCrop,
    handleApplyOptimalPrintSize,
    handleCanvasMouseDown,
    handleCanvasMouseMove,
    handleCanvasMouseUp,
    handleCanvasTouchEnd,
    handleCanvasTouchMove,
    handleCanvasTouchStart,
    handleEditSheetPhoto,
    handleFileChange,
    handleHomeLaunch,
    handlePassportRedo,
    handlePassportUndo,
    handleRemoveSheetPhoto,
    handleSaveCurrentAndAddNext,
    idScanModeRequest,
    imageBase64,
    incomingCompressPdf,
    incomingPdfForStudio,
    initializeSingleSheetPhoto,
    isAiLoading,
    isAutoCenteringFace,
    isAutoSegmenting,
    isBgRemoved,
    isCompactStudioActive,
    isDragOverUpload,
    isPassportEditorActive,
    lastBgActionRef,
    lastFullCropRect,
    lastMagicClickPos,
    loadImageFile,
    maskCanvasRef,
    maskRedoStack,
    maskUndoStack,
    mobileReprints,
    mobileToolsOpen,
    nameDateStrip,
    neuralMatteCacheRef,
    originalImgRef,
    originalUploadedImage,
    originalUploadedImgRef,
    pdfViewRequest,
    previewMatte,
    renderEditorCanvas,
    resetAll,
    resetEditorStates,
    revertToOriginalImage,
    runAutoProtectSubject,
    runAutoSegmentSubject,
    runCleanScanBorders,
    savedDrafts,
    scannerResumeRequest,
    segmentRequestIdRef,
    selectedSize,
    setActiveApp,
    setActiveSheetPhotoId,
    setAiError,
    setAutoEnhance,
    setBackgroundColor,
    setBgColorDropdownOpen,
    setBgMethod,
    setBgTool,
    setBorderColor,
    setBorderWidthPx,
    setBrushSize,
    setCanRedo,
    setCanUndo,
    setCompareSplitPct,
    setCropRotate,
    setCropScale,
    setCropViewMode,
    setCropX,
    setCropY,
    setCurrentStep,
    setCustomSheetSize,
    setCustomSize,
    setDismissedRecoveryBar,
    setEdgeDefringe,
    setEdgeTrimPx,
    setEnhanceMode,
    setEnhanceStrength,
    setFaceCenterNotice,
    setFeatherAmount,
    setFilters,
    setFinalProcessedImage,
    setFullCropLockAspect,
    setFullCropRotation90,
    setGapMm,
    setImageBase64,
    setIncomingCompressPdf,
    setIncomingPdfForStudio,
    setIsAutoCenteringFace,
    setIsAutoSegmenting,
    setIsBgRemoved,
    setIsDragOverUpload,
    setLastFullCropRect,
    setMobileToolsOpen,
    setNameDateStrip,
    setOriginalUploadedImage,
    setPdfViewRequest,
    setPreviewMatte,
    setSavedDrafts,
    setScannerResumeRequest,
    setSelectedSize,
    setSheetPhotos,
    setSheetSize,
    setShowArGuides,
    setShowBeforeAfter,
    setShowCamera,
    setShowCommandPalette,
    setShowCuttingLines,
    setShowMobileMoreSheet,
    setShowMobileReprintsList,
    setShowShieldOverlay,
    setShowShortcutHelp,
    setShowToolSwitcherMenu,
    setStudioShadow,
    setTolerance,
    sheetPhotos,
    sheetSize,
    shieldCanvasRef,
    showArGuides,
    showBeforeAfter,
    showCamera,
    showCommandPalette,
    showCuttingLines,
    showMobileMoreSheet,
    showMobileReprintsList,
    showShieldOverlay,
    showShortcutHelp,
    showToolSwitcherMenu,
    studioShadow,
    theme,
    togglePreviewMatte,
    toggleTheme,
    tolerance,
    toolSwitcherRef,
    uploadedMetadata,
  } = usePassportStudioController();

  return (
    <div
      className={`min-h-[100dvh] bg-slate-50 dark:bg-zinc-950 text-gray-900 dark:text-zinc-100 flex flex-col font-sans selection:bg-amber-100 dark:selection:bg-amber-900/40 ${
        isCompactStudioActive ? "h-[100dvh] overflow-hidden" : ""
      }`}
    >
      {/* 1. Adaptive Desktop Header: Full All-Tools Navigation on Home, Focused Single-Row Studio Command Bar when a Tool is Open */}
      <StudioHeader
        activeApp={activeApp}
        activeHistory={activeHistory}
        cropScale={cropScale}
        currentStep={currentStep}
        customSize={customSize}
        isPassportEditorActive={isPassportEditorActive}
        selectedSize={selectedSize}
        sheetPhotos={sheetPhotos}
        showToolSwitcherMenu={showToolSwitcherMenu}
        theme={theme}
        toolSwitcherRef={toolSwitcherRef}
        uploadedMetadata={uploadedMetadata}
        getEditorCanvasDataUrl={getEditorCanvasDataUrl}
        handleApplyOptimalPrintSize={handleApplyOptimalPrintSize}
        renderEditorCanvas={renderEditorCanvas}
        resetAll={resetAll}
        toggleTheme={toggleTheme}
        setActiveApp={setActiveApp}
        setCurrentStep={setCurrentStep}
        setCustomSize={setCustomSize}
        setDismissedRecoveryBar={setDismissedRecoveryBar}
        setFinalProcessedImage={setFinalProcessedImage}
        setSavedDrafts={setSavedDrafts}
        setSelectedSize={setSelectedSize}
        setShowCommandPalette={setShowCommandPalette}
        setShowShortcutHelp={setShowShortcutHelp}
        setShowToolSwitcherMenu={setShowToolSwitcherMenu}
      />

      <OfflineIndicator />
      <PWAUpdatePrompt />

      {/* Local IndexedDB Crash Recovery Bar (Resume Last Session) */}
      <CrashRecoveryBar
        visibleRecoveryDrafts={
          dismissedRecoveryBar
            ? []
            : savedDrafts.filter((d) => !(d.key === "passport" && Boolean(imageBase64)))
        }
        onResumeDraft={async (d) => {
          if (d.key === "passport") {
            const rec = await loadWorkspaceDraft<PassportDraftPayload>("passport");
            if (rec?.payload?.imageBlob) {
              const dataUrl = await blobToDataUrl(rec.payload.imageBlob);
              if (rec.payload.sheetPhotos && rec.payload.sheetPhotos.length > 0) {
                const restoredPhotos: SheetPhotoItem[] = [];
                for (const sp of rec.payload.sheetPhotos) {
                  const spDataUrl = await blobToDataUrl(sp.dataBlob);
                  const spRawUrl = sp.rawBlob ? await blobToDataUrl(sp.rawBlob) : spDataUrl;
                  restoredPhotos.push({
                    id: sp.id,
                    label: sp.label,
                    copies: sp.copies,
                    dataUrl: spDataUrl,
                    rawSourceUrl: spRawUrl,
                  });
                }
                setSheetPhotos(restoredPhotos);
                setActiveSheetPhotoId(
                  rec.payload.activeSheetPhotoId || restoredPhotos[0]?.id || null
                );
              } else {
                initializeSingleSheetPhoto(dataUrl);
              }
              setImageBase64(dataUrl);
              setOriginalUploadedImage(dataUrl);
              const matchSize = PASSPORT_SIZES.find((s) => s.id === rec.payload.selectedSizeId);
              if (matchSize) setSelectedSize(matchSize);
              if (rec.payload.customSize) setCustomSize(rec.payload.customSize);
              setCropScale(rec.payload.cropScale || 100);
              setCropRotate(rec.payload.cropRotate || 0);
              setCropX(rec.payload.cropX || 0);
              setCropY(rec.payload.cropY || 0);
              if (rec.payload.backgroundColor) setBackgroundColor(rec.payload.backgroundColor);
              if (rec.payload.nameDateStrip) setNameDateStrip(rec.payload.nameDateStrip);
              if (rec.payload.filters) setFilters(rec.payload.filters);
              setCurrentStep(
                rec.payload.sheetPhotos && rec.payload.sheetPhotos.length > 1 ? "print" : "crop"
              );
              setActiveApp("passport");
            }
          } else if (d.key === "pvc-maker-batch") {
            setPdfViewRequest({ id: Date.now(), tab: "sign" });
            setActiveApp("pdf");
          } else {
            setScannerResumeRequest({ id: Date.now(), key: d.key });
            setActiveApp("id-scan");
          }
          setDismissedRecoveryBar(true);
        }}
        onWipeLocalData={async () => {
          await clearAllWorkspaceDrafts();
          try {
            window.localStorage.removeItem("photopdf_wifi_scanner_ip");
          } catch {
            // ignore storage restrictions
          }
          setSavedDrafts([]);
          setDismissedRecoveryBar(true);
        }}
        onDismiss={() => setDismissedRecoveryBar(true)}
      />

      {/* 2. Main Content Stage (Passport step tabs are now merged directly into the single top Desktop Command Bar) */}

      {/* 3. Main Content Stage */}
      <main
        className={`flex-1 w-full mx-auto flex flex-col ${
          isCompactStudioActive
            ? "max-w-[1440px] px-1.5 sm:px-4 py-1.5 md:py-2 min-h-0 overflow-hidden"
            : activeApp === "home"
            ? "max-w-[1440px] px-4 sm:px-6 py-3 pb-24 md:pb-3"
            : "max-w-7xl px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-6"
        }`}
      >
        <ErrorBoundary
          key={activeApp}
          compact
          toolName={
            activeApp === "pdf"
              ? "PDF Studio"
              : activeApp === "id-scan"
              ? "ID Card & Document Scanner"
              : activeApp === "compress"
              ? "Image Compressor"
              : activeApp === "image-studio"
              ? "AI Image Studio"
              : activeApp === "passport"
              ? "Passport Studio"
              : "Studio Hub"
          }
          onResetToHome={activeApp !== "home" ? () => setActiveApp("home") : undefined}
        >
        {activeApp === "home" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <StudioHomeHub
              onLaunch={handleHomeLaunch}
              onQuickDropImage={(file) => {
                loadImageFile(file);
                setActiveApp("passport");
              }}
              onQuickDropPdf={(file) => {
                setPdfViewRequest(null);
                setIncomingPdfForStudio({ id: Date.now(), file });
                setActiveApp("pdf");
              }}
            />
          </Suspense>
        ) : activeApp === "pdf" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <PdfStudio
              incomingPdf={incomingPdfForStudio}
              onIncomingPdfConsumed={() => setIncomingPdfForStudio(null)}
              incomingCompressPdf={incomingCompressPdf}
              onIncomingCompressConsumed={() => setIncomingCompressPdf(null)}
              requestedView={pdfViewRequest}
            />
          </Suspense>
        ) : activeApp === "id-scan" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <IdCardScannerStudio
              requestedMode={idScanModeRequest}
              resumeDraftRequest={scannerResumeRequest}
              onSendToPdfStudio={(pdfFile) => {
                setPdfViewRequest(null);
                setIncomingPdfForStudio({ id: Date.now(), file: pdfFile });
                setActiveApp("pdf");
              }}
              onSendToPdfCompress={(pdfFile) => {
                setIncomingPdfForStudio(null);
                setPdfViewRequest({ id: Date.now(), tab: "toolkit", tool: "compress" });
                setIncomingCompressPdf({ id: Date.now(), file: pdfFile });
                setActiveApp("pdf");
              }}
            />
          </Suspense>
        ) : activeApp === "compress" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <ImageCompressor
              currentPassportImage={imageBase64}
              onSendToPassport={(dataUrl) => {
                initializeSingleSheetPhoto(dataUrl);
                setImageBase64(dataUrl);
                setOriginalUploadedImage(dataUrl);
                extractMetadataForDataUrl(
                  dataUrl,
                  "compressed-photo.jpg",
                  "Transferred from Image Compress Studio (compressed web output typically omits camera EXIF)."
                );
                resetEditorStates();
                setCurrentStep("crop");
                setActiveApp("passport");
              }}
              onSendToPdf={(pdfFile) => {
                setPdfViewRequest(null);
                setIncomingPdfForStudio({ id: Date.now(), file: pdfFile });
                setActiveApp("pdf");
              }}
            />
          </Suspense>
        ) : activeApp === "image-studio" ? (
          <Suspense fallback={<StudioWorkspaceSkeleton />}>
            <ImageStudio
              currentPassportImage={imageBase64}
              onSendToPassport={(dataUrl) => {
                initializeSingleSheetPhoto(dataUrl);
                setImageBase64(dataUrl);
                setOriginalUploadedImage(dataUrl);
                extractMetadataForDataUrl(
                  dataUrl,
                  "ai-studio-photo.png",
                  "Generated or edited in AI Image Studio (no camera EXIF embedded)."
                );
                resetEditorStates();
                setCurrentStep("crop");
                setActiveApp("passport");
              }}
            />
          </Suspense>
        ) : currentStep === "upload" || !imageBase64 ? (
          /* ==================================== */
          /* STEP 1: PHOTO UPLOAD AND CAMERA CAPTURE */
          /* ==================================== */
          <PassportUploadStage
            selectedSize={selectedSize}
            isDragOverUpload={isDragOverUpload}
            onSelectSize={setSelectedSize}
            onSetDragOver={setIsDragOverUpload}
            onLoadImageFile={loadImageFile}
            onFileChange={handleFileChange}
            onOpenCamera={() => setShowCamera(true)}
          />
        ) : (
          /* ================================================================ */
          /* ZERO-SCROLL FULL-VIEWPORT STUDIO EDITOR (IDENTICAL ACROSS 4 TABS) */
          /* ================================================================ */
          <div className="flex flex-col md:flex-row gap-1.5 md:gap-2.5 lg:gap-3 w-full flex-1 min-h-0 overflow-hidden">
            {/* TOOL SIDEBAR: Left panel on Desktop (md:+); Collapsible Docked Bottom Sheet below live photo on Mobile (< md) */}
            <PassportToolSidebar
              currentStep={currentStep}
              cropViewMode={cropViewMode}
              mobileToolsOpen={mobileToolsOpen}
              onHideMobile={() => setMobileToolsOpen(false)}
              onChangeStep={setCurrentStep}
              onApplyCropAndContinue={() => {
                if (cropViewMode === "mouse-crop") {
                  fullCropStageRef.current?.applyCrop();
                }
                setCurrentStep("bg-clothes");
              }}
              onPrintSheet={() => {
                renderEditorCanvas();
                const dataUrl = getEditorCanvasDataUrl();
                setFinalProcessedImage(dataUrl);
                setCurrentStep("print");
              }}
            >
                {/* TAB 1: CROP & STRAIGHTEN */}
                {currentStep === "crop" && (
                  <CropControlsPanel
                    aiError={aiError}
                    autoEnhance={autoEnhance}
                    cropRotate={cropRotate}
                    cropScale={cropScale}
                    cropViewMode={cropViewMode}
                    cropX={cropX}
                    cropY={cropY}
                    customSize={customSize}
                    enhanceMode={enhanceMode}
                    enhanceStrength={enhanceStrength}
                    faceCenterNotice={faceCenterNotice}
                    fullCropLockAspect={fullCropLockAspect}
                    fullCropRotation90={fullCropRotation90}
                    fullCropStageRef={fullCropStageRef}
                    imageBase64={imageBase64}
                    isAiLoading={isAiLoading}
                    isAutoCenteringFace={isAutoCenteringFace}
                    originalImgRef={originalImgRef}
                    originalUploadedImage={originalUploadedImage}
                    selectedSize={selectedSize}
                    showArGuides={showArGuides}
                    setAutoEnhance={setAutoEnhance}
                    setCropRotate={setCropRotate}
                    setCropScale={setCropScale}
                    setCropViewMode={setCropViewMode}
                    setCropX={setCropX}
                    setCropY={setCropY}
                    setEnhanceMode={setEnhanceMode}
                    setEnhanceStrength={setEnhanceStrength}
                    setFaceCenterNotice={setFaceCenterNotice}
                    setFullCropLockAspect={setFullCropLockAspect}
                    setFullCropRotation90={setFullCropRotation90}
                    setIsAutoCenteringFace={setIsAutoCenteringFace}
                    setShowArGuides={setShowArGuides}
                    revertToOriginalImage={revertToOriginalImage}
                    handleAiStudioEnhance={handleAiStudioEnhance}
                  />
                )}

                {/* TAB 2: SIMPLIFIED & COMPACT BACKGROUND REMOVAL (Zero Scroll + Dropdown Color Palette) */}
                {currentStep === "bg-clothes" && (
                  <BackgroundControlsPanel
                    aiError={aiError}
                    backgroundColor={backgroundColor}
                    bgColorDropdownOpen={bgColorDropdownOpen}
                    bgColorDropdownRef={bgColorDropdownRef}
                    bgMethod={bgMethod}
                    bgTool={bgTool}
                    brushSize={brushSize}
                    edgeDefringe={edgeDefringe}
                    edgeTrimPx={edgeTrimPx}
                    featherAmount={featherAmount}
                    isAiLoading={isAiLoading}
                    isAutoSegmenting={isAutoSegmenting}
                    isBgRemoved={isBgRemoved}
                    lastBgActionRef={lastBgActionRef}
                    lastMagicClickPos={lastMagicClickPos}
                    maskCanvasRef={maskCanvasRef}
                    maskRedoStack={maskRedoStack}
                    maskUndoStack={maskUndoStack}
                    neuralMatteCacheRef={neuralMatteCacheRef}
                    previewMatte={previewMatte}
                    segmentRequestIdRef={segmentRequestIdRef}
                    shieldCanvasRef={shieldCanvasRef}
                    showShieldOverlay={showShieldOverlay}
                    studioShadow={studioShadow}
                    tolerance={tolerance}
                    setActiveApp={setActiveApp}
                    setAiError={setAiError}
                    setBackgroundColor={setBackgroundColor}
                    setBgColorDropdownOpen={setBgColorDropdownOpen}
                    setBgMethod={setBgMethod}
                    setBgTool={setBgTool}
                    setBrushSize={setBrushSize}
                    setCanRedo={setCanRedo}
                    setCanUndo={setCanUndo}
                    setEdgeDefringe={setEdgeDefringe}
                    setEdgeTrimPx={setEdgeTrimPx}
                    setFeatherAmount={setFeatherAmount}
                    setIsAutoSegmenting={setIsAutoSegmenting}
                    setIsBgRemoved={setIsBgRemoved}
                    setShowShieldOverlay={setShowShieldOverlay}
                    setStudioShadow={setStudioShadow}
                    setTolerance={setTolerance}
                    handleAiBackgroundRemove={handleAiBackgroundRemove}
                    renderEditorCanvas={renderEditorCanvas}
                    runAutoProtectSubject={runAutoProtectSubject}
                    runAutoSegmentSubject={runAutoSegmentSubject}
                    runCleanScanBorders={runCleanScanBorders}
                    togglePreviewMatte={togglePreviewMatte}
                  />
                )}

                {/* TAB 3: COMPACT COLOR ADJUST + DOP STRIP */}
                {currentStep === "adjust" && (
                  <AdjustControlsPanel
                    aiError={aiError}
                    autoEnhance={autoEnhance}
                    filters={filters}
                    isAiLoading={isAiLoading}
                    nameDateStrip={nameDateStrip}
                    setAiError={setAiError}
                    setAutoEnhance={setAutoEnhance}
                    setFilters={setFilters}
                    setNameDateStrip={setNameDateStrip}
                    handleAiStudioEnhance={handleAiStudioEnhance}
                  />
                )}
            </PassportToolSidebar>

            {/* RIGHT DOMINANT CANVAS STAGE (Pinned on top on mobile so photo NEVER scrolls out of view) */}
            <div className="order-1 md:order-2 flex-1 min-w-0 min-h-0 h-full flex flex-col">
              {/* Steps 1-3 Interactive Photo Canvas Stage */}
              <PassportCanvasStage
                currentStep={currentStep}
                selectedSize={selectedSize}
                customSize={customSize}
                activeToolHint={activeToolHint}
                imageBase64={imageBase64}
                originalUploadedImage={originalUploadedImage}
                cropViewMode={cropViewMode}
                setCropViewMode={setCropViewMode}
                previewMatte={previewMatte}
                setPreviewMatte={setPreviewMatte}
                togglePreviewMatte={togglePreviewMatte}
                showBeforeAfter={showBeforeAfter}
                setShowBeforeAfter={setShowBeforeAfter}
                compareSplitPct={compareSplitPct}
                setCompareSplitPct={setCompareSplitPct}
                bgMethod={bgMethod}
                bgTool={bgTool}
                brushCursor={brushCursor}
                brushSize={brushSize}
                isAiLoading={isAiLoading}
                aiActionLabel={aiActionLabel}
                isAutoSegmenting={isAutoSegmenting}
                showArGuides={showArGuides}
                setShowArGuides={setShowArGuides}
                backgroundColor={backgroundColor}
                cropScale={cropScale}
                setCropScale={setCropScale}
                cropRotate={cropRotate}
                setCropRotate={setCropRotate}
                fullCropLockAspect={fullCropLockAspect}
                setFullCropLockAspect={setFullCropLockAspect}
                fullCropRotation90={fullCropRotation90}
                setFullCropRotation90={setFullCropRotation90}
                lastFullCropRect={lastFullCropRect}
                setLastFullCropRect={setLastFullCropRect}
                handleApplyFullImageCrop={handleApplyFullImageCrop}
                revertToOriginalImage={revertToOriginalImage}
                handleCanvasMouseDown={handleCanvasMouseDown}
                handleCanvasMouseMove={handleCanvasMouseMove}
                handleCanvasMouseUp={handleCanvasMouseUp}
                handleCanvasTouchStart={handleCanvasTouchStart}
                handleCanvasTouchMove={handleCanvasTouchMove}
                handleCanvasTouchEnd={handleCanvasTouchEnd}
                handlePassportUndo={handlePassportUndo}
                handlePassportRedo={handlePassportRedo}
                canPassportUndo={canPassportUndo}
                canPassportRedo={canPassportRedo}
                resetEditorStates={resetEditorStates}
                renderEditorCanvas={renderEditorCanvas}
                fullCropStageRef={fullCropStageRef}
                editorCanvasRef={editorCanvasRef}
                beforeCanvasRef={beforeCanvasRef}
                originalImgRef={originalImgRef}
                originalUploadedImgRef={originalUploadedImgRef}
              />

              {/* Hidden input for "+ Edit Next" multi-photo studio upload */}
              <input
                ref={addNextPhotoInputRef}
                type="file"
                accept="image/*"
                onChange={handleAddNextPhotoFileChange}
                className="hidden"
              />

              {/* STEP 4: PRINT SET SHEET (Lazy-Loaded Zero-Scroll 2-Column Studio) */}
              {currentStep === "print" && (
                <Suspense
                  fallback={
                    <div className="flex-1 flex items-center justify-center p-10 text-xs font-semibold text-slate-500 dark:text-zinc-400 gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                      <span>Preparing 300 DPI Print Sheet Studio...</span>
                    </div>
                  }
                >
                  <PrintLayoutPreview
                    processedImage={finalProcessedImage || getEditorCanvasDataUrl()}
                    selectedSize={selectedSize}
                    customSize={customSize}
                    sheetSize={sheetSize}
                    customSheetSize={customSheetSize}
                    borderWidthPx={borderWidthPx}
                    borderColor={borderColor}
                    gapMm={gapMm}
                    showCuttingLines={showCuttingLines}
                    filters={filters}
                    cropScale={cropScale}
                    cropRotate={cropRotate}
                    cropX={cropX}
                    cropY={cropY}
                    sheetPhotos={sheetPhotos}
                    activeSheetPhotoId={activeSheetPhotoId}
                    onUpdateSheetPhotos={setSheetPhotos}
                    onSaveCurrentAndAddNext={handleSaveCurrentAndAddNext}
                    onEditSheetPhoto={handleEditSheetPhoto}
                    onRemoveSheetPhoto={handleRemoveSheetPhoto}
                    photoMetadata={uploadedMetadata}
                    onApplyOptimalSize={handleApplyOptimalPrintSize}
                    onBackToFilters={() => setCurrentStep("adjust")}
                    onBackToCrop={() => setCurrentStep("crop")}
                    dopStripEnabled={nameDateStrip.enabled}
                    onRequestEnableDopStrip={() => {
                      const today = new Date();
                      const formattedDate = `${String(today.getDate()).padStart(2, "0")}-${String(
                        today.getMonth() + 1
                      ).padStart(2, "0")}-${today.getFullYear()}`;
                      setNameDateStrip((prev) => ({
                        ...prev,
                        enabled: true,
                        date: prev.date.trim() ? prev.date : formattedDate,
                      }));
                      setCurrentStep("adjust");
                    }}
                    mobileToolsOpen={mobileToolsOpen}
                    onSetMobileToolsOpen={setMobileToolsOpen}
                    onChangeConfig={(updates) => {
                      if (updates.sheetSize) setSheetSize(updates.sheetSize);
                      if (updates.borderWidthPx !== undefined) setBorderWidthPx(updates.borderWidthPx);
                      if (updates.borderColor !== undefined) setBorderColor(updates.borderColor);
                      if (updates.gapMm !== undefined) setGapMm(updates.gapMm);
                      if (updates.showCuttingLines !== undefined) setShowCuttingLines(updates.showCuttingLines);
                      if (updates.customSheetSize) setCustomSheetSize(updates.customSheetSize);
                    }}
                  />
                </Suspense>
              )}
            </div>

            {/* NATIVE MOBILE BOTTOM APP ICON DOCK (Passport steps + tools toggle) */}
            <PassportStepDock
              currentStep={currentStep}
              mobileToolsOpen={mobileToolsOpen}
              onSelectStep={(step) => {
                if (currentStep === step) {
                  setMobileToolsOpen((v) => !v);
                } else {
                  setCurrentStep(step);
                  setMobileToolsOpen(true);
                }
              }}
              onSelectPrint={() => {
                if (currentStep === "print") {
                  setMobileToolsOpen((v) => !v);
                  return;
                }
                renderEditorCanvas();
                const dataUrl = getEditorCanvasDataUrl();
                if (dataUrl) setFinalProcessedImage(dataUrl);
                setCurrentStep("print");
                setMobileToolsOpen(false);
              }}
              onToggleTools={() => setMobileToolsOpen((v) => !v)}
            />
          </div>
        )}
        </ErrorBoundary>
      </main>

      {/* NATIVE MOBILE 5-TAB BOTTOM NAVIGATION DOCK (Home Hub & Passport Upload Screen) */}
      {(activeApp === "home" || (activeApp === "passport" && (currentStep === "upload" || !imageBase64))) && (
        <MobileAppDock
          activeApp={activeApp}
          moreSheetOpen={showMobileMoreSheet}
          onSelectApp={(app) => {
            setShowMobileMoreSheet(false);
            setActiveApp(app);
          }}
          onToggleMore={() => setShowMobileMoreSheet((v) => !v)}
        />
      )}

      {/* SLIDE-UP MOBILE "MORE" SHEET (AI Studio, Compressor, Reprints, Search, Theme & Shortcuts) */}
      <MobileMoreSheet
        open={showMobileMoreSheet}
        onClose={() => setShowMobileMoreSheet(false)}
        onOpenApp={(app) => {
          setShowMobileMoreSheet(false);
          setActiveApp(app);
        }}
        onOpenCommandPalette={() => {
          setShowMobileMoreSheet(false);
          setShowCommandPalette(true);
        }}
        reprints={mobileReprints}
        showReprints={showMobileReprintsList}
        onToggleReprints={() => setShowMobileReprintsList((v) => !v)}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenShortcuts={() => {
          setShowMobileMoreSheet(false);
          setShowShortcutHelp(true);
        }}
      />

      {/* Footer shown only outside active full-viewport studio workbenches */}
      {!isCompactStudioActive && (
        <footer className="hidden md:block bg-white dark:bg-zinc-900 border-t border-slate-200/70 dark:border-zinc-800 py-4 mt-6 text-center text-xs text-slate-500 dark:text-zinc-400">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-1">
            <p className="font-semibold text-slate-600 dark:text-zinc-400">
              Passport Photo Maker · High-Resolution 300 DPI Printing &amp; Secure PDF Suite
            </p>
            <p className="max-w-2xl mx-auto text-[11px] leading-relaxed">
              All facial editing, HD deblurring, background masking, and PDF signing are processed privately on your device.
            </p>
          </div>
        </footer>
      )}

      {/* MODAL: LIVE STUDIO CAMERA CAPTURE */}
      {showCamera && (
        <CameraCapture
          onCapture={(base64) => {
            initializeSingleSheetPhoto(base64);
            setImageBase64(base64);
            setOriginalUploadedImage(base64);
            extractMetadataForDataUrl(
              base64,
              "studio-camera-capture.png",
              "Captured from live studio webcam (no camera EXIF embedded)."
            );
            resetEditorStates();
            setCurrentStep("crop");
          }}
          onClose={() => setShowCamera(false)}
        />
      )}

      {/* MODAL: OPERATOR KEYBOARD SHORTCUTS CHEATSHEET (?) */}
      {showShortcutHelp && (
        <ShortcutHelpModal
          open={showShortcutHelp}
          onClose={() => setShowShortcutHelp(false)}
        />
      )}

      {/* MODAL: DESKTOP QUICK COMMAND PALETTE & TOOL SWITCHER (Ctrl+K) */}
      <CommandPaletteModal
        open={showCommandPalette}
        activeApp={activeApp}
        theme={theme}
        onClose={() => setShowCommandPalette(false)}
        onLaunch={handleHomeLaunch}
        onGoHome={() => setActiveApp("home")}
        onToggleTheme={toggleTheme}
        onOpenShortcuts={() => setShowShortcutHelp(true)}
      />
    </div>
  );
}

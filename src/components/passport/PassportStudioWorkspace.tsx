import { Suspense, lazy } from "react";
import { Loader2 } from "lucide-react";
import { PassportCanvasStage } from "./PassportCanvasStage";
import { QuickReadySidebar } from "./QuickReadySidebar";
import { PassportUploadStage } from "./PassportUploadStage";
import { PassportStepDock } from "../mobile/PassportStepDock";
import { CropControlsPanel } from "./CropControlsPanel";
import { BackgroundControlsPanel } from "./BackgroundControlsPanel";
import { AdjustControlsPanel } from "./AdjustControlsPanel";
import { ErrorBoundary } from "../ErrorBoundary";
import { StudioWorkspaceSkeleton } from "../studio/StudioWorkspaceSkeleton";
import { usePassportStudioController } from "../../hooks/usePassportStudioController";

// Code-split heavy studio workspaces so initial boot stays fast on 4GB/8GB studio PCs
const PdfStudio = lazy(() =>
  import("../PdfStudio").then((m) => ({ default: m.PdfStudio }))
);
const ImageStudio = lazy(() =>
  import("../ImageStudio").then((m) => ({ default: m.ImageStudio }))
);
const ImageCompressor = lazy(() =>
  import("../ImageCompressor").then((m) => ({ default: m.ImageCompressor }))
);
const IdCardScannerStudio = lazy(() =>
  import("../IdCardScannerStudio").then((m) => ({
    default: m.IdCardScannerStudio,
  }))
);
const StudioHomeHub = lazy(() =>
  import("../StudioHomeHub").then((m) => ({ default: m.StudioHomeHub }))
);
const PrintLayoutPreview = lazy(() =>
  import("../PrintLayoutPreview").then((m) => ({
    default: m.PrintLayoutPreview,
  }))
);

type Controller = ReturnType<typeof usePassportStudioController>;

export function PassportStudioWorkspace(props: Controller) {
  const {
    a6LayoutMode,
    activeApp,
    activeSheetPhotoId,
    activeToolHint,
    addNextPhotoInputRef,
    aiActionLabel,
    aiError,
    aiFallbackNotice,
    autoBgRemove,
    autoEnhance,
    autoHdEnhance,
    backgroundColor,
    bgAutoMode,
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
    customSheetPresets,
    customSheetSize,
    customSize,
    cutLineColor,
    cutLineThicknessPx,
    cutLineStyle,
    edgeDefringe,
    edgeTrimPx,
    editingSheetPhotoId,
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
    handleOneClickPrintPreview,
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
    lastBgActionRef,
    lastFullCropRect,
    lastMagicClickPos,
    loadImageFile,
    manualSheetAspectLocked,
    maskCanvasRef,
    maskRedoStack,
    maskUndoStack,
    mobileToolsOpen,
    nameDateStrip,
    neuralMatteCacheRef,
    originalImgRef,
    originalUploadedImage,
    originalUploadedImgRef,
    openPrintPreview,
    pdfViewRequest,
    previewMatte,
    renderEditorCanvas,
    resetEditorStates,
    revertToOriginalImage,
    runAutoProtectSubject,
    runAutoSegmentSubject,
    runCleanScanBorders,
    safeCutMarginMm,
    scannerResumeRequest,
    segmentRequestIdRef,
    selectedSize,
    setA6LayoutMode,
    setActiveApp,
    setAiError,
    setAiFallbackNotice,
    setAutoBgRemove,
    setAutoEnhance,
    setAutoHdEnhance,
    setBackgroundColor,
    setBgAutoMode,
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
    setCustomPhotoPresets,
    setCustomSheetPresets,
    setCustomSheetSize,
    setCutLineColor,
    setCutLineThicknessPx,
    setCutLineStyle,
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
    setManualSheetAspectLocked,
    setMobileToolsOpen,
    setNameDateStrip,
    setOriginalUploadedImage,
    setPdfViewRequest,
    setPreviewMatte,
    setSafeCutMarginMm,
    setSelectedSize,
    setSheetPhotos,
    setSheetSize,
    setShowArGuides,
    setShowBeforeAfter,
    setShowCamera,
    setShowCuttingLines,
    setShowShieldOverlay,
    setStudioShadow,
    setTolerance,
    sheetPhotos,
    sheetSize,
    shieldCanvasRef,
    showArGuides,
    showBeforeAfter,
    showCuttingLines,
    showShieldOverlay,
    studioShadow,
    togglePreviewMatte,
    tolerance,
    uploadedMetadata,
  } = props;

  return (
      <main
        id="studio-main-content"
        tabIndex={-1}
        className={`flex-1 w-full flex flex-col outline-none ${
          isCompactStudioActive
            ? "px-1.5 sm:px-4 lg:px-5 py-1.5 md:py-2 min-h-0 overflow-hidden"
            : activeApp === "home"
            ? "px-4 sm:px-6 lg:px-8 py-3 pb-24 md:pb-3"
            : "px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-6"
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
            {/* STEP 1: CLEAN 2-STEP SIDEBAR · background, auto-cutout, border + collapsed advanced tools */}
            <QuickReadySidebar
              currentStep={currentStep}
              selectedSize={selectedSize}
              customSize={customSize}
              backgroundColor={backgroundColor}
              setBackgroundColor={setBackgroundColor}
              bgAutoMode={bgAutoMode}
              setBgAutoMode={setBgAutoMode}
              autoBgRemove={autoBgRemove}
              setAutoBgRemove={setAutoBgRemove}
              autoHdEnhance={autoHdEnhance}
              setAutoHdEnhance={setAutoHdEnhance}
              borderWidthPx={borderWidthPx}
              setBorderWidthPx={setBorderWidthPx}
              setBorderColor={setBorderColor}
              mobileToolsOpen={mobileToolsOpen}
              onHideMobile={() => setMobileToolsOpen(false)}
              onOneClickPrintPreview={() => {
                setMobileToolsOpen(false);
                void handleOneClickPrintPreview();
              }}
              isEditingSheetPhoto={Boolean(editingSheetPhotoId)}
              isAiLoading={isAiLoading}
              onAdvancedStepChange={(step) => {
                if (step !== "crop" && currentStep === "crop" && cropViewMode === "mouse-crop") {
                  fullCropStageRef.current?.applyCrop();
                }
                setCurrentStep(step);
              }}
              advancedPanels={{
                crop: (
                  <CropControlsPanel
                    aiError={aiError}
                    aiFallbackNotice={aiFallbackNotice}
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
                    setAiError={setAiError}
                    setAiFallbackNotice={setAiFallbackNotice}
                    revertToOriginalImage={revertToOriginalImage}
                    handleAiStudioEnhance={handleAiStudioEnhance}
                  />
                ),
                bg: (
                  <BackgroundControlsPanel
                    aiError={aiError}
                    aiFallbackNotice={aiFallbackNotice}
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
                    setAiFallbackNotice={setAiFallbackNotice}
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
                ),
                adjust: (
                  <AdjustControlsPanel
                    aiError={aiError}
                    aiFallbackNotice={aiFallbackNotice}
                    autoEnhance={autoEnhance}
                    filters={filters}
                    isAiLoading={isAiLoading}
                    nameDateStrip={nameDateStrip}
                    setAiError={setAiError}
                    setAiFallbackNotice={setAiFallbackNotice}
                    setAutoEnhance={setAutoEnhance}
                    setFilters={setFilters}
                    setNameDateStrip={setNameDateStrip}
                    handleAiStudioEnhance={handleAiStudioEnhance}
                  />
                ),
              }}
            />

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
                <ErrorBoundary toolName="Print Sheet Studio">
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
                    a6LayoutMode={a6LayoutMode}
                    safeCutMarginMm={safeCutMarginMm}
                    cutLineColor={cutLineColor}
                    cutLineThicknessPx={cutLineThicknessPx}
                    cutLineStyle={cutLineStyle}
                    customSheetPresets={customSheetPresets}
                    manualSheetAspectLocked={manualSheetAspectLocked}
                    backgroundColor={backgroundColor}
                    onChangeBackgroundColor={setBackgroundColor}
                    bgAutoMode={bgAutoMode}
                    onChangeBgAutoMode={setBgAutoMode}
                    autoHdEnhance={autoHdEnhance}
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
                      if (updates.a6LayoutMode !== undefined) setA6LayoutMode(updates.a6LayoutMode);
                      if (updates.safeCutMarginMm !== undefined) setSafeCutMarginMm(updates.safeCutMarginMm);
                      if (updates.cutLineColor !== undefined) setCutLineColor(updates.cutLineColor);
                      if (updates.cutLineThicknessPx !== undefined) {
                        setCutLineThicknessPx(updates.cutLineThicknessPx);
                      }
                      if (updates.cutLineStyle !== undefined) {
                        setCutLineStyle(updates.cutLineStyle);
                      }
                      if (updates.customSheetPresets) {
                        setCustomSheetPresets(updates.customSheetPresets);
                      }
                      if (updates.manualSheetAspectLocked !== undefined) {
                        setManualSheetAspectLocked(updates.manualSheetAspectLocked);
                      }
                    }}
                  />
                </Suspense>
                </ErrorBoundary>
              )}
            </div>

            {/* NATIVE MOBILE BOTTOM APP ICON DOCK (Passport steps + tools toggle) */}
            <PassportStepDock
              currentStep={currentStep}
              mobileToolsOpen={mobileToolsOpen}
              onSelectStep={() => {
                if (currentStep === "crop") {
                  setMobileToolsOpen((v) => !v);
                } else {
                  setCurrentStep("crop");
                  setMobileToolsOpen(true);
                }
              }}
              onSelectPrint={() => {
                if (currentStep === "print") {
                  setMobileToolsOpen((v) => !v);
                  return;
                }
                void openPrintPreview();
                setMobileToolsOpen(false);
              }}
              onToggleTools={() => setMobileToolsOpen((v) => !v)}
            />
          </div>
        )}
        </ErrorBoundary>
      </main>
  );
}

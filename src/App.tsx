/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from "react";
import { Toast } from "./components/ui/Toast";
import { CameraCapture } from "./components/CameraCapture";
import { ShortcutHelpModal } from "./components/ShortcutHelpModal";
import { CommandPaletteModal } from "./components/CommandPaletteModal";
import { CrashRecoveryBar } from "./components/studio/CrashRecoveryBar";
import { PassportStudioWorkspace } from "./components/passport/PassportStudioWorkspace";
import { StudioHeader } from "./components/StudioHeader";
import { MobileAppDock } from "./components/mobile/MobileAppDock";
import { MobileMoreSheet } from "./components/mobile/MobileMoreSheet";
import { usePassportStudioController } from "./hooks/usePassportStudioController";
import { PASSPORT_SIZES, SHEET_SIZES, type SheetPhotoItem } from "./types";
import {
  type PassportDraftPayload,
} from "./constants/passportStudio";
import { blobToDataUrl } from "./utils/blobMemoryPool";
import {
  loadWorkspaceDraft,
  clearAllWorkspaceDrafts,
  markDraftsDismissed,
} from "./utils/draftStorage";
import {
  OfflineIndicator,
  PWAUpdatePrompt,
} from "./components/PWAInstallButton";

export default function App() {
  const controller = usePassportStudioController();
  const [localWipeNotice, setLocalWipeNotice] = useState(false);
  const wipeNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (wipeNoticeTimerRef.current !== null) {
        window.clearTimeout(wipeNoticeTimerRef.current);
      }
    };
  }, []);
  const {
    a6LayoutMode,
    activeApp,
    activeHistory,
    cropScale,
    currentStep,
    customPhotoPresets,
    customSheetPresets,
    customSize,
    cutLineColor,
    cutLineThicknessPx,
    cutLineStyle,
    dismissedRecoveryBar,
    extractMetadataForDataUrl,
    handleApplyOptimalPrintSize,
    handleHomeLaunch,
    imageBase64,
    initializeSingleSheetPhoto,
    isCompactStudioActive,
    isPassportEditorActive,
    manualPhotoAspectLocked,
    manualSheetAspectLocked,
    mobileReprints,
    openPrintPreview,
    resetAll,
    resetEditorStates,
    safeCutMarginMm,
    savedDrafts,
    selectedSize,
    setA6LayoutMode,
    setActiveApp,
    setActiveSheetPhotoId,
    setAutoHdEnhance,
    setBackgroundColor,
    setBgAutoMode,
    setBorderColor,
    setBorderWidthPx,
    setCropRotate,
    setCropScale,
    setCropX,
    setCropY,
    setCurrentStep,
    setCustomPhotoPresets,
    setCustomSheetPresets,
    setCustomSheetSize,
    setCustomSize,
    setCutLineColor,
    setCutLineThicknessPx,
    setCutLineStyle,
    setDismissedRecoveryBar,
    setFilters,
    setGapMm,
    setImageBase64,
    setManualPhotoAspectLocked,
    setManualSheetAspectLocked,
    setNameDateStrip,
    setOriginalUploadedImage,
    setPdfViewRequest,
    setSafeCutMarginMm,
    setSavedDrafts,
    setScannerResumeRequest,
    setSelectedSize,
    setSheetPhotos,
    setSheetSize,
    setShowCamera,
    setShowCommandPalette,
    setShowCuttingLines,
    setShowMobileMoreSheet,
    setShowMobileReprintsList,
    setShowShortcutHelp,
    setShowToolSwitcherMenu,
    sheetPhotos,
    showCamera,
    showCommandPalette,
    showMobileMoreSheet,
    showMobileReprintsList,
    showShortcutHelp,
    showToolSwitcherMenu,
    theme,
    toggleTheme,
    toolSwitcherRef,
    uploadedMetadata,
  } = controller;

  const visibleRecoveryDrafts = dismissedRecoveryBar
    ? []
    : savedDrafts.filter((d) => {
        if (d.key === "passport" && Boolean(imageBase64)) return false;
        if (activeApp === "home") return true;
        if (d.key === "passport") return activeApp === "passport";
        if (d.key === "pvc-maker-batch") return activeApp === "pdf";
        return activeApp === "id-scan";
      });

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
        customPhotoPresets={customPhotoPresets}
        customSize={customSize}
        isPassportEditorActive={isPassportEditorActive}
        manualPhotoAspectLocked={manualPhotoAspectLocked}
        selectedSize={selectedSize}
        sheetPhotos={sheetPhotos}
        showToolSwitcherMenu={showToolSwitcherMenu}
        theme={theme}
        toolSwitcherRef={toolSwitcherRef}
        uploadedMetadata={uploadedMetadata}
        handleApplyOptimalPrintSize={handleApplyOptimalPrintSize}
        onOpenPrintPreview={openPrintPreview}
        resetAll={resetAll}
        toggleTheme={toggleTheme}
        setActiveApp={setActiveApp}
        setCurrentStep={setCurrentStep}
        setCustomPhotoPresets={setCustomPhotoPresets}
        setCustomSize={setCustomSize}
        setDismissedRecoveryBar={setDismissedRecoveryBar}
        setManualPhotoAspectLocked={setManualPhotoAspectLocked}
        setSavedDrafts={setSavedDrafts}
        setSelectedSize={setSelectedSize}
        setShowCommandPalette={setShowCommandPalette}
        setShowShortcutHelp={setShowShortcutHelp}
        setShowToolSwitcherMenu={setShowToolSwitcherMenu}
      />

      <OfflineIndicator />
      <PWAUpdatePrompt />

      <Toast
        message={localWipeNotice ? "All local drafts & reprints wiped cleanly." : null}
        tone="success"
        durationMs={0}
        onDismiss={() => setLocalWipeNotice(false)}
      />

      {/* Local IndexedDB Crash Recovery Bar (Resume Last Session) */}
      <CrashRecoveryBar
        visibleRecoveryDrafts={visibleRecoveryDrafts}
        onResumeDraft={async (d) => {
          try {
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
                      bgColor: sp.bgColor,
                      bgMode: sp.bgMode,
                      hdTier: sp.hdTier,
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
                if (typeof rec.payload.bgAutoMode === "boolean") {
                  setBgAutoMode(rec.payload.bgAutoMode);
                }
                if (typeof rec.payload.autoHdEnhance === "boolean") {
                  setAutoHdEnhance(rec.payload.autoHdEnhance);
                }
                if (rec.payload.nameDateStrip) setNameDateStrip(rec.payload.nameDateStrip);
                if (rec.payload.filters) setFilters(rec.payload.filters);

                // Restore persisted print-sheet configuration (A6 mode, safe-cut, cut lines, manual sizes)
                const restoredSheet = SHEET_SIZES.find(
                  (s) => s.id === rec.payload.sheetSizeId
                );
                if (restoredSheet) setSheetSize(restoredSheet);
                if (rec.payload.customSheetSize) {
                  setCustomSheetSize(rec.payload.customSheetSize);
                }
                if (typeof rec.payload.borderWidthPx === "number") {
                  setBorderWidthPx(rec.payload.borderWidthPx);
                }
                if (typeof rec.payload.borderColor === "string") {
                  setBorderColor(rec.payload.borderColor);
                }
                if (typeof rec.payload.gapMm === "number") setGapMm(rec.payload.gapMm);
                if (typeof rec.payload.showCuttingLines === "boolean") {
                  setShowCuttingLines(rec.payload.showCuttingLines);
                }
                if (rec.payload.a6LayoutMode) {
                  setA6LayoutMode(rec.payload.a6LayoutMode);
                }
                if (typeof rec.payload.safeCutMarginMm === "number") {
                  setSafeCutMarginMm(rec.payload.safeCutMarginMm);
                }
                if (typeof rec.payload.cutLineColor === "string") {
                  setCutLineColor(rec.payload.cutLineColor);
                }
                if (typeof rec.payload.cutLineThicknessPx === "number") {
                  setCutLineThicknessPx(rec.payload.cutLineThicknessPx);
                }
                if (
                  rec.payload.cutLineStyle === "dotted" ||
                  rec.payload.cutLineStyle === "dashed" ||
                  rec.payload.cutLineStyle === "solid"
                ) {
                  setCutLineStyle(rec.payload.cutLineStyle);
                }
                if (Array.isArray(rec.payload.customPhotoPresets)) {
                  setCustomPhotoPresets(rec.payload.customPhotoPresets);
                }
                if (Array.isArray(rec.payload.customSheetPresets)) {
                  setCustomSheetPresets(rec.payload.customSheetPresets);
                }
                if (typeof rec.payload.manualPhotoAspectLocked === "boolean") {
                  setManualPhotoAspectLocked(rec.payload.manualPhotoAspectLocked);
                }
                if (typeof rec.payload.manualSheetAspectLocked === "boolean") {
                  setManualSheetAspectLocked(rec.payload.manualSheetAspectLocked);
                }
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
          } catch (err) {
            console.error("Failed to resume local draft:", err);
          }
        }}
        onWipeLocalData={async () => {
          try {
            await clearAllWorkspaceDrafts();
          } catch (err) {
            console.error("Failed to wipe local drafts:", err);
            return;
          }
          try {
            window.localStorage.removeItem("photopdf_wifi_scanner_ip");
          } catch {
            // ignore storage restrictions
          }
          setSavedDrafts([]);
          setDismissedRecoveryBar(true);
          setLocalWipeNotice(true);
          if (wipeNoticeTimerRef.current !== null) {
            window.clearTimeout(wipeNoticeTimerRef.current);
          }
          wipeNoticeTimerRef.current = window.setTimeout(() => {
            setLocalWipeNotice(false);
            wipeNoticeTimerRef.current = null;
          }, 3600);
          // The recovery bar (and its trigger button) disappears after a wipe, so move focus
          // to the main workspace instead of letting it fall back to <body>.
          window.requestAnimationFrame(() => {
            document.getElementById("studio-main-content")?.focus({ preventScroll: true });
          });
        }}
        onDismiss={() => {
          markDraftsDismissed(visibleRecoveryDrafts);
          const dismissedKeys = new Set(visibleRecoveryDrafts.map((d) => d.key));
          setSavedDrafts((prev) => prev.filter((d) => !dismissedKeys.has(d.key)));
          setDismissedRecoveryBar(true);
        }}
      />

      {/* 2. Main Content Stage (Passport step tabs are now merged directly into the single top Desktop Command Bar) */}

      {/* 3. Main Content Stage */}
      <PassportStudioWorkspace {...controller} />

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
        <footer className="mt-7 block border-t border-slate-200/70 bg-white py-4 pb-24 text-center text-[11px] font-medium text-slate-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 md:pb-4">
          <div className="w-full px-4 sm:px-6 lg:px-8">
            <p className="leading-relaxed">
              Sunil Xerox Studio • 100% Offline Privacy • All facial editing,
              background masking, and PDF signing are processed locally on your
              device.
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

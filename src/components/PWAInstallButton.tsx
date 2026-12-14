import React, { useEffect, useRef, useState } from "react";
import { Download, Monitor, RefreshCw, WifiOff, X } from "lucide-react";
import { registerSW } from "virtual:pwa-register";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { useOnlineStatus } from "../hooks/useOnlineStatus";

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    if (!showGuide) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowGuide(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showGuide]);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label={isInstallable ? "Install offline studio app" : "How to install offline studio app"}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 font-semibold transition-colors ${
          compact
            ? "h-9 w-9 rounded-full border border-slate-200 bg-slate-50 text-slate-600 hover:border-orange-300 hover:bg-white hover:text-orange-700 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-300 dark:hover:border-orange-700 dark:hover:text-orange-300"
            : "rounded-lg bg-amber-700 px-3 py-1.5 text-xs text-white hover:bg-amber-600"
        }`}
        data-tip={isInstallable ? "Install Offline App" : "How to Install Offline App"}
        data-tip-align="right"
      >
        {isInstallable ? <Download className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
        {!compact && (
          <span>{isInstallable ? "Install App" : isIOS ? "Install iOS" : "Install App"}</span>
        )}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img
                  src="/icon.svg"
                  alt=""
                  width={28}
                  height={28}
                  className="w-7 h-7 rounded-lg shrink-0 object-contain"
                />
                <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                  {isIOS ? "Install on iPhone / iPad" : "Install Offline Studio App"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                <li>Tap the <strong>Share</strong> icon in the Safari toolbar.</li>
                <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                <li>Tap <strong>Add</strong> to launch full-screen offline anytime.</li>
              </ol>
            ) : (
              <div className="space-y-2.5 text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                <p>
                  This studio includes a real offline Service Worker and bundled PDF engine so you can edit photos, generate 300 DPI print sheets, and verify e-Aadhaar PDFs without internet.
                </p>
                <ol className="list-decimal pl-5 space-y-1 bg-slate-50 dark:bg-zinc-950 p-3 rounded-xl border border-slate-200 dark:border-zinc-800">
                  <li>Open in Google Chrome or Microsoft Edge.</li>
                  <li>Click the <strong>Install App</strong> icon in the browser address bar (or menu → <em>Save and Share → Install</em>).</li>
                  <li>Launch directly from your Desktop or Home Screen.</li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2 bg-slate-900 hover:bg-slate-800 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-40 md:bottom-24 left-3 md:left-4 z-50 flex items-center gap-2 rounded-xl bg-slate-900 dark:bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg border border-slate-700 dark:border-amber-500"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline Mode — Local photo &amp; PDF tools active</span>
    </div>
  );
};

export const PWAUpdatePrompt: React.FC = () => {
  const [needRefresh, setNeedRefresh] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          setNeedRefresh(true);
        },
      });
      updateSwRef.current = updateSW;
    } catch {
      // Ignore in environments where service worker registration is unavailable
    }
  }, []);

  // Keep long-running studio sessions fresh: re-check for a deploy every 15
  // minutes, when the tab regains focus, and when the device comes back online.
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    let cancelled = false;
    const checkForUpdate = async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        if (!cancelled && registration) await registration.update();
      } catch {
        // Best effort only — offline or unsupported environments
      }
    };
    const handleVisible = () => {
      if (document.visibilityState === "visible") void checkForUpdate();
    };
    const intervalId = window.setInterval(() => void checkForUpdate(), 15 * 60 * 1000);
    document.addEventListener("visibilitychange", handleVisible);
    window.addEventListener("online", handleVisible);
    void checkForUpdate();
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisible);
      window.removeEventListener("online", handleVisible);
    };
  }, []);

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-40 md:bottom-24 right-3 md:right-4 z-50 flex items-center gap-2.5 rounded-xl bg-slate-900 dark:bg-zinc-900 px-3.5 py-2.5 text-xs text-white shadow-xl border border-slate-700 dark:border-zinc-700"
    >
      <RefreshCw className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <span className="font-semibold">New update ready</span>
      <button
        type="button"
        onClick={() => {
          setNeedRefresh(false);
          updateSwRef.current?.(true);
        }}
        className="px-2.5 py-1 rounded-lg bg-amber-700 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer transition-colors"
      >
        Refresh
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        aria-label="Dismiss update notification"
        className="p-1 rounded-md text-slate-400 hover:text-white cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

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
  const [isUpdating, setIsUpdating] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const lastVersionCheckedRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const swSupported = "serviceWorker" in navigator;
    const hadController = swSupported && Boolean(navigator.serviceWorker.controller);

    const markUpdateAvailable = (newVersionTag?: string) => {
      if (cancelled) return;
      if (newVersionTag && newVersionTag !== lastVersionCheckedRef.current) {
        lastVersionCheckedRef.current = newVersionTag;
        setDismissed(false);
      }
      setNeedRefresh(true);
    };

    const watchRegistration = (reg: ServiceWorkerRegistration | undefined) => {
      if (!reg || cancelled) return;
      if (reg.waiting) {
        markUpdateAvailable("sw-waiting");
      }
      reg.addEventListener("updatefound", () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            markUpdateAvailable("sw-installed");
          }
        });
      });
    };

    if (swSupported) {
      try {
        const updateSW = registerSW({
          immediate: true,
          onNeedRefresh() {
            markUpdateAvailable("sw-need-refresh");
          },
          onRegisteredSW(_swUrl, reg) {
            watchRegistration(reg);
          },
        });
        updateSwRef.current = updateSW;
      } catch {
        // Ignore in environments where service worker registration is unavailable
      }
    }

    const onControllerChange = () => {
      if (hadController) {
        markUpdateAvailable("sw-controllerchange");
      }
    };
    if (swSupported) {
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    }

    const checkForUpdate = async () => {
      if (cancelled || !navigator.onLine) return;
      // 1. Check Service Worker update (cache-busted sw.js via server no-cache)
      if (swSupported) {
        try {
          const registration = await navigator.serviceWorker.getRegistration();
          if (registration) {
            if (registration.waiting) {
              markUpdateAvailable("sw-waiting");
            }
            await registration.update();
            if (!cancelled && registration.waiting) {
              markUpdateAvailable("sw-waiting");
            }
          }
        } catch {
          // Best effort only — offline or unsupported environments
        }
      }

      // 2. Also verify running JS buildId against live /api/version so even an older
      //    skipWaiting SW or cached PWA shell immediately prompts the user to update.
      try {
        const currentBuildId = typeof __APP_BUILD_ID__ === "string" ? __APP_BUILD_ID__ : "dev";
        if (currentBuildId && currentBuildId !== "dev") {
          const res = await fetch("/api/version", { cache: "no-store" });
          if (res.ok) {
            const data = (await res.json()) as { buildId?: string | null };
            if (data?.buildId && data.buildId !== currentBuildId) {
              markUpdateAvailable(data.buildId);
            }
          }
        }
      } catch {
        // Offline or network hiccup — skip silently
      }
    };

    const handleVisible = () => {
      if (document.visibilityState === "visible") void checkForUpdate();
    };
    const handleFocus = () => {
      void checkForUpdate();
    };

    const intervalId = window.setInterval(() => void checkForUpdate(), 3 * 60 * 1000);
    document.addEventListener("visibilitychange", handleVisible);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("online", handleFocus);
    void checkForUpdate();

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisible);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("online", handleFocus);
      if (swSupported) {
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      }
    };
  }, []);

  if (!needRefresh || dismissed) return null;

  const handleApplyUpdate = async () => {
    setIsUpdating(true);
    let reloaded = false;
    const safeReload = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };

    // Fallback reload if controllerchange doesn't fire (e.g. already activated SW)
    const fallbackTimer = window.setTimeout(safeReload, 700);
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg?.waiting) {
          navigator.serviceWorker.addEventListener("controllerchange", safeReload, { once: true });
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
        }
      }
      await updateSwRef.current?.(true);
    } catch {
      window.clearTimeout(fallbackTimer);
      safeReload();
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-update-banner"
      className="fixed top-[64px] right-3 sm:right-5 z-[110] max-w-[calc(100vw-24px)] sm:max-w-sm flex items-center gap-3 rounded-2xl bg-slate-950/95 dark:bg-zinc-900/95 backdrop-blur-md px-4 py-3 text-xs text-white shadow-2xl border-2 border-orange-500/80 ring-4 ring-orange-500/15"
    >
      <div className="w-8 h-8 rounded-xl bg-orange-500/20 border border-orange-400/40 flex items-center justify-center shrink-0">
        <RefreshCw className={`w-4 h-4 text-orange-400 ${isUpdating ? "animate-spin" : ""}`} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-extrabold text-[12.5px] text-white leading-tight">
          New App Update Available
        </div>
        <div className="text-[10.5px] text-slate-300 dark:text-zinc-400 mt-0.5 leading-snug">
          Click Update Now to load the latest tools &amp; fixes.
        </div>
      </div>
      <button
        type="button"
        disabled={isUpdating}
        onClick={() => void handleApplyUpdate()}
        className="px-3 py-1.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-[11px] font-extrabold shadow-sm cursor-pointer transition-colors shrink-0 disabled:opacity-60"
      >
        {isUpdating ? "Updating..." : "Update Now"}
      </button>
      <button
        type="button"
        disabled={isUpdating}
        onClick={() => setDismissed(true)}
        aria-label="Dismiss update notification"
        className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

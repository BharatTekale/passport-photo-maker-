import React, { useEffect, useRef, useState } from "react";
import { Download, RefreshCw, WifiOff, X } from "lucide-react";
import { registerSW } from "virtual:pwa-register";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import { Modal } from "./ui/Modal";

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        setShowGuide(false);
      }
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        data-testid="pwa-install-button"
        aria-label={isInstallable ? "Install offline studio app" : "Install or download offline studio app"}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
          compact
            ? "h-9 w-9 rounded-xl border border-amber-300/80 bg-amber-50 text-amber-800 hover:border-amber-500 hover:bg-amber-100 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-900/50"
            : "h-9 rounded-xl bg-amber-700 px-3 text-xs text-white hover:bg-amber-800 shadow-xs whitespace-nowrap"
        }`}
        data-tip={isInstallable ? "Install Offline App" : "Install / Download App"}
        data-tip-align="right"
      >
        <Download className="w-4 h-4 shrink-0" />
        {!compact && (
          <span>{isInstallable ? "Install App" : isIOS ? "Install iOS" : "Install App"}</span>
        )}
      </button>

      <Modal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        labelledBy="pwa-install-guide-title"
        initialFocus="panel"
        overlayClassName="items-center justify-center bg-black/60 p-4"
        panelClassName="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 shadow-xl space-y-4"
      >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/icon.svg"
                  alt=""
                  width={28}
                  height={28}
                  className="w-7 h-7 rounded-lg shrink-0 object-contain"
                />
                <h2 id="pwa-install-guide-title" className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                  {isIOS ? "Install on iPhone / iPad" : "Install Offline Studio App"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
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
                  <li>Open in Google Chrome or Microsoft Edge (HTTPS required for one-click install).</li>
                  <li><strong>Desktop:</strong> Click the <strong>Install</strong> icon in the address bar (or menu → <em>Save and Share → Install</em>).</li>
                  <li><strong>Android:</strong> Tap the browser <strong>⋮ menu</strong> → <em>Install app</em> or <em>Add to Home screen</em>.</li>
                  <li>Launch directly from your Desktop or Home Screen offline anytime.</li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="min-h-[44px] w-full rounded-xl bg-slate-900 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 dark:bg-amber-700 dark:hover:bg-amber-800 dark:focus-visible:ring-offset-zinc-900"
            >
              Got it
            </button>
      </Modal>
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-40 md:bottom-24 left-3 md:left-4 z-50 flex items-center gap-2 rounded-xl bg-slate-900 dark:bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white shadow-lg border border-slate-700 dark:border-amber-500"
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
  const dismissedVersionRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const swSupported = "serviceWorker" in navigator;
    const hadController = swSupported && Boolean(navigator.serviceWorker.controller);

    const markUpdateAvailable = (newVersionTag?: string) => {
      if (cancelled) return;
      const canonicalTag =
        newVersionTag && !newVersionTag.startsWith("sw-") ? newVersionTag : "sw-update";
      if (canonicalTag !== lastVersionCheckedRef.current) {
        lastVersionCheckedRef.current = canonicalTag;
        if (dismissedVersionRef.current !== canonicalTag) {
          setDismissed(false);
        }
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
    let fallbackTimer: number | null = null;
    const safeReload = () => {
      if (reloaded) return;
      reloaded = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      window.location.reload();
    };

    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg?.waiting) {
          navigator.serviceWorker.addEventListener("controllerchange", safeReload, { once: true });
          fallbackTimer = window.setTimeout(safeReload, 1500);
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
          await updateSwRef.current?.(true);
          return;
        }
        // No waiting worker yet — check for an updated SW before reloading so we
        // don't spin reloading the same old precached index.html.
        if (reg) {
          await reg.update();
          if (reg.waiting) {
            navigator.serviceWorker.addEventListener("controllerchange", safeReload, { once: true });
            fallbackTimer = window.setTimeout(safeReload, 1500);
            reg.waiting.postMessage({ type: "SKIP_WAITING" });
            await updateSwRef.current?.(true);
            return;
          }
          if (reg.installing) {
            await new Promise<void>((resolve) => {
              const inst = reg.installing!;
              const done = () => resolve();
              const waitTimer = window.setTimeout(done, 4000);
              inst.addEventListener("statechange", () => {
                if (inst.state === "installed" || inst.state === "redundant") {
                  window.clearTimeout(waitTimer);
                  resolve();
                }
              });
            });
            const waitingAfterInstall = reg.waiting as ServiceWorker | null;
            if (waitingAfterInstall) {
              navigator.serviceWorker.addEventListener("controllerchange", safeReload, { once: true });
              fallbackTimer = window.setTimeout(safeReload, 1500);
              waitingAfterInstall.postMessage({ type: "SKIP_WAITING" });
              await updateSwRef.current?.(true);
              return;
            }
          }
        }
      }
      await updateSwRef.current?.(true);
      safeReload();
    } catch {
      safeReload();
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-update-banner"
      className="fixed top-[64px] right-3 sm:right-5 z-[110] max-w-[calc(100vw-24px)] sm:max-w-sm flex items-center gap-3 rounded-2xl bg-[#fbbf24] px-4 py-3 text-xs text-slate-950 shadow-2xl border-2 border-amber-600/80 ring-4 ring-amber-300/45"
    >
      <div className="w-8 h-8 rounded-xl bg-slate-950/10 border border-slate-950/20 flex items-center justify-center shrink-0">
        <RefreshCw className={`w-4 h-4 text-slate-950 ${isUpdating ? "animate-spin" : ""}`} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-extrabold text-[12.5px] text-slate-950 leading-tight">
          New App Update Available
        </div>
        <div className="text-[11px] text-slate-800 mt-0.5 leading-snug">
          Click Update Now to load the latest tools &amp; fixes.
        </div>
      </div>
      <button
        type="button"
        disabled={isUpdating}
        onClick={() => void handleApplyUpdate()}
        className="px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 text-white text-[11px] font-extrabold shadow-sm cursor-pointer transition-colors shrink-0 disabled:opacity-60"
      >
        {isUpdating ? "Updating..." : "Update Now"}
      </button>
      <button
        type="button"
        disabled={isUpdating}
        onClick={() => {
          dismissedVersionRef.current = lastVersionCheckedRef.current;
          setDismissed(true);
        }}
        aria-label="Dismiss update notification"
        className="p-1 rounded-lg text-slate-800 hover:text-slate-950 hover:bg-slate-950/10 cursor-pointer shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

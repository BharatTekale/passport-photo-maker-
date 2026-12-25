import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

declare global {
  interface Window {
    __deferredPwaInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

type Listener = () => void;

const listeners = new Set<Listener>();
let sharedPrompt: BeforeInstallPromptEvent | null = null;
let sharedInstalled = false;
let initialized = false;

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function ensureInitialized() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  sharedInstalled = detectStandalone();
  if (window.__deferredPwaInstallPrompt) {
    sharedPrompt = window.__deferredPwaInstallPrompt;
  }

  const handleBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    sharedPrompt = e as BeforeInstallPromptEvent;
    window.__deferredPwaInstallPrompt = sharedPrompt;
    notify();
  };

  const handleEarlyPromptReady = () => {
    if (window.__deferredPwaInstallPrompt) {
      sharedPrompt = window.__deferredPwaInstallPrompt;
      notify();
    }
  };

  const handleAppInstalled = () => {
    sharedInstalled = true;
    sharedPrompt = null;
    window.__deferredPwaInstallPrompt = null;
    notify();
  };

  const mediaQuery = window.matchMedia("(display-mode: standalone)");
  const handleDisplayModeChange = () => {
    sharedInstalled = detectStandalone();
    notify();
  };

  window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  window.addEventListener("studio:pwa-prompt-ready", handleEarlyPromptReady);
  window.addEventListener("appinstalled", handleAppInstalled);
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", handleDisplayModeChange);
  }
}

export function usePWAInstall() {
  const [, setTick] = useState(0);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    ensureInitialized();
    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    const listener = () => setTick((t) => t + 1);
    listeners.add(listener);
    // Sync immediately in case an early prompt was already captured.
    listener();

    return () => {
      listeners.delete(listener);
    };
  }, []);

  const install = async () => {
    const promptEvent = sharedPrompt || window.__deferredPwaInstallPrompt || null;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === "accepted") {
        sharedInstalled = true;
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      // Chromium consumes the deferred prompt event once prompted() regardless of outcome.
      sharedPrompt = null;
      window.__deferredPwaInstallPrompt = null;
      notify();
    }
  };

  return {
    isInstallable: !!(sharedPrompt || (typeof window !== "undefined" && window.__deferredPwaInstallPrompt)),
    isInstalled: sharedInstalled,
    isIOS,
    install,
  };
}

import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

declare global {
  interface Window {
    __deferredPWAInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

let sharedDeferredPrompt: BeforeInstallPromptEvent | null =
  typeof window !== "undefined" ? (window.__deferredPWAInstallPrompt ?? null) : null;
let sharedIsInstalled =
  typeof window !== "undefined"
    ? window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    : false;

const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((listener) => listener());
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e: Event) => {
    e.preventDefault();
    sharedDeferredPrompt = e as BeforeInstallPromptEvent;
    window.__deferredPWAInstallPrompt = sharedDeferredPrompt;
    notifyListeners();
  });

  window.addEventListener("appinstalled", () => {
    sharedIsInstalled = true;
    sharedDeferredPrompt = null;
    window.__deferredPWAInstallPrompt = null;
    notifyListeners();
  });
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => sharedDeferredPrompt ?? (typeof window !== "undefined" ? (window.__deferredPWAInstallPrompt ?? null) : null)
  );
  const [isInstalled, setIsInstalled] = useState(() => sharedIsInstalled);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const syncState = () => {
      const currentPrompt =
        sharedDeferredPrompt ?? (window.__deferredPWAInstallPrompt ?? null);
      sharedDeferredPrompt = currentPrompt;
      setDeferredPrompt(currentPrompt);
      setIsInstalled(sharedIsInstalled);
    };

    listeners.add(syncState);
    syncState();

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    return () => {
      listeners.delete(syncState);
    };
  }, []);

  const install = async () => {
    const promptEvent = sharedDeferredPrompt ?? deferredPrompt ?? window.__deferredPWAInstallPrompt;
    if (!promptEvent) return false;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    sharedDeferredPrompt = null;
    window.__deferredPWAInstallPrompt = null;
    if (outcome === "accepted") {
      sharedIsInstalled = true;
    }
    notifyListeners();
    return outcome === "accepted";
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

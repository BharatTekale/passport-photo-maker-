import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PRINT_BRIDGE_CLIENT_ID,
  PRINT_BRIDGE_CLIENT_HEADER,
  PRINT_BRIDGE_TOKEN_HEADER,
  PRINT_BRIDGE_TOKEN_STORAGE_KEY,
  generateWindowsPrintBridgeBat,
  getOrCreatePrintBridgeToken,
} from "../localPrintBridge";
import { generateWindowsScannerBridgeBat } from "../printerScannerBridge";
import {
  DISMISSED_DRAFTS_STORAGE_KEY,
  clearAllReprintJobs,
  clearAllWorkspaceDrafts,
  clearDismissedDraftRecord,
  listReprintJobs,
  markDraftsDismissed,
} from "../draftStorage";
import {
  AI_IMAGE_TOO_LARGE_MESSAGE,
  MAX_AI_IMAGE_DATA_URL_LENGTH,
  getImageExtensionFromDataUrl,
  getImageMimeFromDataUrl,
  isAiImageDataUrlOversized,
} from "../imageDataUrl";

const memoryStore = new Map<string, string>();
const mockLocalStorage: Storage = {
  get length() {
    return memoryStore.size;
  },
  clear: () => memoryStore.clear(),
  getItem: (k: string) => memoryStore.get(k) ?? null,
  key: (idx: number) => Array.from(memoryStore.keys())[idx] ?? null,
  removeItem: (k: string) => {
    memoryStore.delete(k);
  },
  setItem: (k: string, v: string) => {
    memoryStore.set(k, v);
  },
};

function installFailingIndexedDb(message: string): void {
  const failingIndexedDb = {
    open: () => {
      const req: {
        result: null;
        error: Error;
        onsuccess: null | (() => void);
        onerror: null | (() => void);
        onblocked: null | (() => void);
        onupgradeneeded: null | (() => void);
      } = {
        result: null,
        error: new Error(message),
        onsuccess: null,
        onerror: null,
        onblocked: null,
        onupgradeneeded: null,
      };
      queueMicrotask(() => req.onerror?.());
      return req;
    },
  };
  Object.defineProperty(globalThis, "indexedDB", {
    value: failingIndexedDb,
    configurable: true,
    writable: true,
  });
}

describe("Print & Scanner Bridge security hardening", () => {
  beforeEach(() => {
    memoryStore.clear();
    Object.defineProperty(globalThis, "localStorage", {
      value: mockLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "indexedDB", {
      value: undefined,
      configurable: true,
      writable: true,
    });
  });

  it("generates and persists a per-browser hex pairing token and replaces invalid stored values", () => {
    const first = getOrCreatePrintBridgeToken();
    expect(first).toMatch(/^[a-f0-9]{48}$/);
    expect(memoryStore.get(PRINT_BRIDGE_TOKEN_STORAGE_KEY)).toBe(first);
    expect(getOrCreatePrintBridgeToken()).toBe(first);

    memoryStore.set(PRINT_BRIDGE_TOKEN_STORAGE_KEY, "too-short");
    const regenerated = getOrCreatePrintBridgeToken();
    expect(regenerated).toMatch(/^[a-f0-9]{48}$/);
    expect(regenerated).not.toBe("too-short");
    expect(memoryStore.get(PRINT_BRIDGE_TOKEN_STORAGE_KEY)).toBe(regenerated);
  });

  it("embeds the pairing token, required headers, exact origin allowlist and token enforcement in the bridge script", () => {
    const token = "ab".repeat(24);
    const bat = generateWindowsPrintBridgeBat(token);
    expect(bat).toContain(`$bridgeToken = '${token}'`);
    expect(bat).toContain("https://sunilxerox.onrender.com");
    expect(bat).toContain("X-Print-Bridge-Token");
    expect(bat).toContain("X-Print-Bridge-Client");
    expect(bat).toContain("if ($orig -eq 'https://sunilxerox.onrender.com') { return $true }");
    expect(bat).toContain("$reqToken -ne $bridgeToken");
    // Must use exact equality, never a wildcard/substring match, for the production origin.
    expect(bat).not.toMatch(/-match\s+['"][^'"]*onrender\.com/i);
    expect(bat).not.toContain("*.onrender.com");
    expect(bat).not.toContain("*.run.app");
  });

  it("uses only the exact production origin + loopback in the scanner bridge and drops wildcard app hosts", () => {
    const bat = generateWindowsScannerBridgeBat();
    expect(bat).toContain("https://sunilxerox.onrender.com");
    expect(bat).toContain("if ($orig -eq 'https://sunilxerox.onrender.com') { return $true }");
    expect(bat).not.toContain("*.run.app");
    expect(bat).not.toContain(".run.app");
  });

  it("exposes matching client header constants", () => {
    expect(PRINT_BRIDGE_TOKEN_HEADER).toBe("X-Print-Bridge-Token");
    expect(PRINT_BRIDGE_CLIENT_HEADER).toBe("X-Print-Bridge-Client");
    expect(PRINT_BRIDGE_CLIENT_ID).toBe("sunil-xerox-studio");
  });
});

describe("Storage wipe/delete error semantics", () => {
  beforeEach(() => {
    memoryStore.clear();
    Object.defineProperty(globalThis, "localStorage", {
      value: mockLocalStorage,
      configurable: true,
      writable: true,
    });
    clearDismissedDraftRecord();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "indexedDB", {
      value: undefined,
      configurable: true,
      writable: true,
    });
  });

  it("treats missing IndexedDB as empty storage and succeeds", async () => {
    await expect(clearAllReprintJobs()).resolves.toBeUndefined();
    await expect(listReprintJobs()).resolves.toEqual([]);
    await expect(clearAllWorkspaceDrafts()).resolves.toBeUndefined();
  });

  it("rejects instead of reporting success when reprint store clearing fails", async () => {
    installFailingIndexedDb("reprint clear blocked");
    await expect(clearAllReprintJobs()).rejects.toThrow("reprint clear blocked");
  });

  it("rejects when workspace wipe fails and preserves dismissal markers until deletion succeeds", async () => {
    markDraftsDismissed([
      { key: "passport", label: "Passport", itemCount: 1, updatedAt: 1_700_000_000_000 },
    ]);
    expect(memoryStore.has(DISMISSED_DRAFTS_STORAGE_KEY)).toBe(true);

    installFailingIndexedDb("workspace clear blocked");
    await expect(clearAllWorkspaceDrafts()).rejects.toThrow("workspace clear blocked");
    expect(memoryStore.has(DISMISSED_DRAFTS_STORAGE_KEY)).toBe(true);
  });
});

describe("Image data URL helpers", () => {
  it("derives image MIME and file extensions from data URLs", () => {
    expect(getImageMimeFromDataUrl("data:image/jpeg;base64,abc")).toBe("image/jpeg");
    expect(getImageMimeFromDataUrl("data:image/webp;base64,abc")).toBe("image/webp");
    expect(getImageMimeFromDataUrl("")).toBe("image/png");
    expect(getImageExtensionFromDataUrl("data:image/jpeg;base64,abc")).toBe("jpg");
    expect(getImageExtensionFromDataUrl("data:image/png;base64,abc")).toBe("png");
    expect(getImageExtensionFromDataUrl("data:image/webp;base64,abc")).toBe("webp");
    expect(getImageExtensionFromDataUrl("data:image/avif;base64,abc")).toBe("avif");
    expect(getImageExtensionFromDataUrl("")).toBe("png");
  });

  it("matches the server-side oversized AI payload ceiling", () => {
    expect(isAiImageDataUrlOversized(null)).toBe(false);
    expect(isAiImageDataUrlOversized("x".repeat(MAX_AI_IMAGE_DATA_URL_LENGTH))).toBe(false);
    expect(isAiImageDataUrlOversized("x".repeat(MAX_AI_IMAGE_DATA_URL_LENGTH + 1))).toBe(true);
    expect(AI_IMAGE_TOO_LARGE_MESSAGE).toMatch(/21 MB/i);
  });
});

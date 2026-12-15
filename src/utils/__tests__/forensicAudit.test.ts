import { beforeEach, describe, expect, it } from "vitest";
import { buildAiFallbackNotice, classifyAiFailure } from "../aiFallback";
import { generateWindowsPrintBridgeBat } from "../localPrintBridge";
import {
  MAX_REPRINT_JOBS,
  clearAllWorkspaceDrafts,
  clearDismissedDraftRecord,
  clearWorkspaceDraft,
  filterUndismissedDrafts,
  getDraftWriteToken,
  isDraftWriteTokenValid,
  markDraftsDismissed,
  saveWorkspaceDraft,
  selectReprintIdsToPrune,
  type DraftSummary,
} from "../draftStorage";
import {
  executeWindowsPrintJob,
  resolveDriverMediaType,
  type WindowsPrinterCapabilityOption,
} from "../../../server/windowsPrint";
import {
  DEFAULT_OPENROUTER_IMAGE_MODEL,
  extractOpenRouterImageFromPayload,
  getOpenRouterConfig,
  isSafePublicHttpsImageUrl,
  selectOpenRouterModalities,
} from "../../../server/openRouterImage";
import {
  DEFAULT_CLOUDFLARE_CREATE_MODEL,
  DEFAULT_CLOUDFLARE_EDIT_MODEL,
  extractCloudflareBase64FromJson,
  getCloudflareConfig,
  isCloudflareMultipartModel,
  resolveCloudflareDimensions,
} from "../../../server/cloudflareImage";

describe("Forensic Audit — AI Availability & Smart Offline Fallback", () => {
  it("triggers offline fallback for offline, quota (429), timeout (504), service unavailable (503/500), and network errors", () => {
    expect(classifyAiFailure({ isOffline: true })).toEqual({
      shouldFallback: true,
      reason: "offline",
    });

    expect(classifyAiFailure({ status: 429, message: "Too many AI requests" })).toEqual({
      shouldFallback: true,
      reason: "quota",
    });

    expect(classifyAiFailure({ status: 504, message: "AI request timed out." })).toEqual({
      shouldFallback: true,
      reason: "timeout",
    });

    expect(classifyAiFailure({ status: 503, message: "Gemini API key is not active." })).toEqual({
      shouldFallback: true,
      reason: "unavailable",
    });

    expect(classifyAiFailure({ message: "Failed to fetch" })).toEqual({
      shouldFallback: true,
      reason: "network",
    });
  });

  it("does NOT mask client validation or safety errors (400 / 413 / 422)", () => {
    expect(classifyAiFailure({ status: 400, message: "Prompt must be under 1200 chars" })).toEqual({
      shouldFallback: false,
      reason: "unavailable",
    });

    expect(classifyAiFailure({ status: 413, message: "Payload too large" })).toEqual({
      shouldFallback: false,
      reason: "unavailable",
    });

    expect(classifyAiFailure({ status: 422, message: "Request blocked by safety filter" })).toEqual({
      shouldFallback: false,
      reason: "unavailable",
    });
  });

  it("builds clear user-facing fallback notices for every reason", () => {
    expect(
      classifyAiFailure({
        status: 429,
        code: "BILLING_REQUIRED",
        message: "Billing-enabled Gemini API key required (free-tier quota limit: 0).",
      })
    ).toEqual({
      shouldFallback: true,
      reason: "billing",
    });

    expect(buildAiFallbackNotice("offline", "Instant Offline Auto-BG applied")).toContain(
      "Offline detected"
    );
    expect(buildAiFallbackNotice("billing", "Instant Offline Auto-BG applied")).toContain(
      "Paid Gemini API key required"
    );
    expect(buildAiFallbackNotice("quota", "Instant Offline HD Studio Enhance applied")).toContain(
      "Cloud AI quota busy"
    );
    expect(buildAiFallbackNotice("timeout", "Offline OCR completed automatically")).toContain(
      "Cloud AI timed out"
    );
    expect(buildAiFallbackNotice("network", "Instant Offline Auto-BG applied")).toContain(
      "Network unstable"
    );
    expect(buildAiFallbackNotice("unavailable", "Instant Offline Auto-BG applied")).toContain(
      "Cloud AI unavailable"
    );
  });
});

describe("Forensic Audit — Windows Print Bridge & Media Matching", () => {
  const PVC_CAPABLE_MEDIA: WindowsPrinterCapabilityOption[] = [
    { name: "psk:Plain", displayName: "Plain Paper" },
    { name: "ns0000:PVC_CARD", displayName: "PVC ID Card Tray" },
    { name: "ns0000:GLOSSY_PHOTO", displayName: "Glossy Photo Paper" },
  ];

  const HEAVY_FALLBACK_MEDIA: WindowsPrinterCapabilityOption[] = [
    { name: "psk:Plain", displayName: "Plain Paper" },
    { name: "ns0000:HEAVY_CARDSTOCK", displayName: "Heavyweight Cardstock 220g" },
  ];

  it("resolves PVC / Dragon sheet media type directly or falls back to glossy/heavy card", () => {
    expect(resolveDriverMediaType("PVC Dragon Sheet", PVC_CAPABLE_MEDIA)?.name).toBe(
      "ns0000:PVC_CARD"
    );
    expect(resolveDriverMediaType("pvc", HEAVY_FALLBACK_MEDIA)?.name).toBe(
      "ns0000:HEAVY_CARDSTOCK"
    );
  });

  it("rejects print jobs exceeding the 60-page memory safety ceiling", async () => {
    const pages = Array.from({ length: 61 }, () => ({
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      widthMm: 210,
      heightMm: 297,
    }));
    await expect(
      executeWindowsPrintJob({
        printerName: "Test Printer",
        paperSize: "a4",
        pages,
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "TOO_MANY_PAGES",
    });
  });

  it("embeds horizontal mirror XPS transform in the downloadable Windows Print Bridge script", () => {
    const bat = generateWindowsPrintBridgeBat();
    expect(bat).toContain("mirrorHorizontal");
    expect(bat).toContain("ScaleTransform(-1.0, 1.0)");
  });
});

describe("Forensic Audit — Crash Recovery Cut/Dismiss Persistence & Wipe Race Guards", () => {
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

  beforeEach(() => {
    memoryStore.clear();
    Object.defineProperty(globalThis, "localStorage", {
      value: mockLocalStorage,
      configurable: true,
      writable: true,
    });
    clearDismissedDraftRecord();
  });

  it("persists Cut/Dismiss across app reloads and only re-shows genuinely newer drafts", () => {
    const passportDraft: DraftSummary = {
      key: "passport",
      label: "Passport (India)",
      itemCount: 1,
      updatedAt: 1_700_000_000_000,
    };
    const scannerDraft: DraftSummary = {
      key: "scanner",
      label: "Document Scanner (2 pages)",
      itemCount: 2,
      updatedAt: 1_700_000_001_000,
    };

    expect(filterUndismissedDrafts([passportDraft, scannerDraft])).toHaveLength(2);

    // Operator clicks Cut (X / Dismiss) on both visible drafts
    markDraftsDismissed([passportDraft, scannerDraft]);

    // Simulated reload: exact same IndexedDB summaries are filtered out cleanly
    expect(filterUndismissedDrafts([passportDraft, scannerDraft])).toEqual([]);

    // Later session creates a brand-new Passport draft with a newer timestamp
    const newerPassportDraft: DraftSummary = {
      ...passportDraft,
      updatedAt: 1_700_000_050_000,
    };
    expect(filterUndismissedDrafts([newerPassportDraft, scannerDraft])).toEqual([
      newerPassportDraft,
    ]);
  });

  it("invalidates in-flight autosave write tokens when Wipe Local Data or key clear runs", async () => {
    const passportToken = getDraftWriteToken("passport");
    const scannerToken = getDraftWriteToken("scanner");
    expect(isDraftWriteTokenValid("passport", passportToken)).toBe(true);
    expect(isDraftWriteTokenValid("scanner", scannerToken)).toBe(true);

    // Clearing just "passport" invalidates passport's in-flight write, not scanner's
    await clearWorkspaceDraft("passport");
    expect(isDraftWriteTokenValid("passport", passportToken)).toBe(false);
    expect(isDraftWriteTokenValid("scanner", scannerToken)).toBe(true);

    // Stale write with invalidated token is dropped immediately without resurrecting data
    const staleCommitted = await saveWorkspaceDraft(
      "passport",
      "Passport (India)",
      1,
      { fake: true },
      { writeToken: passportToken }
    );
    expect(staleCommitted).toBe(false);

    // Global Wipe invalidates ALL remaining write tokens and clears dismissed markers
    const freshScannerToken = getDraftWriteToken("scanner");
    markDraftsDismissed([
      { key: "scanner", label: "Scanner", itemCount: 1, updatedAt: 1_700_000_000_000 },
    ]);
    await clearAllWorkspaceDrafts();
    expect(isDraftWriteTokenValid("scanner", freshScannerToken)).toBe(false);
    expect(memoryStore.size).toBe(0);
  });

  it("caps Recent Jobs strictly at 4 docs and prunes the oldest 4th doc whenever a new doc arrives", () => {
    expect(MAX_REPRINT_JOBS).toBe(4);

    // 3 existing docs -> adding a 4th should prune nothing
    const threeDocs = [
      { id: "doc-1", createdAt: 1000 },
      { id: "doc-2", createdAt: 2000 },
      { id: "doc-3", createdAt: 3000 },
    ];
    expect(selectReprintIdsToPrune(threeDocs)).toEqual([]);

    // 4 existing docs -> adding a 5th must permanently prune the oldest ("doc-1")
    const fourDocs = [
      { id: "doc-2", createdAt: 2000 },
      { id: "doc-4", createdAt: 4000 },
      { id: "doc-1", createdAt: 1000 },
      { id: "doc-3", createdAt: 3000 },
    ];
    expect(selectReprintIdsToPrune(fourDocs)).toEqual(["doc-1"]);

    // Legacy 5 existing docs -> adding a new doc prunes both oldest ("doc-1", "doc-2") down to 4 total
    const fiveLegacyDocs = [
      ...fourDocs,
      { id: "doc-5", createdAt: 5000 },
    ];
    expect(selectReprintIdsToPrune(fiveLegacyDocs)).toEqual(["doc-2", "doc-1"]);
  });
});

describe("Forensic Audit — OpenRouter Image Studio Adapter", () => {
  it("resolves OPENROUTER_API_KEY and optional OPENROUTER_IMAGE_MODEL safely", () => {
    expect(getOpenRouterConfig({})).toBeNull();
    expect(getOpenRouterConfig({ OPENROUTER_API_KEY: "MY_OPENROUTER_API_KEY" })).toBeNull();

    expect(
      getOpenRouterConfig({ OPENROUTER_API_KEY: "sk-or-test-key" })
    ).toEqual({
      apiKey: "sk-or-test-key",
      model: DEFAULT_OPENROUTER_IMAGE_MODEL,
      isCustomModel: false,
    });

    expect(
      getOpenRouterConfig({
        OPENROUTER_API_KEY: "sk-or-test-key",
        OPENROUTER_IMAGE_MODEL: "black-forest-labs/flux.2-pro",
      })
    ).toEqual({
      apiKey: "sk-or-test-key",
      model: "black-forest-labs/flux.2-pro",
      isCustomModel: true,
    });

    expect(DEFAULT_OPENROUTER_IMAGE_MODEL).toBe("google/gemini-2.5-flash-image");

    expect(
      getOpenRouterConfig({
        OPENROUTER_API_KEY: "sk-or-test-key",
        OPENROUTER_IMAGE_MODEL: "google/gemini-3.1-flash-lite-image:batch",
      })
    ).toEqual({
      apiKey: "sk-or-test-key",
      model: "google/gemini-2.5-flash-image",
      isCustomModel: false,
    });
  });

  it("selects appropriate modalities per model family and extracts generated image payloads", () => {
    expect(selectOpenRouterModalities("google/gemini-2.5-flash-image")).toEqual(["image", "text"]);
    expect(selectOpenRouterModalities("black-forest-labs/flux.2-pro")).toEqual(["image"]);

    const extracted = extractOpenRouterImageFromPayload({
      choices: [
        {
          message: {
            content: "Studio headshot ready.",
            images: [
              {
                type: "image_url",
                image_url: { url: "data:image/png;base64,iVBORw0KGgo=" },
              },
            ],
          },
        },
      ],
    });
    expect(extracted).toEqual({
      imageUrl: "data:image/png;base64,iVBORw0KGgo=",
      text: "Studio headshot ready.",
    });
  });

  it("blocks private, loopback, IP-literal, and non-HTTPS image URLs", () => {
    expect(isSafePublicHttpsImageUrl("https://cdn.openrouter.ai/images/out.png")).toBe(true);
    expect(isSafePublicHttpsImageUrl("http://cdn.openrouter.ai/images/out.png")).toBe(false);
    expect(isSafePublicHttpsImageUrl("https://localhost/image.png")).toBe(false);
    expect(isSafePublicHttpsImageUrl("https://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isSafePublicHttpsImageUrl("https://127.0.0.1/out.png")).toBe(false);
    expect(isSafePublicHttpsImageUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("Forensic Audit — Cloudflare Workers AI Image Studio Adapter", () => {
  it("validates CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN and blocks malformed account IDs", () => {
    expect(getCloudflareConfig({})).toBeNull();
    expect(
      getCloudflareConfig({
        CLOUDFLARE_ACCOUNT_ID: "../evil/path",
        CLOUDFLARE_API_TOKEN: "cf-token-123",
      })
    ).toBeNull();

    const validAccountId = "0123456789abcdef0123456789abcdef";
    expect(
      getCloudflareConfig({
        CLOUDFLARE_ACCOUNT_ID: validAccountId,
        CLOUDFLARE_API_TOKEN: "cf-token-abc",
      })
    ).toEqual({
      accountId: validAccountId,
      apiToken: "cf-token-abc",
      createModel: DEFAULT_CLOUDFLARE_CREATE_MODEL,
      editModel: DEFAULT_CLOUDFLARE_EDIT_MODEL,
      isCustomCreateModel: false,
      isCustomEditModel: false,
    });
  });

  it("maps aspect ratios to valid FLUX multiples of 64 and extracts base64 responses", () => {
    const portrait = resolveCloudflareDimensions("3:4", "1K");
    expect(portrait.width % 64).toBe(0);
    expect(portrait.height % 64).toBe(0);
    expect(portrait.width).toBe(768);
    expect(portrait.height).toBe(1024);

    const wide = resolveCloudflareDimensions("16:9", "4K");
    expect(wide.width).toBe(1024);
    expect(wide.height).toBe(576);
    expect(wide.schnellSteps).toBe(8);

    expect(isCloudflareMultipartModel("@cf/black-forest-labs/flux-2-klein-4b")).toBe(true);
    expect(isCloudflareMultipartModel("@cf/black-forest-labs/flux-1-schnell")).toBe(false);

    expect(
      extractCloudflareBase64FromJson({
        success: true,
        result: { image: "/9j/4AAQSkZJRg==" },
      })
    ).toBe("/9j/4AAQSkZJRg==");
  });
});

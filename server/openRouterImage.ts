/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dedicated OpenRouter image generation & editing adapter scoped exclusively
 * to AI Image Studio (/api/gemini/image-studio).
 */

export const OPENROUTER_CHAT_COMPLETIONS_URL =
  "https://openrouter.ai/api/v1/chat/completions";

export const DEFAULT_OPENROUTER_IMAGE_MODEL = "google/gemini-2.5-flash-image";
export const FALLBACK_OPENROUTER_IMAGE_MODEL = "google/gemini-3.1-flash-image";
export const OPENROUTER_FALLBACK_IMAGE_MODELS = [
  DEFAULT_OPENROUTER_IMAGE_MODEL,
  "google/gemini-3.1-flash-lite-image",
  FALLBACK_OPENROUTER_IMAGE_MODEL,
] as const;

import dns from "node:dns/promises";
import net from "node:net";

const MAX_REMOTE_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB ceiling
const MODEL_SLUG_RE = /^[a-zA-Z0-9._:/-]{2,120}$/;

const IMAGE_ONLY_MODEL_PREFIXES = [
  "black-forest-labs/",
  "bytedance-seed/",
  "sourceful/",
  "stabilityai/",
];

export interface OpenRouterConfig {
  apiKey: string;
  model: string;
  isCustomModel: boolean;
}

export class OpenRouterImageError extends Error {
  status: number;
  code?: string;
  upstreamStatus?: number;

  constructor(message: string, status: number, options?: { code?: string; upstreamStatus?: number }) {
    super(message);
    this.name = "OpenRouterImageError";
    this.status = status;
    this.code = options?.code;
    this.upstreamStatus = options?.upstreamStatus;
  }
}

export function normalizeOpenRouterModelSlug(rawModel: string): string {
  const unquoted = rawModel.trim().replace(/^["']+|["']+$/g, "").trim();
  // OpenRouter `:batch` variants are asynchronous batch-only endpoints and cannot serve real-time chat/completions
  if (/:batch$/i.test(unquoted)) {
    return "";
  }
  return unquoted;
}

export function getOpenRouterConfig(
  env: Record<string, string | undefined> = process.env
): OpenRouterConfig | null {
  const rawKey = (env.OPENROUTER_API_KEY || "").trim().replace(/^["']+|["']+$/g, "");
  if (
    !rawKey ||
    rawKey === "MY_OPENROUTER_API_KEY" ||
    rawKey === "YOUR_OPENROUTER_API_KEY"
  ) {
    return null;
  }

  const normalizedModel = normalizeOpenRouterModelSlug(env.OPENROUTER_IMAGE_MODEL || "");
  const isCustomModel = normalizedModel.length > 0 && MODEL_SLUG_RE.test(normalizedModel);
  return {
    apiKey: rawKey,
    model: isCustomModel ? normalizedModel : DEFAULT_OPENROUTER_IMAGE_MODEL,
    isCustomModel,
  };
}

export function selectOpenRouterModalities(model: string): Array<"image" | "text"> {
  const lower = model.toLowerCase();
  if (IMAGE_ONLY_MODEL_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return ["image"];
  }
  return ["image", "text"];
}

export function isSafePublicHttpsImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;

    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || !host.includes(".")) return false;
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".arpa")
    ) {
      return false;
    }
    // Reject raw IPv4 or IPv6 literals to block loopback / private / link-local metadata ranges
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function extractOpenRouterImageFromPayload(payload: unknown): {
  imageUrl: string | null;
  text: string | null;
} {
  if (!payload || typeof payload !== "object") {
    return { imageUrl: null, text: null };
  }
  const root = payload as Record<string, unknown>;
  let imageUrl: string | null = null;
  let text: string | null = null;

  const choices = Array.isArray(root.choices) ? root.choices : [];
  const firstChoice =
    choices.length > 0 && typeof choices[0] === "object" && choices[0] !== null
      ? (choices[0] as Record<string, unknown>)
      : null;
  const message =
    firstChoice && typeof firstChoice.message === "object" && firstChoice.message !== null
      ? (firstChoice.message as Record<string, unknown>)
      : null;

  if (message) {
    // 1. Standard OpenRouter multimodal image output: choices[0].message.images[]
    if (Array.isArray(message.images)) {
      for (const item of message.images) {
        if (typeof item === "string" && item.trim()) {
          imageUrl = item.trim();
          break;
        }
        if (item && typeof item === "object") {
          const obj = item as Record<string, unknown>;
          const nested =
            obj.image_url && typeof obj.image_url === "object"
              ? (obj.image_url as Record<string, unknown>).url
              : obj.imageUrl && typeof obj.imageUrl === "object"
              ? (obj.imageUrl as Record<string, unknown>).url
              : obj.url;
          if (typeof nested === "string" && nested.trim()) {
            imageUrl = nested.trim();
            break;
          }
          if (typeof obj.b64_json === "string" && obj.b64_json.trim()) {
            imageUrl = `data:image/png;base64,${obj.b64_json.trim()}`;
            break;
          }
        }
      }
    }

    // 2. Content field: string or array of parts
    if (typeof message.content === "string") {
      const contentStr = message.content.trim();
      if (!imageUrl) {
        const inlineMatch = contentStr.match(
          /data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+/i
        );
        if (inlineMatch) {
          imageUrl = inlineMatch[0].replace(/\s+/g, "");
        }
      }
      if (contentStr && !/data:image\/(?:png|jpeg|jpg|webp);base64,/i.test(contentStr)) {
        text = contentStr;
      }
    } else if (Array.isArray(message.content)) {
      const textParts: string[] = [];
      for (const part of message.content) {
        if (!part || typeof part !== "object") continue;
        const p = part as Record<string, unknown>;
        if (!imageUrl) {
          const nestedUrl =
            p.image_url && typeof p.image_url === "object"
              ? (p.image_url as Record<string, unknown>).url
              : typeof p.url === "string"
              ? p.url
              : undefined;
          if (typeof nestedUrl === "string" && nestedUrl.trim()) {
            imageUrl = nestedUrl.trim();
          } else if (
            p.inline_data &&
            typeof p.inline_data === "object" &&
            typeof (p.inline_data as Record<string, unknown>).data === "string"
          ) {
            const inline = p.inline_data as Record<string, unknown>;
            const mime =
              typeof inline.mime_type === "string" ? inline.mime_type : "image/png";
            imageUrl = `data:${mime};base64,${String(inline.data)}`;
          }
        }
        if (typeof p.text === "string" && p.text.trim()) {
          textParts.push(p.text.trim());
        }
      }
      if (textParts.length > 0) {
        text = textParts.join("\n");
      }
    }
  }

  // 3. Fallback for OpenAI Images API-shaped responses ({ data: [{ b64_json | url }] })
  if (!imageUrl && Array.isArray(root.data) && root.data.length > 0) {
    const first = root.data[0];
    if (first && typeof first === "object") {
      const item = first as Record<string, unknown>;
      if (typeof item.b64_json === "string" && item.b64_json.trim()) {
        imageUrl = `data:image/png;base64,${item.b64_json.trim()}`;
      } else if (typeof item.url === "string" && item.url.trim()) {
        imageUrl = item.url.trim();
      }
    }
  }

  return { imageUrl, text };
}

function extractUpstreamErrorMessage(payload: unknown, rawText: string): string {
  if (payload && typeof payload === "object") {
    const root = payload as Record<string, unknown>;
    if (root.error && typeof root.error === "object") {
      const errObj = root.error as Record<string, unknown>;
      if (typeof errObj.message === "string" && errObj.message.trim()) {
        return errObj.message.trim();
      }
    }
    if (typeof root.error === "string" && root.error.trim()) {
      return root.error.trim();
    }
    if (typeof root.message === "string" && root.message.trim()) {
      return root.message.trim();
    }
  }
  return rawText.trim().slice(0, 260);
}

function mapOpenRouterHttpError(status: number, upstreamMsg: string, model: string): OpenRouterImageError {
  const lower = upstreamMsg.toLowerCase();
  if (status === 401 || status === 403) {
    return new OpenRouterImageError(
      "OpenRouter API key is invalid or unauthorized. Please check OPENROUTER_API_KEY in Settings > Secrets.",
      503,
      { code: "INVALID_API_KEY", upstreamStatus: status }
    );
  }
  if (status === 402 || lower.includes("insufficient credits") || lower.includes("more credits")) {
    return new OpenRouterImageError(
      "OpenRouter account needs credits to generate images. Please add credits to your OpenRouter account, or use our instant offline Passport & Scanner tools.",
      402,
      { code: "BILLING_REQUIRED", upstreamStatus: status }
    );
  }
  if (status === 429 || lower.includes("rate limit") || lower.includes("quota")) {
    return new OpenRouterImageError(
      "OpenRouter rate limit reached right now. Please wait a few seconds and tap Retry.",
      429,
      { upstreamStatus: status }
    );
  }
  if (
    status === 422 ||
    lower.includes("moderation") ||
    lower.includes("safety") ||
    lower.includes("flagged") ||
    lower.includes("content policy")
  ) {
    return new OpenRouterImageError(
      "The prompt or image was blocked by safety filters. Please try a different image or prompt.",
      422,
      { upstreamStatus: status }
    );
  }
  if (status === 404 || lower.includes("no endpoints found") || lower.includes("not a valid model")) {
    return new OpenRouterImageError(
      `OpenRouter model "${model}" is currently unavailable. Update OPENROUTER_IMAGE_MODEL in Settings > Secrets or leave it blank to use the default model.`,
      502,
      { upstreamStatus: status }
    );
  }
  if (status === 408 || status === 504) {
    return new OpenRouterImageError(
      "OpenRouter image generation timed out. Please tap Retry.",
      504,
      { upstreamStatus: status }
    );
  }
  return new OpenRouterImageError(
    "OpenRouter image generation could not be completed right now. Please try again shortly.",
    status >= 500 ? 503 : 502,
    { upstreamStatus: status }
  );
}

function isPublicIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return false;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && parts[2] === 100) return false;
    if (a === 203 && b === 0 && parts[2] === 113) return false;
    if (a >= 224) return false;
    return true;
  }
  if (family === 6) {
    if (ip === "::" || ip === "::1") return false;
    if (ip.startsWith("::ffff:")) return isPublicIpAddress(ip.slice(7));
    if (ip.startsWith("fc") || ip.startsWith("fd")) return false;
    if (
      ip.startsWith("fe8") ||
      ip.startsWith("fe9") ||
      ip.startsWith("fea") ||
      ip.startsWith("feb")
    ) {
      return false;
    }
    if (ip.startsWith("ff")) return false;
    if (ip.startsWith("2001:db8:")) return false;
    return true;
  }
  return false;
}

async function resolvesOnlyToPublicIps(rawUrl: string): Promise<boolean> {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (records.length === 0) return false;
    return records.every((rec) => isPublicIpAddress(rec.address));
  } catch {
    return false;
  }
}

async function readResponseBytesWithCap(resp: Response, maxBytes: number): Promise<Buffer | null> {
  const contentLen = Number(resp.headers.get("content-length") || "0");
  if (Number.isFinite(contentLen) && contentLen > maxBytes) return null;
  if (!resp.body) {
    const buf = Buffer.from(await resp.arrayBuffer());
    return buf.length <= maxBytes ? buf : null;
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

async function normalizeGeneratedImage(
  imageUrl: string,
  detectMagicMime: (base64Data: string) => string | null,
  timeoutMs: number
): Promise<string | null> {
  const trimmed = imageUrl.trim();
  const dataUriMatch = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (dataUriMatch) {
    const cleanBase64 = dataUriMatch[2].replace(/\s+/g, "");
    if (cleanBase64.length > Math.ceil((MAX_REMOTE_IMAGE_BYTES * 4) / 3) + 16) return null;
    const detectedMime = detectMagicMime(cleanBase64);
    if (!detectedMime) return null;
    return `data:${detectedMime};base64,${cleanBase64}`;
  }

  if (isSafePublicHttpsImageUrl(trimmed)) {
    if (!(await resolvesOnlyToPublicIps(trimmed))) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 20_000));
    try {
      const resp = await fetch(trimmed, {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      const buf = await readResponseBytesWithCap(resp, MAX_REMOTE_IMAGE_BYTES);
      if (!buf || buf.length < 12) return null;
      const cleanBase64 = buf.toString("base64");
      const detectedMime = detectMagicMime(cleanBase64);
      if (!detectedMime) return null;
      return `data:${detectedMime};base64,${cleanBase64}`;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

export interface GenerateOpenRouterImageParams {
  config: OpenRouterConfig;
  prompt: string;
  sourceImage?: { mimeType: string; base64Data: string } | null;
  aspectRatio: string;
  imageSize: "1K" | "2K" | "4K";
  timeoutMs: number;
  siteUrl?: string;
  detectMagicMime: (base64Data: string) => string | null;
}

export async function generateImageViaOpenRouter(
  params: GenerateOpenRouterImageParams
): Promise<{ image: string | null; text: string | null; model: string }> {
  const {
    config,
    prompt,
    sourceImage,
    aspectRatio,
    imageSize,
    timeoutMs,
    siteUrl,
    detectMagicMime,
  } = params;

  const attemptRequest = async (
    model: string,
    modalities: Array<"image" | "text">,
    includeImageConfig: boolean
  ): Promise<{ ok: true; payload: unknown } | { ok: false; status: number; message: string }> => {
    const content = sourceImage
      ? [
          {
            type: "image_url",
            image_url: {
              url: `data:${sourceImage.mimeType};base64,${sourceImage.base64Data}`,
            },
          },
          { type: "text", text: prompt },
        ]
      : prompt;

    const body: Record<string, unknown> = {
      model,
      modalities,
      messages: [{ role: "user", content }],
    };
    if (includeImageConfig) {
      body.image_config = {
        aspect_ratio: aspectRatio,
        image_size: imageSize,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(OPENROUTER_CHAT_COMPLETIONS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": siteUrl || "https://sunil-xerox-studio.local",
          "X-Title": "Sunil Xerox Studio",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const rawText = await response.text();
      let payload: unknown = null;
      try {
        payload = rawText ? JSON.parse(rawText) : null;
      } catch {
        payload = null;
      }

      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          message: extractUpstreamErrorMessage(payload, rawText),
        };
      }
      return { ok: true, payload };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new OpenRouterImageError(
          "OpenRouter image generation timed out. Please tap Retry.",
          504
        );
      }
      throw new OpenRouterImageError(
        "Unable to reach OpenRouter right now. Please check your connection and tap Retry.",
        503
      );
    } finally {
      clearTimeout(timer);
    }
  };

  const candidateModels = Array.from(
    new Set<string>([config.model, ...OPENROUTER_FALLBACK_IMAGE_MODELS])
  );
  let modelIndex = 0;
  let activeModel = candidateModels[modelIndex];
  let activeModalities = selectOpenRouterModalities(activeModel);
  let includeImageConfig = true;
  let transientRetried = false;
  const maxAttempts = candidateModels.length + 4;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const result = await attemptRequest(activeModel, activeModalities, includeImageConfig);
    if (result.ok) {
      const { imageUrl, text } = extractOpenRouterImageFromPayload(result.payload);
      const normalizedImage = imageUrl
        ? await normalizeGeneratedImage(imageUrl, detectMagicMime, timeoutMs)
        : null;
      return {
        image: normalizedImage,
        text,
        model: activeModel,
      };
    }

    const lowerMsg = result.message.toLowerCase();

    // Compatibility retry 1: image-only model rejected ["image", "text"]
    if (
      result.status === 400 &&
      activeModalities.length > 1 &&
      lowerMsg.includes("modalit")
    ) {
      activeModalities = ["image"];
      continue;
    }

    // Compatibility retry 2: provider rejected image_config field
    if (
      result.status === 400 &&
      includeImageConfig &&
      (lowerMsg.includes("image_config") || lowerMsg.includes("image_size"))
    ) {
      includeImageConfig = false;
      continue;
    }

    // Compatibility retry 3: active model has no live endpoints (e.g. deprecated/batch slug) -> advance fallback queue
    if (
      (result.status === 404 ||
        lowerMsg.includes("no endpoints found") ||
        lowerMsg.includes("not a valid model")) &&
      modelIndex + 1 < candidateModels.length
    ) {
      modelIndex += 1;
      activeModel = candidateModels[modelIndex];
      activeModalities = selectOpenRouterModalities(activeModel);
      includeImageConfig = true;
      continue;
    }

    // Transient server error retry once
    if (
      (result.status === 500 || result.status === 502 || result.status === 503) &&
      !transientRetried
    ) {
      transientRetried = true;
      await new Promise((r) => setTimeout(r, 700));
      continue;
    }

    throw mapOpenRouterHttpError(result.status, result.message, activeModel);
  }

  throw new OpenRouterImageError(
    "OpenRouter image generation could not be completed right now. Please try again.",
    503
  );
}

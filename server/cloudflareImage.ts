/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dedicated Cloudflare Workers AI FLUX adapter scoped exclusively to
 * AI Image Studio (/api/gemini/image-studio).
 *
 * Free tier: 10,000 Neurons/day (resets at 00:00 UTC), no credit card required.
 * - Create Image: @cf/black-forest-labs/flux-2-klein-4b -> fallback @cf/black-forest-labs/flux-1-schnell
 * - Edit Photo:   @cf/black-forest-labs/flux-2-klein-4b -> fallback @cf/black-forest-labs/flux-2-dev
 */

export const CLOUDFLARE_API_BASE_URL = "https://api.cloudflare.com/client/v4/accounts";

export const DEFAULT_CLOUDFLARE_CREATE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
export const FALLBACK_CLOUDFLARE_CREATE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
export const DEFAULT_CLOUDFLARE_EDIT_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
export const FALLBACK_CLOUDFLARE_EDIT_MODEL = "@cf/black-forest-labs/flux-2-dev";

const ACCOUNT_ID_RE = /^[a-zA-Z0-9_-]{16,64}$/;
const CF_MODEL_SLUG_RE = /^@cf\/[a-z0-9._/-]{2,100}$/i;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export interface CloudflareImageConfig {
  accountId: string;
  apiToken: string;
  createModel: string;
  editModel: string;
  isCustomCreateModel: boolean;
  isCustomEditModel: boolean;
}

export class CloudflareImageError extends Error {
  status: number;
  code?: string;
  upstreamStatus?: number;
  isQuotaExhausted: boolean;
  canFallbackToSecondary: boolean;

  constructor(
    message: string,
    status: number,
    options?: {
      code?: string;
      upstreamStatus?: number;
      isQuotaExhausted?: boolean;
      canFallbackToSecondary?: boolean;
    }
  ) {
    super(message);
    this.name = "CloudflareImageError";
    this.status = status;
    this.code = options?.code;
    this.upstreamStatus = options?.upstreamStatus;
    this.isQuotaExhausted = Boolean(options?.isQuotaExhausted);
    this.canFallbackToSecondary = Boolean(options?.canFallbackToSecondary);
  }
}

function unquote(value?: string): string {
  return (value || "").trim().replace(/^["']+|["']+$/g, "").trim();
}

export function getCloudflareConfig(
  env: Record<string, string | undefined> = process.env
): CloudflareImageConfig | null {
  const accountId = unquote(env.CLOUDFLARE_ACCOUNT_ID);
  const apiToken = unquote(env.CLOUDFLARE_API_TOKEN);

  if (
    !accountId ||
    !apiToken ||
    accountId === "MY_CLOUDFLARE_ACCOUNT_ID" ||
    apiToken === "MY_CLOUDFLARE_API_TOKEN" ||
    !ACCOUNT_ID_RE.test(accountId)
  ) {
    return null;
  }

  const rawCreateModel = unquote(env.CLOUDFLARE_IMAGE_MODEL);
  const rawEditModel = unquote(env.CLOUDFLARE_EDIT_MODEL);
  const isCustomCreateModel =
    rawCreateModel.length > 0 &&
    !rawCreateModel.includes("..") &&
    CF_MODEL_SLUG_RE.test(rawCreateModel);
  const isCustomEditModel =
    rawEditModel.length > 0 &&
    !rawEditModel.includes("..") &&
    CF_MODEL_SLUG_RE.test(rawEditModel);

  return {
    accountId,
    apiToken,
    createModel: isCustomCreateModel ? rawCreateModel : DEFAULT_CLOUDFLARE_CREATE_MODEL,
    editModel: isCustomEditModel ? rawEditModel : DEFAULT_CLOUDFLARE_EDIT_MODEL,
    isCustomCreateModel,
    isCustomEditModel,
  };
}

/**
 * Maps UI aspect ratios to Cloudflare FLUX dimensions (multiples of 64, capped at 1024px
 * to preserve daily 10,000 free Neurons and stay strictly within model bounds).
 */
export function resolveCloudflareDimensions(
  aspectRatio: string,
  imageSize: "1K" | "2K" | "4K"
): { width: number; height: number; kleinSteps: number; schnellSteps: number; devSteps: number } {
  let width = 768;
  let height = 1024;
  switch (aspectRatio) {
    case "1:1":
      width = 1024;
      height = 1024;
      break;
    case "3:4":
      width = 768;
      height = 1024;
      break;
    case "4:3":
      width = 1024;
      height = 768;
      break;
    case "9:16":
      width = 576;
      height = 1024;
      break;
    case "16:9":
      width = 1024;
      height = 576;
      break;
    case "1:4":
    case "1:8":
      width = 512;
      height = 1024;
      break;
    case "4:1":
    case "8:1":
      width = 1024;
      height = 512;
      break;
    default:
      width = 768;
      height = 1024;
      break;
  }

  // Quality tiers map cleanly to step count while preserving daily free Neurons
  const kleinSteps = imageSize === "4K" ? 6 : imageSize === "2K" ? 5 : 4;
  const schnellSteps = imageSize === "4K" ? 8 : imageSize === "2K" ? 6 : 4;
  const devSteps = imageSize === "4K" ? 25 : imageSize === "2K" ? 20 : 16;

  return { width, height, kleinSteps, schnellSteps, devSteps };
}

export function isCloudflareMultipartModel(model: string): boolean {
  const lower = model.toLowerCase();
  return lower.includes("flux-2-");
}

function extractCloudflareErrorMessage(payload: unknown, rawText: string): string {
  if (payload && typeof payload === "object") {
    const root = payload as Record<string, unknown>;
    if (Array.isArray(root.errors) && root.errors.length > 0) {
      const messages = root.errors
        .map((e) => {
          if (typeof e === "string") return e;
          if (e && typeof e === "object" && "message" in e) {
            return String((e as { message?: unknown }).message || "");
          }
          return "";
        })
        .filter(Boolean);
      if (messages.length > 0) return messages.join("; ");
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

function isQuotaError(status: number, msg: string): boolean {
  const lower = msg.toLowerCase();
  if (status === 429) return true;
  return (
    lower.includes("neuron") ||
    lower.includes("daily free") ||
    lower.includes("quota") ||
    lower.includes("rate limit") ||
    lower.includes("limit exceeded") ||
    lower.includes("usage limit") ||
    lower.includes("4006")
  );
}

function mapCloudflareHttpError(status: number, upstreamMsg: string, model: string): CloudflareImageError {
  const lower = upstreamMsg.toLowerCase();
  if (status === 401 || status === 403 || lower.includes("authentication error") || lower.includes("invalid token")) {
    return new CloudflareImageError(
      "Cloudflare Workers AI token or Account ID is invalid (needs Workers AI Read permission). Check CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Settings > Secrets.",
      503,
      { code: "INVALID_API_KEY", upstreamStatus: status, canFallbackToSecondary: false }
    );
  }
  if (isQuotaError(status, upstreamMsg)) {
    return new CloudflareImageError(
      "Today's free Cloudflare Workers AI quota (10,000 Neurons/day) is used up — it resets automatically at 00:00 UTC. You can continue immediately with our offline Passport Studio tools.",
      429,
      {
        code: "DAILY_QUOTA_EXCEEDED",
        upstreamStatus: status,
        isQuotaExhausted: true,
        canFallbackToSecondary: true,
      }
    );
  }
  if (
    status === 422 ||
    lower.includes("nsfw") ||
    lower.includes("safety") ||
    lower.includes("flagged") ||
    lower.includes("content policy")
  ) {
    return new CloudflareImageError(
      "The prompt or image was blocked by safety filters. Please try a different image or prompt.",
      422,
      { upstreamStatus: status, canFallbackToSecondary: false }
    );
  }
  if (status === 404 || lower.includes("no such model") || lower.includes("not found")) {
    return new CloudflareImageError(
      `Cloudflare Workers AI model "${model}" is currently unavailable. Leave CLOUDFLARE_IMAGE_MODEL blank to use the default FLUX model.`,
      502,
      { upstreamStatus: status, canFallbackToSecondary: true }
    );
  }
  if (status === 408 || status === 504) {
    return new CloudflareImageError(
      "Cloudflare Workers AI timed out. Please tap Retry.",
      504,
      { upstreamStatus: status, canFallbackToSecondary: true }
    );
  }
  return new CloudflareImageError(
    "Cloudflare Workers AI could not generate the image right now. Please tap Retry in a moment.",
    status >= 500 ? 503 : 502,
    { upstreamStatus: status, canFallbackToSecondary: true }
  );
}

export function extractCloudflareBase64FromJson(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const result =
    root.result && typeof root.result === "object"
      ? (root.result as Record<string, unknown>)
      : root;

  const rawImage = typeof result.image === "string" ? result.image.trim() : "";
  if (!rawImage) return null;

  const dataUriMatch = rawImage.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/);
  if (dataUriMatch) {
    return dataUriMatch[1].replace(/\s+/g, "");
  }
  return rawImage.replace(/\s+/g, "");
}

export interface GenerateCloudflareImageParams {
  config: CloudflareImageConfig;
  prompt: string;
  sourceImage?: { mimeType: string; base64Data: string } | null;
  aspectRatio: string;
  imageSize: "1K" | "2K" | "4K";
  timeoutMs: number;
  detectMagicMime: (base64Data: string) => string | null;
}

export async function generateImageViaCloudflare(
  params: GenerateCloudflareImageParams
): Promise<{ image: string | null; model: string }> {
  const {
    config,
    prompt,
    sourceImage,
    aspectRatio,
    imageSize,
    timeoutMs,
    detectMagicMime,
  } = params;

  const isEdit = Boolean(sourceImage);
  const dims = resolveCloudflareDimensions(aspectRatio, imageSize);

  const candidateModels = isEdit
    ? Array.from(
        new Set<string>([
          config.editModel,
          DEFAULT_CLOUDFLARE_EDIT_MODEL,
          FALLBACK_CLOUDFLARE_EDIT_MODEL,
        ])
      )
    : Array.from(
        new Set<string>([
          config.createModel,
          DEFAULT_CLOUDFLARE_CREATE_MODEL,
          FALLBACK_CLOUDFLARE_CREATE_MODEL,
        ])
      );

  const attemptModel = async (
    model: string
  ): Promise<
    | { ok: true; image: string | null }
    | { ok: false; status: number; message: string }
  > => {
    const endpoint = `${CLOUDFLARE_API_BASE_URL}/${encodeURIComponent(config.accountId)}/ai/run/${model}`;
    const useMultipart = isEdit || isCloudflareMultipartModel(model);

    let fetchBody: BodyInit;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.apiToken}`,
    };

    if (useMultipart) {
      const form = new FormData();
      form.append("prompt", prompt);
      form.append("width", String(dims.width));
      form.append("height", String(dims.height));
      const steps = model.toLowerCase().includes("flux-2-dev")
        ? dims.devSteps
        : dims.kleinSteps;
      form.append("steps", String(steps));
      if (sourceImage) {
        const bytes = Buffer.from(sourceImage.base64Data, "base64");
        const ext =
          sourceImage.mimeType === "image/png"
            ? "png"
            : sourceImage.mimeType === "image/webp"
            ? "webp"
            : "jpg";
        const blob = new Blob([bytes], { type: sourceImage.mimeType });
        form.append("input_image_0", blob, `source.${ext}`);
      }
      fetchBody = form;
    } else {
      headers["Content-Type"] = "application/json";
      fetchBody = JSON.stringify({
        prompt,
        steps: dims.schnellSteps,
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: fetchBody,
        signal: controller.signal,
      });

      const contentType = (response.headers.get("content-type") || "").toLowerCase();

      if (!response.ok) {
        const rawText = await response.text();
        let errPayload: unknown = null;
        try {
          errPayload = rawText ? JSON.parse(rawText) : null;
        } catch {
          errPayload = null;
        }
        return {
          ok: false,
          status: response.status,
          message: extractCloudflareErrorMessage(errPayload, rawText),
        };
      }

      // Some Cloudflare Workers AI image models return raw image bytes directly
      if (contentType.startsWith("image/")) {
        const buf = Buffer.from(await response.arrayBuffer());
        if (buf.length < 12 || buf.length > MAX_IMAGE_BYTES) {
          return { ok: true, image: null };
        }
        const b64 = buf.toString("base64");
        const detectedMime = detectMagicMime(b64);
        if (!detectedMime) return { ok: true, image: null };
        return { ok: true, image: `data:${detectedMime};base64,${b64}` };
      }

      // Standard Cloudflare Workers AI JSON envelope: { success: true, result: { image: "<base64>" } }
      const rawText = await response.text();
      let payload: unknown = null;
      try {
        payload = rawText ? JSON.parse(rawText) : null;
      } catch {
        payload = null;
      }

      if (
        payload &&
        typeof payload === "object" &&
        "success" in payload &&
        (payload as { success?: unknown }).success === false
      ) {
        return {
          ok: false,
          status: 502,
          message: extractCloudflareErrorMessage(payload, rawText),
        };
      }

      const b64 = extractCloudflareBase64FromJson(payload);
      if (!b64) {
        return { ok: true, image: null };
      }
      const detectedMime = detectMagicMime(b64);
      if (!detectedMime) {
        return { ok: true, image: null };
      }
      return { ok: true, image: `data:${detectedMime};base64,${b64}` };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new CloudflareImageError(
          "Cloudflare Workers AI timed out. Please tap Retry.",
          504,
          { canFallbackToSecondary: true }
        );
      }
      throw new CloudflareImageError(
        "Unable to reach Cloudflare Workers AI right now. Please check your connection and tap Retry.",
        503,
        { canFallbackToSecondary: true }
      );
    } finally {
      clearTimeout(timer);
    }
  };

  let modelIndex = 0;
  let transientRetried = false;
  const maxAttempts = candidateModels.length + 2;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const activeModel = candidateModels[modelIndex];
    const result = await attemptModel(activeModel);
    if (result.ok) {
      if (result.image) {
        return { image: result.image, model: activeModel };
      }
      if (modelIndex + 1 < candidateModels.length) {
        modelIndex += 1;
        continue;
      }
      return { image: null, model: activeModel };
    }

    const lowerMsg = result.message.toLowerCase();

    // If active model is unavailable or incompatible with request format, try next Cloudflare FLUX model
    if (
      (result.status === 404 ||
        result.status === 400 ||
        lowerMsg.includes("no such model") ||
        lowerMsg.includes("not found")) &&
      !isQuotaError(result.status, result.message) &&
      modelIndex + 1 < candidateModels.length
    ) {
      modelIndex += 1;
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

    throw mapCloudflareHttpError(result.status, result.message, activeModel);
  }

  throw new CloudflareImageError(
    "Cloudflare Workers AI could not complete the request right now. Please try again.",
    503,
    { canFallbackToSecondary: true }
  );
}

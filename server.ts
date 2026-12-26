/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express, { Request, Response, NextFunction } from "express";
import type { OutgoingHttpHeader, OutgoingHttpHeaders } from "http";
import crypto from "crypto";
import fs from "fs";
import http from "http";
import path from "path";
import zlib from "zlib";
import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import type { ViteDevServer } from "vite";
import dotenv from "dotenv";
import {
  PrintBridgeError,
  executeWindowsPrintJob,
  getWindowsPrinters,
  openWindowsPrinterProperties,
} from "./server/windowsPrint";
import {
  OpenRouterImageError,
  generateImageViaOpenRouter,
  getOpenRouterConfig,
} from "./server/openRouterImage";
import {
  CloudflareImageError,
  generateImageViaCloudflare,
  getCloudflareConfig,
} from "./server/cloudflareImage";

// Load environment variables
dotenv.config();

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
const PORT = Number(process.env.PORT) || 3000;

const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const MAX_PROMPT_LENGTH = 1500;
const MAX_COLOR_LABEL_LENGTH = 120;
const MAX_BASE64_LENGTH = 28 * 1024 * 1024; // ~21 MB decoded image ceiling
const UPSTREAM_AI_TIMEOUT_MS = 45_000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5-minute sliding window
const RATE_LIMIT_MAX_REQUESTS = 25;

// Explicit types for the streaming-compression shim that patches ServerResponse.
type Chunk = string | Buffer | Uint8Array;
type WriteCallback = (error?: Error | null) => void;
type EndCallback = () => void;
type EncodingOrCallback = BufferEncoding | WriteCallback;
type OriginalWrite = (
  chunk: Chunk,
  encodingOrCb?: EncodingOrCallback,
  cb?: WriteCallback
) => boolean;
type OriginalEnd = (
  chunk?: Chunk | EndCallback,
  encodingOrCb?: EncodingOrCallback,
  cb?: EndCallback
) => Response;
type OriginalEndVoid = (
  chunk?: Chunk | EndCallback,
  encodingOrCb?: EncodingOrCallback,
  cb?: EndCallback
) => void;
type OriginalWriteHead = (statusCode: number, headers?: OutgoingHttpHeaders) => Response;

// Lightweight in-memory per-IP rate limiter for AI endpoints
const aiRateLimitMap = new Map<string, number[]>();

function pruneRateLimitMap(now: number): void {
  for (const [key, timestamps] of aiRateLimitMap.entries()) {
    const fresh = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
    if (fresh.length === 0) aiRateLimitMap.delete(key);
    else aiRateLimitMap.set(key, fresh);
  }
}

// Periodic background cleanup so stale IP records are evicted even under steady low traffic
setInterval(() => {
  const now = Date.now();
  if (aiRateLimitMap.size > 0) {
    pruneRateLimitMap(now);
  }
  if (clientErrorRateLimitMap.size > 0) {
    for (const [key, timestamps] of clientErrorRateLimitMap.entries()) {
      const fresh = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) clientErrorRateLimitMap.delete(key);
      else clientErrorRateLimitMap.set(key, fresh);
    }
  }
}, RATE_LIMIT_WINDOW_MS).unref();

function aiRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  const rawIp = req.ip || req.socket.remoteAddress || "unknown";

  if (aiRateLimitMap.size > 500) {
    pruneRateLimitMap(now);
  }

  const recent = (aiRateLimitMap.get(rawIp) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    res.setHeader("Retry-After", String(retryAfterSec));
    res.status(429).json({
      error: `Too many AI requests in a short period. Please wait ${retryAfterSec}s or use our instant offline studio tools.`,
    });
    return;
  }

  recent.push(now);
  aiRateLimitMap.set(rawIp, recent);
  next();
}

const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:text\/|application\/(?:javascript|x-javascript|json|wasm|manifest\+json|xml)|image\/svg\+xml)/i;

// Zero-dependency streaming Brotli/Gzip compression for JS, CSS, JSON, SVG, and WASM payloads
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.method !== "GET" && req.method !== "POST") {
    next();
    return;
  }
  if (req.headers.range) {
    next();
    return;
  }

  const acceptEncoding = String(req.headers["accept-encoding"] || "").toLowerCase();
  const encoding: "br" | "gzip" | null = acceptEncoding.includes("br")
    ? "br"
    : acceptEncoding.includes("gzip")
    ? "gzip"
    : null;

  if (!encoding) {
    next();
    return;
  }

  const origWrite = res.write.bind(res) as OriginalWrite;
  const origEnd = res.end.bind(res) as OriginalEnd;
  const origWriteHead = res.writeHead.bind(res) as OriginalWriteHead;

  let compressor: zlib.BrotliCompress | zlib.Gzip | null = null;
  let compressionDecided = false;

  const decideCompression = (): boolean => {
    if (compressionDecided) return compressor !== null;
    compressionDecided = true;

    const status = res.statusCode;
    if (status < 200 || status >= 300 || status === 204) return false;
    if (res.getHeader("Content-Encoding")) return false;

    const contentType = String(res.getHeader("Content-Type") || "");
    if (!COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) return false;

    const rawLength = res.getHeader("Content-Length");
    if (rawLength !== undefined && Number(rawLength) < 1024) return false;

    res.removeHeader("Content-Length");
    res.setHeader("Content-Encoding", encoding);
    const existingVary = String(res.getHeader("Vary") || "");
    if (!existingVary.toLowerCase().includes("accept-encoding")) {
      res.setHeader("Vary", existingVary ? `${existingVary}, Accept-Encoding` : "Accept-Encoding");
    }

    compressor =
      encoding === "br"
        ? zlib.createBrotliCompress({
            params: {
              [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
            },
          })
        : zlib.createGzip({ level: 6 });

    compressor.on("data", (chunk: Buffer) => {
      if (!res.writableEnded && !res.destroyed) {
        origWrite(chunk);
      }
    });
    compressor.on("drain", () => {
      if (!res.writableEnded && !res.destroyed) {
        res.emit("drain");
      }
    });
    compressor.on("end", () => {
      if (!res.writableEnded && !res.destroyed) {
        origEnd();
      }
    });
    compressor.on("error", () => {
      if (!res.writableEnded && !res.destroyed) origEnd();
    });
    res.once("close", () => {
      if (compressor && !compressor.destroyed) {
        compressor.destroy();
      }
    });

    return true;
  };

  const patchedWriteHead = (
    statusCode: number,
    reasonOrHeaders?: string | OutgoingHttpHeaders,
    maybeHeaders?: OutgoingHttpHeaders
  ): Response => {
    res.statusCode = statusCode;
    const headersObj: OutgoingHttpHeaders | null =
      typeof reasonOrHeaders === "object" && reasonOrHeaders !== null
        ? reasonOrHeaders
        : typeof maybeHeaders === "object" && maybeHeaders !== null
        ? maybeHeaders
        : null;
    if (headersObj) {
      for (const [k, v] of Object.entries(headersObj)) {
        if (v !== undefined) res.setHeader(k, v as OutgoingHttpHeader);
      }
    }
    decideCompression();
    return origWriteHead(statusCode);
  };
  res.writeHead = patchedWriteHead as typeof res.writeHead;

  const patchedWrite = (
    chunk: Chunk,
    encodingOrCb?: EncodingOrCallback,
    cb?: WriteCallback
  ): boolean => {
    if (decideCompression() && compressor) {
      const writeCompressed = compressor.write.bind(compressor) as OriginalWrite;
      return writeCompressed(chunk, encodingOrCb, cb);
    }
    return origWrite(chunk, encodingOrCb, cb);
  };
  res.write = patchedWrite as typeof res.write;

  const patchedEnd = (
    chunk?: Chunk | EndCallback,
    encodingOrCb?: EncodingOrCallback,
    cb?: EndCallback
  ): Response => {
    if (!compressionDecided && chunk !== undefined && typeof chunk !== "function") {
      const byteLen = Buffer.isBuffer(chunk)
        ? chunk.length
        : ArrayBuffer.isView(chunk)
        ? chunk.byteLength
        : Buffer.byteLength(String(chunk));
      if (byteLen < 1024 && !res.getHeader("Content-Length")) {
        compressionDecided = true;
        return origEnd(chunk, encodingOrCb, cb);
      }
    }
    if (decideCompression() && compressor) {
      const endCompressed = compressor.end.bind(compressor) as OriginalEndVoid;
      if (typeof chunk === "function") {
        endCompressed(chunk);
      } else {
        endCompressed(chunk, encodingOrCb, cb);
      }
      return res;
    }
    return origEnd(chunk, encodingOrCb, cb);
  };
  res.end = patchedEnd as typeof res.end;

  next();
});

// Forward-compatible API versioning: map /api/v1/* seamlessly to /api/* handlers
app.use((req: Request, _res: Response, next: NextFunction) => {
  if (req.url === "/api/v1" || req.url.startsWith("/api/v1/") || req.url.startsWith("/api/v1?")) {
    req.url = req.url.replace(/^\/api\/v1(?=[/?]|$)/, "/api");
  }
  next();
});

// Baseline response security headers (iframe-compatible) & lightweight structured API request telemetry
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  // Content-Security-Policy: everything is same-origin except the pinned CDNs used for
  // MediaPipe WASM/model, Tesseract OCR data and Google Fonts. `unsafe-inline` is required by
  // the theme bootstrap + JSON-LD block in index.html and by React inline styles.
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net https://unpkg.com",
      "worker-src 'self' blob: https://cdn.jsdelivr.net https://unpkg.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
      "img-src 'self' data: blob:",
      "media-src 'self' blob: data:",
      // Chrome rejects bracketed IPv6 literals in CSP host-sources, so loopback is covered by
      // 127.0.0.1 and localhost (which resolves to ::1 where applicable).
      "connect-src 'self' blob: data: http://127.0.0.1:* http://localhost:* https://cdn.jsdelivr.net https://unpkg.com https://storage.googleapis.com https://tessdata.projectnaptha.com https://fonts.googleapis.com https://fonts.gstatic.com",
      "frame-src 'self' blob: data:",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ")
  );
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (req.path === "/api" || req.path.startsWith("/api/")) {
    const requestId = crypto.randomBytes(6).toString("hex");
    const startedAt = process.hrtime.bigint();
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("X-API-Version", "1");
    res.setHeader("Cache-Control", "no-store");
    res.once("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      console.log(
        JSON.stringify({
          level: res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
          event: "api_request",
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Math.round(durationMs * 10) / 10,
        })
      );
    });
  }
  next();
});

// Client error reports: low-volume, per-IP throttled, with a strict payload ceiling.
// Mounted before the 30 MB image parser so a bad report can never allocate that much.
const clientErrorRateLimitMap = new Map<string, number[]>();
const CLIENT_ERROR_MAX_PER_WINDOW = 10;

const CLIENT_ERROR_TYPES = new Set(["error", "unhandledrejection", "boundary"]);

function clipClientErrorText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function clientErrorThrottle(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  const ip = req.ip || req.socket.remoteAddress || "unknown";

  if (clientErrorRateLimitMap.size > 500) {
    for (const [key, timestamps] of clientErrorRateLimitMap.entries()) {
      const fresh = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) clientErrorRateLimitMap.delete(key);
      else clientErrorRateLimitMap.set(key, fresh);
    }
  }

  const recent = (clientErrorRateLimitMap.get(ip) || []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= CLIENT_ERROR_MAX_PER_WINDOW) {
    // Silently accept so a spamming client cannot probe the limit.
    res.status(204).end();
    return;
  }
  recent.push(now);
  clientErrorRateLimitMap.set(ip, recent);
  next();
}

app.post(
  "/api/client-error",
  clientErrorThrottle,
  express.json({ limit: "16kb" }),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const message = clipClientErrorText(body.message, 500);
    if (!message) {
      res.status(400).json({ error: "Client error report requires a message." });
      return;
    }

    const type = CLIENT_ERROR_TYPES.has(String(body.type)) ? String(body.type) : "error";
    const line = Number(body.line);
    const column = Number(body.column);
    const entry: Record<string, unknown> = {
      level: "error",
      event: "client_error",
      type,
      message,
      path: clipClientErrorText(body.path, 200) || "/",
    };
    const source = clipClientErrorText(body.source, 200);
    if (source) entry.source = source;
    if (Number.isFinite(line) && line >= 0) entry.line = Math.trunc(line);
    if (Number.isFinite(column) && column >= 0) entry.column = Math.trunc(column);
    const stack = clipClientErrorText(body.stack, 2000);
    if (stack) entry.stack = stack;

    console.log(JSON.stringify(entry));
    res.status(204).end();
  }
);

// Oversized/invalid telemetry bodies must not reuse the image-specific message.
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (req.path === "/api/client-error") {
    const type =
      typeof err === "object" && err !== null && "type" in err
        ? (err as { type?: unknown }).type
        : undefined;
    if (type === "entity.too.large") {
      res.status(413).json({ error: "Client error report is too large." });
    } else {
      res.status(400).json({ error: "Invalid client error report." });
    }
    return;
  }
  next(err);
});

// Apply per-IP rate limiting BEFORE parsing 30 MB image bodies on AI routes.
// Scope the 30 MB JSON parser strictly to upload routes so unrelated endpoints
// cannot be forced to buffer 30 MB payloads.
const largeJsonParser = express.json({ limit: "30mb" });
const largeUrlEncodedParser = express.urlencoded({ limit: "30mb", extended: true });
const defaultJsonParser = express.json({ limit: "64kb" });
const defaultUrlEncodedParser = express.urlencoded({ limit: "64kb", extended: true });

app.use("/api/gemini", aiRateLimiter, largeJsonParser, largeUrlEncodedParser);
app.use("/api/print/execute", largeJsonParser, largeUrlEncodedParser);
app.use(defaultJsonParser);
app.use(defaultUrlEncodedParser);

// Return clean JSON errors for malformed JSON or oversized image payloads
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  const errType =
    typeof err === "object" && err !== null && "type" in err
      ? (err as { type?: unknown }).type
      : undefined;
  if (errType === "entity.too.large") {
    res.status(413).json({ error: "Image payload is too large (max 30MB). Please upload a smaller image." });
    return;
  }
  if (err instanceof SyntaxError && "body" in err) {
    res.status(400).json({ error: "Invalid JSON request body." });
    return;
  }
  next(err);
});

// Shared lazy-initialized Gemini client utility
let aiClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getGeminiClient(): GoogleGenAI {
  const paidOrSelectedKey =
    process.env.API_KEY && process.env.API_KEY !== "MY_GEMINI_API_KEY"
      ? process.env.API_KEY
      : undefined;
  const fallbackKey =
    process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY"
      ? process.env.GEMINI_API_KEY
      : undefined;
  const apiKey = paidOrSelectedKey || fallbackKey;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured in Settings > Secrets. Please select an API key to use AI studio features."
    );
  }

  if (!aiClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return aiClient;
}

function detectImageMagicMime(base64Data: string): string | null {
  try {
    const headerBuf = Buffer.from(base64Data.slice(0, 32), "base64");
    if (headerBuf.length < 12) return null;
    // JPEG: FF D8 FF
    if (headerBuf[0] === 0xff && headerBuf[1] === 0xd8 && headerBuf[2] === 0xff) {
      return "image/jpeg";
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      headerBuf[0] === 0x89 &&
      headerBuf[1] === 0x50 &&
      headerBuf[2] === 0x4e &&
      headerBuf[3] === 0x47
    ) {
      return "image/png";
    }
    // WEBP: RIFF....WEBP
    if (
      headerBuf[0] === 0x52 &&
      headerBuf[1] === 0x49 &&
      headerBuf[2] === 0x46 &&
      headerBuf[3] === 0x46 &&
      headerBuf[8] === 0x57 &&
      headerBuf[9] === 0x45 &&
      headerBuf[10] === 0x42 &&
      headerBuf[11] === 0x50
    ) {
      return "image/webp";
    }
    return null;
  } catch {
    return null;
  }
}

function isBase64ImagePayloadOversized(image: unknown): boolean {
  return typeof image === "string" && image.length > MAX_BASE64_LENGTH;
}

function sendImageTooLargeError(res: Response): void {
  res.status(413).json({
    error:
      "Image is too large (maximum about 21 MB after decoding). Compress or resize the image and try again.",
    code: "IMAGE_TOO_LARGE",
  });
}

function parseBase64Image(image: string): { mimeType: string; base64Data: string } | null {
  if (typeof image !== "string" || image.length === 0 || image.length > MAX_BASE64_LENGTH) {
    return null;
  }

  const trimmed = image.trim();
  const dataUriMatch = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (dataUriMatch) {
    const rawMime = dataUriMatch[1].toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(rawMime)) {
      return null;
    }
    const cleanBase64 = dataUriMatch[2].replace(/\s+/g, "");
    const detectedMime = detectImageMagicMime(cleanBase64);
    if (!detectedMime) return null;
    return {
      mimeType: detectedMime,
      base64Data: cleanBase64,
    };
  }

  // Raw base64 payload fallback (validated strictly for base64 alphabet + magic bytes)
  if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
    const cleanBase64 = trimmed.replace(/\s+/g, "");
    const detectedMime = detectImageMagicMime(cleanBase64);
    if (!detectedMime) return null;
    return {
      mimeType: detectedMime,
      base64Data: cleanBase64,
    };
  }

  return null;
}

function sanitizeTextInput(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, maxLength);
}

function normalizeAspectRatio(
  aspectRatio?: string
): "1:1" | "3:4" | "4:3" | "9:16" | "16:9" | "1:4" | "1:8" | "4:1" | "8:1" {
  if (
    aspectRatio === "1:1" ||
    aspectRatio === "3:4" ||
    aspectRatio === "4:3" ||
    aspectRatio === "9:16" ||
    aspectRatio === "16:9" ||
    aspectRatio === "1:4" ||
    aspectRatio === "1:8" ||
    aspectRatio === "4:1" ||
    aspectRatio === "8:1"
  ) {
    return aspectRatio;
  }
  return "3:4";
}

function normalizeImageSize(imageSize?: string): "1K" | "2K" | "4K" {
  if (imageSize === "1K" || imageSize === "2K" || imageSize === "4K") {
    return imageSize;
  }
  return "1K";
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("DEADLINE_EXCEEDED: AI request timed out"));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function generateImageWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI["models"]["generateContent"]>[0],
  maxRetries = 2
) {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await withTimeout(ai.models.generateContent(params), UPSTREAM_AI_TIMEOUT_MS);
    } catch (err) {
      lastError = err;
      const msg = errorMessage(err);
      const isTransient =
        msg.includes("503") ||
        msg.includes("500") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("DEADLINE_EXCEEDED") ||
        msg.includes("ECONNRESET");
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 700 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function extractImageFromResponse(response: GenerateContentResponse): { image: string | null; text: string | null } {
  let image: string | null = null;
  let text: string | null = null;
  const parts = response?.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    if (part.inlineData?.data) {
      const cleanBase64 = part.inlineData.data.replace(/\s+/g, "");
      const detectedMime = detectImageMagicMime(cleanBase64);
      if (detectedMime) {
        image = `data:${detectedMime};base64,${cleanBase64}`;
        break;
      }
    } else if (part.text) {
      text = part.text;
    }
  }
  return { image, text };
}

/** Extracts a printable message from any thrown value without leaking internals. */
function errorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (message !== undefined && message !== null && message !== "") return String(message);
  }
  return String(error);
}

function isFreeTierBillingQuotaError(error: unknown): boolean {
  const msg = errorMessage(error);
  const lower = msg.toLowerCase();
  const isQuotaError =
    msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || lower.includes("quota");
  if (!isQuotaError) return false;
  return (
    lower.includes("limit: 0") ||
    lower.includes("free_tier") ||
    lower.includes("free tier") ||
    lower.includes("check your plan and billing")
  );
}

function getGeminiErrorStatus(error: unknown): number {
  const msg = errorMessage(error);
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.toLowerCase().includes("quota")) {
    return 429;
  }
  if (msg.includes("DEADLINE_EXCEEDED") || msg.toLowerCase().includes("timed out")) {
    return 504;
  }
  if (msg.includes("503") || msg.includes("UNAVAILABLE")) {
    return 503;
  }
  if (msg.includes("SAFETY") || msg.includes("BLOCKED")) {
    return 422;
  }
  if (
    msg.includes("403") ||
    msg.includes("PERMISSION_DENIED") ||
    msg.includes("API_KEY_INVALID") ||
    msg.includes("GEMINI_API_KEY is not configured")
  ) {
    return 503;
  }
  return 500;
}

function formatGeminiError(error: unknown): string {
  const msg = errorMessage(error);
  if (isFreeTierBillingQuotaError(error)) {
    return "Billing-enabled Gemini API key required: AI image models have a 0 free-tier quota limit. Select a paid API key in Settings > Secrets to use Cloud AI Image Studio, or use our instant offline Passport & Scanner tools with zero quota limits.";
  }
  if (
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.toLowerCase().includes("quota")
  ) {
    return "AI Quota Exceeded (एआई कोटा समाप्त हो गया है). You can use our instant offline Auto-Remove BG, HD Deblur, and Magic Eraser tools with zero delay.";
  }
  if (msg.includes("DEADLINE_EXCEEDED") || msg.toLowerCase().includes("timed out")) {
    return "AI server took too long to respond. Please retry or use our instant offline Auto-Enhance & BG tools.";
  }
  if (
    msg.includes("403") ||
    msg.includes("PERMISSION_DENIED") ||
    msg.includes("API_KEY_INVALID") ||
    msg.includes("GEMINI_API_KEY is not configured")
  ) {
    return "AI service key is not active right now. All offline Passport Studio tools work at full quality without needing an AI key.";
  }
  if (msg.includes("SAFETY") || msg.includes("BLOCKED")) {
    return "The request could not be processed due to content safety filters. Please try a different image or prompt.";
  }
  return "AI processing could not be completed right now. Please try again or use our instant offline studio tools.";
}

function respondWithGeminiError(res: Response, label: string, error: unknown): void {
  const status = getGeminiErrorStatus(error);
  const billingRequired = isFreeTierBillingQuotaError(error);
  if (status === 429) {
    console.info(
      `${label}: Gemini API ${billingRequired ? "requires a billing-enabled API key (free-tier limit: 0)" : "quota exceeded"} (HTTP 429).`
    );
  } else {
    console.warn(`${label} (HTTP ${status}): ${errorMessage(error).slice(0, 280)}`);
  }
  res.status(status).json({
    error: formatGeminiError(error),
    ...(billingRequired ? { code: "BILLING_REQUIRED" } : {}),
  });
}

// API: Health check (liveness only — never discloses configuration or model names)
app.get("/api/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    uptimeSec: Math.round(process.uptime()),
    compression: "br,gzip",
    timestamp: new Date().toISOString(),
  });
});

let cachedProdBuildId: string | null | undefined;
function getProdBuildId(): string | null {
  if (process.env.NODE_ENV !== "production") return null;
  if (cachedProdBuildId !== undefined) return cachedProdBuildId;
  try {
    const html = fs.readFileSync(path.join(process.cwd(), "dist", "index.html"), "utf8");
    const m = html.match(/<meta\s+name="app-build"\s+content="([^"]+)"/i);
    cachedProdBuildId = m ? m[1] : null;
  } catch {
    cachedProdBuildId = null;
  }
  return cachedProdBuildId;
}

app.get("/api/version", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ buildId: getProdBuildId() });
});

// Apply per-IP rate limiting to all AI image routes (already mounted before 30 MB parser above)

// API: AI Background Removal and Replacement
app.post("/api/gemini/bg-remove", async (req: Request, res: Response) => {
  try {
    const { image, bgColorName, aspectRatio } = req.body ?? {};
    if (isBase64ImagePayloadOversized(image)) {
      sendImageTooLargeError(res);
      return;
    }
    const parsedImage = parseBase64Image(image);
    if (!parsedImage) {
      res.status(400).json({ error: "Invalid or unsupported image format. Use JPEG, PNG, or WEBP." });
      return;
    }

    const ai = getGeminiClient();
    const colorInstruction =
      sanitizeTextInput(bgColorName, MAX_COLOR_LABEL_LENGTH) || "pure solid studio white (#FFFFFF)";
    const targetAspect = normalizeAspectRatio(aspectRatio);

    const prompt = `Remove the existing background from this portrait photo and replace it cleanly with a completely flat, uniform ${colorInstruction} studio background with zero shadows or gradient.
Keep the person's head, face, hair strands, ears, neck, clothing, and shoulders strictly identical to the input image.
Do not alter facial features, skin texture, gaze, or expression. Keep the portrait cleanly centered for an official passport/ID photograph.`;

    const response = await generateImageWithRetry(ai, {
      model: "gemini-3.1-flash-lite-image",
      contents: {
        parts: [
          { inlineData: { data: parsedImage.base64Data, mimeType: parsedImage.mimeType } },
          { text: prompt },
        ],
      },
      config: {
        imageConfig: {
          aspectRatio: targetAspect,
        },
      },
    });

    const { image: processedImage, text: fallbackText } = extractImageFromResponse(response);
    if (processedImage) {
      res.json({ success: true, image: processedImage, model: "gemini-3.1-flash-lite-image" });
    } else {
      res.status(502).json({
        error: fallbackText
          ? `AI model did not return image data: ${fallbackText.slice(0, 180)}`
          : "AI model did not return image data. Try our offline Auto-Remove BG tool.",
      });
    }
  } catch (error) {
    respondWithGeminiError(res, "AI Background Removal failed", error);
  }
});

// API: AI Studio Lighting & Clarity Enhancement
app.post("/api/gemini/enhance", async (req: Request, res: Response) => {
  try {
    const { image, aspectRatio } = req.body ?? {};
    if (isBase64ImagePayloadOversized(image)) {
      sendImageTooLargeError(res);
      return;
    }
    const parsedImage = parseBase64Image(image);
    if (!parsedImage) {
      res.status(400).json({ error: "Invalid or unsupported image format. Use JPEG, PNG, or WEBP." });
      return;
    }

    const ai = getGeminiClient();
    const targetAspect = normalizeAspectRatio(aspectRatio);

    const prompt = `Restore and upscale this portrait photo to razor-sharp, crystal-clear professional passport-studio DSLR quality:
- Reconstruct crisp natural focus on the eyes, eyelashes, eyebrows, lips, hairline, and clothing edges, eliminating blur, low-resolution pixelation, JPEG compression blocks, and scanned-photo softness.
- Remove dull milky haze and unnatural yellow, green, or dim indoor color casts; apply clean, even, diffused front studio lighting with balanced natural skin tones and subtle studio contrast.
- Remove harsh glare on glasses or uneven shadows on the face and neck without plastic airbrushing.
- STRICT IDENTITY RULE: Keep the exact same person — preserve identical facial geometry, eye shape, nose, mouth, bindi/marks, hairstyle, clothing design, expression, and background without changing who the person is.`;

    const response = await generateImageWithRetry(ai, {
      model: "gemini-3.1-flash-lite-image",
      contents: {
        parts: [
          { inlineData: { data: parsedImage.base64Data, mimeType: parsedImage.mimeType } },
          { text: prompt },
        ],
      },
      config: {
        imageConfig: {
          aspectRatio: targetAspect,
        },
      },
    });

    const { image: processedImage, text: fallbackText } = extractImageFromResponse(response);
    if (processedImage) {
      res.json({ success: true, image: processedImage, model: "gemini-3.1-flash-lite-image" });
    } else {
      res.status(502).json({
        error: fallbackText
          ? `AI model did not return enhanced image data: ${fallbackText.slice(0, 180)}`
          : "AI model did not return enhanced image data. Try our offline HD Deblur option.",
      });
    }
  } catch (error) {
    respondWithGeminiError(res, "AI Studio Enhance failed", error);
  }
});

// API: Create & Edit Images with Text Prompts (Cloudflare Workers AI primary free tier -> OpenRouter fallback -> gemini-nano-banana-3)
app.post("/api/gemini/image-studio", async (req: Request, res: Response) => {
  try {
    const { prompt, image, aspectRatio, imageSize } = req.body ?? {};
    const sanitizedPrompt = sanitizeTextInput(prompt, MAX_PROMPT_LENGTH);
    if (!sanitizedPrompt) {
      res.status(400).json({ error: "Please provide a text prompt." });
      return;
    }

    const targetAspect = normalizeAspectRatio(aspectRatio);
    const targetSize = normalizeImageSize(imageSize);

    let parsedImage: { mimeType: string; base64Data: string } | null = null;
    if (image !== undefined && image !== null && image !== "") {
      if (isBase64ImagePayloadOversized(image)) {
        sendImageTooLargeError(res);
        return;
      }
      parsedImage = parseBase64Image(image);
      if (!parsedImage) {
        res.status(400).json({ error: "Invalid or unsupported source image. Use JPEG, PNG, or WEBP." });
        return;
      }
    }

    const cloudflareConfig = getCloudflareConfig();
    const openRouterConfig = getOpenRouterConfig();

    // Priority 1: Cloudflare Workers AI (10,000 free daily Neurons, Create + Edit)
    if (cloudflareConfig) {
      try {
        const cfResult = await generateImageViaCloudflare({
          config: cloudflareConfig,
          prompt: sanitizedPrompt,
          sourceImage: parsedImage,
          aspectRatio: targetAspect,
          imageSize: targetSize,
          timeoutMs: UPSTREAM_AI_TIMEOUT_MS,
          detectMagicMime: detectImageMagicMime,
        });

        if (cfResult.image) {
          res.json({
            success: true,
            image: cfResult.image,
            text: null,
            model: cfResult.model,
            provider: "cloudflare",
          });
          return;
        }
        throw new CloudflareImageError(
          "Cloudflare Workers AI did not return an image. Try refining your prompt.",
          502,
          { canFallbackToSecondary: true }
        );
      } catch (cfError) {
        // Auto-fallback to OpenRouter when Cloudflare daily quota runs out or is transiently unavailable
        if (
          cfError instanceof CloudflareImageError &&
          cfError.canFallbackToSecondary &&
          openRouterConfig
        ) {
          try {
            const orResult = await generateImageViaOpenRouter({
              config: openRouterConfig,
              prompt: sanitizedPrompt,
              sourceImage: parsedImage,
              aspectRatio: targetAspect,
              imageSize: targetSize,
              timeoutMs: UPSTREAM_AI_TIMEOUT_MS,
              siteUrl: process.env.APP_URL,
              detectMagicMime: detectImageMagicMime,
            });
            if (orResult.image) {
              res.json({
                success: true,
                image: orResult.image,
                text: orResult.text,
                model: orResult.model,
                provider: "openrouter",
              });
              return;
            }
          } catch (orFallbackErr) {
            // If OpenRouter fallback lacks credits or fails, preserve Cloudflare's clear daily-reset message
            if (orFallbackErr instanceof OpenRouterImageError) {
              console.info(
                `Image Studio OpenRouter fallback skipped (HTTP ${orFallbackErr.status}); returning Cloudflare status.`
              );
            }
          }
        }
        throw cfError;
      }
    }

    // Priority 2: OpenRouter (when Cloudflare is not configured and OPENROUTER_API_KEY is set)
    if (openRouterConfig) {
      const result = await generateImageViaOpenRouter({
        config: openRouterConfig,
        prompt: sanitizedPrompt,
        sourceImage: parsedImage,
        aspectRatio: targetAspect,
        imageSize: targetSize,
        timeoutMs: UPSTREAM_AI_TIMEOUT_MS,
        siteUrl: process.env.APP_URL,
        detectMagicMime: detectImageMagicMime,
      });

      if (result.image) {
        res.json({
          success: true,
          image: result.image,
          text: result.text,
          model: result.model,
          provider: "openrouter",
        });
      } else {
        res.status(502).json({
          error: result.text
            ? `Model did not return an image: ${result.text.slice(0, 180)}`
            : "OpenRouter model did not return an image. Try refining your prompt.",
        });
      }
      return;
    }

    // Priority 3: Gemini (when neither Cloudflare nor OpenRouter is configured)
    const ai = getGeminiClient();
    const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];
    if (parsedImage) {
      parts.push({ inlineData: { data: parsedImage.base64Data, mimeType: parsedImage.mimeType } });
    }
    parts.push({ text: sanitizedPrompt });

    const response = await generateImageWithRetry(ai, {
      model: "gemini-nano-banana-3",
      contents: { parts },
      config: {
        imageConfig: {
          aspectRatio: targetAspect,
          imageSize: targetSize,
        },
      },
    });

    const { image: generatedImage, text: captionText } = extractImageFromResponse(response);
    if (generatedImage) {
      res.json({
        success: true,
        image: generatedImage,
        text: captionText,
        model: "gemini-nano-banana-3",
        provider: "gemini",
      });
    } else {
      res.status(502).json({
        error: captionText
          ? `Model did not return an image: ${captionText.slice(0, 180)}`
          : "Model did not return an image. Try refining your prompt.",
      });
    }
  } catch (error) {
    if (error instanceof CloudflareImageError) {
      const logFn = error.status === 429 ? console.info : console.warn;
      logFn(
        `Image Studio Cloudflare notice (HTTP ${error.status}${error.upstreamStatus ? ` / upstream ${error.upstreamStatus}` : ""}): ${error.message}`
      );
      res.status(error.status).json({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
      return;
    }
    if (error instanceof OpenRouterImageError) {
      const logFn = error.status === 402 || error.status === 429 ? console.info : console.warn;
      logFn(
        `Image Studio OpenRouter notice (HTTP ${error.status}${error.upstreamStatus ? ` / upstream ${error.upstreamStatus}` : ""}): ${error.message}`
      );
      res.status(error.status).json({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
      return;
    }
    respondWithGeminiError(res, "Image Studio generation failed", error);
  }
});

// API: AI HD OCR (Hindi + English + Handwriting / Forms / Tables) via gemini-4-hydrogen
app.post("/api/gemini/ocr", async (req: Request, res: Response) => {
  try {
    const { image, languageHint } = req.body ?? {};
    if (isBase64ImagePayloadOversized(image)) {
      sendImageTooLargeError(res);
      return;
    }
    const parsedImage = parseBase64Image(image);
    if (!parsedImage) {
      res.status(400).json({ error: "Invalid or unsupported scanned image format. Use JPEG, PNG, or WEBP." });
      return;
    }

    const ai = getGeminiClient();
    const safeLang =
      languageHint === "hin"
        ? "Hindi (Devanagari)"
        : languageHint === "eng"
        ? "English"
        : "Hindi (Devanagari) and English";

    const prompt = `Extract ALL visible text from this scanned document accurately in ${safeLang}.
Rules:
- Preserve original headings, paragraph breaks, numbered lists, and key-value lines cleanly.
- For tables, separate columns with " | " and keep one row per line.
- Keep Devanagari Hindi spelling, dates, ID numbers, seals, and English text faithful to the document.
- Return ONLY the extracted plain text without markdown code fences or commentary.`;

    const response = await generateImageWithRetry(ai, {
      model: "gemini-4-hydrogen",
      contents: {
        parts: [
          { inlineData: { data: parsedImage.base64Data, mimeType: parsedImage.mimeType } },
          { text: prompt },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const extractedText = (response.text ?? "").trim();
    res.json({
      success: true,
      text: extractedText,
      engine: "ai-hd",
    });
  } catch (error) {
    respondWithGeminiError(res, "AI HD OCR failed", error);
  }
});

// Local Windows Print Bridge CORS + Private Network Access support.
// Only the production Studio origin and local loopback dev tabs may call the bridge;
// non-browser / cross-origin callers must also present the Studio client header.
const ALLOWED_PRINT_ORIGIN_RE =
  /^(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?|https:\/\/sunilxerox\.onrender\.com)$/i;
const PRINT_BRIDGE_CLIENT_HEADER_ID = "sunil-xerox-studio";

// Rate limiter & loopback-only guard for local print bridge endpoints.
const printBridgeRateLimitMap = new Map<string, number[]>();
const PRINT_BRIDGE_MAX_PER_WINDOW = 60;

function isLoopbackIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function printBridgeRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (printBridgeRateLimitMap.size > 500) {
    for (const [k, ts] of printBridgeRateLimitMap.entries()) {
      const fresh = ts.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) printBridgeRateLimitMap.delete(k);
      else printBridgeRateLimitMap.set(k, fresh);
    }
  }
  const recent = (printBridgeRateLimitMap.get(ip) || []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= PRINT_BRIDGE_MAX_PER_WINDOW) {
    res.status(429).json({ error: "Too many print bridge requests. Please wait and retry." });
    return;
  }
  recent.push(now);
  printBridgeRateLimitMap.set(ip, recent);
  next();
}

app.use("/api/print", (req: Request, res: Response, next: NextFunction) => {
  const remoteIp = req.socket.remoteAddress || "";
  if (remoteIp && !isLoopbackIp(remoteIp)) {
    res.status(403).json({ error: "Local print bridge is only accessible from this computer." });
    return;
  }
  const origin = String(req.headers.origin || "").trim();
  if (origin && !ALLOWED_PRINT_ORIGIN_RE.test(origin)) {
    res.status(403).json({ error: "Origin not allowed for the local print bridge." });
    return;
  }
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, X-Print-Bridge-Token, X-Print-Bridge-Client"
  );
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (
    String(req.headers["x-print-bridge-client"] || "").trim() !== PRINT_BRIDGE_CLIENT_HEADER_ID
  ) {
    res.status(403).json({ error: "Missing or invalid print bridge client header." });
    return;
  }
  const token = String(req.headers["x-print-bridge-token"] || "").trim();
  if (!/^[a-f0-9]{32,128}$/i.test(token)) {
    res.status(403).json({
      error: "Print bridge pairing token missing or invalid. Download the Print Bridge setup .bat again.",
    });
    return;
  }
  next();
}, printBridgeRateLimiter);

// API: Enumerate Windows installed printers & driver capabilities (Paper Types, Qualities, Sizes)
app.get("/api/print/printers", async (_req: Request, res: Response) => {
  try {
    const result = await getWindowsPrinters();
    res.json(result);
  } catch (error) {
    if (error instanceof PrintBridgeError) {
      res.status(error.statusCode).json({ error: error.message, code: error.code });
      return;
    }
    console.error("[print/printers]", errorMessage(error));
    res.status(500).json({
      error: "Failed to query installed printers.",
      code: "PRINTER_ENUM_FAILED",
    });
  }
});

// API: Launch native Windows Printer Preferences / Driver Properties dialog
app.post("/api/print/open-driver-properties", async (req: Request, res: Response) => {
  try {
    const printerName = typeof req.body?.printerName === "string" ? req.body.printerName : "";
    const result = await openWindowsPrinterProperties(printerName);
    res.json(result);
  } catch (error) {
    if (error instanceof PrintBridgeError) {
      res.status(error.statusCode).json({ error: error.message, code: error.code });
      return;
    }
    console.error("[print/open-driver-properties]", errorMessage(error));
    res.status(500).json({
      error: "Could not open printer driver properties.",
      code: "DRIVER_UI_FAILED",
    });
  }
});

// API: Execute direct 100%-scale print job via Windows print spooler with exact PrintTicket media/quality
app.post("/api/print/execute", async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawPages = Array.isArray(body.pages)
      ? (body.pages as Array<{ dataUrl: string; widthMm: number; heightMm: number }>)
      : undefined;
    if (rawPages && rawPages.length > 60) {
      res.status(400).json({
        error: "Print job exceeds the 60-page limit per batch. Split into smaller page ranges and retry.",
        code: "TOO_MANY_PAGES",
      });
      return;
    }

    const result = await executeWindowsPrintJob({
      printerName: typeof body.printerName === "string" ? body.printerName : "",
      paperSize: typeof body.paperSize === "string" ? body.paperSize : undefined,
      widthMm: typeof body.widthMm === "number" ? body.widthMm : undefined,
      heightMm: typeof body.heightMm === "number" ? body.heightMm : undefined,
      orientation:
        body.orientation === "landscape" || body.orientation === "portrait"
          ? body.orientation
          : undefined,
      paperType: typeof body.paperType === "string" ? body.paperType : undefined,
      paperSource: typeof body.paperSource === "string" ? body.paperSource : undefined,
      printQuality: typeof body.printQuality === "string" ? body.printQuality : undefined,
      colorMode: typeof body.colorMode === "string" ? body.colorMode : undefined,
      duplex:
        body.duplex === "duplex" || body.duplex === "simplex"
          ? body.duplex
          : undefined,
      borderless: typeof body.borderless === "boolean" ? body.borderless : undefined,
      collate: typeof body.collate === "boolean" ? body.collate : undefined,
      scaleMode:
        body.scaleMode === "exact100" || body.scaleMode === "fit" || body.scaleMode === "shrink"
          ? body.scaleMode
          : undefined,
      mirrorHorizontal:
        typeof body.mirrorHorizontal === "boolean" ? body.mirrorHorizontal : undefined,
      copies: typeof body.copies === "number" ? body.copies : Number(body.copies),
      scale: 100,
      pages: rawPages,
      pdfBase64: typeof body.pdfBase64 === "string" ? body.pdfBase64 : undefined,
    });
    res.json(result);
  } catch (error) {
    if (error instanceof PrintBridgeError) {
      res.status(error.statusCode).json({ error: error.message, code: error.code });
      return;
    }
    console.error("[print/execute]", errorMessage(error));
    res.status(500).json({
      error: "Direct print failed. Check the printer status and retry.",
      code: "PRINT_EXEC_FAILED",
    });
  }
});

// Return clean JSON 404 for any unknown API route (including bare `/api`) instead of SPA HTML fallback.
// Express 5 (path-to-regexp v8) requires named wildcards: `{*splat}` does not match bare `/api`.
app.all("/api", (_req: Request, res: Response) => {
  res.status(404).json({ error: "API route not found." });
});
app.all("/api/{*splat}", (_req: Request, res: Response) => {
  res.status(404).json({ error: "API route not found." });
});

// Setup dev vs production modes
async function startServer() {
  const httpServer = http.createServer(app);
  let viteServer: ViteDevServer | null = null;

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const viteReady = createViteServer({
      plugins: [
        {
          name: "disable-vite-client-ws",
          enforce: "post",
          transform(code, id) {
            if (id.includes("vite/dist/client/client.mjs")) {
              return code.replace(
                "transport.connect(createHMRHandler(handleMessage));",
                "/* HMR WebSocket disabled in AI Studio preview environment */"
              );
            }
          },
        },
      ],
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: false,
        watch: process.env.DISABLE_HMR === "true" ? null : {},
      },
      appType: "spa",
    }).then((server) => {
      viteServer = server;
      return server;
    });

    // Wait for Vite middleware to finish initializing on early requests so port 3000 can bind immediately
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (viteServer) {
        viteServer.middlewares(req, res, next);
        return;
      }
      viteReady
        .then((server) => server.middlewares(req, res, next))
        .catch(next);
    });
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      "/assets",
      express.static(path.join(distPath, "assets"), {
        maxAge: "1y",
        immutable: true,
      })
    );
    // A missing hashed asset must 404 instead of falling through to the SPA HTML,
    // otherwise a stale chunk request resolves as HTML and fails to parse.
    app.use("/assets", (_req: Request, res: Response) => {
      res.status(404).type("text/plain").send("Asset not found");
    });
    // Never expose the bundled server script or its sourcemap from dist/.
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (/^\/server\.cjs(?:\.map)?$/i.test(req.path)) {
        res.status(404).type("text/plain").send("Not found");
        return;
      }
      next();
    });
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          if (
            filePath.endsWith("index.html") ||
            filePath.endsWith("sw.js") ||
            filePath.endsWith("favicon.ico") ||
            filePath.endsWith("manifest.webmanifest")
          ) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    // A request that still looks like a static file (it has a file extension) is
    // a genuinely missing asset — never rewrite it to the SPA HTML. Browsers,
    // Windows shell and Chrome's PWA installer ask for things like
    // /favicon.ico, /apple-touch-icon-precomposed.png or an old hashed chunk;
    // answering 200 + HTML makes them cache an unusable "icon" and the desktop
    // shortcut then shows a blank/generic icon.
    app.use((req: Request, res: Response, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      if (!/\.[a-z0-9]{1,8}$/i.test(req.path)) return next();
      res.setHeader("Cache-Control", "no-cache");
      res.status(404).type("text/plain").send("Not found");
    });
    // Express 5 wildcard syntax; `{*splat}` also covers the bare `/` route.
    app.get("/{*splat}", (_req: Request, res: Response) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Prevent premature connection drops on large high-DPI image uploads
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;

  const listenHost =
    process.env.HOST?.trim() || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
  httpServer.listen(PORT, listenHost, () => {
    const displayHost = listenHost === "0.0.0.0" ? "127.0.0.1" : listenHost;
    console.log(`Server running at http://${displayHost}:${PORT}`);
  });

  const gracefulShutdown = () => {
    Promise.resolve(viteServer?.close()).finally(() => {
      httpServer.close(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.once("SIGTERM", gracefulShutdown);
  process.once("SIGINT", gracefulShutdown);
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

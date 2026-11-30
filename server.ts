/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express, { Request, Response, NextFunction } from "express";
import http from "http";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import dotenv from "dotenv";

// Load environment variables
dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const MAX_PROMPT_LENGTH = 1500;
const MAX_COLOR_LABEL_LENGTH = 120;
const MAX_BASE64_LENGTH = 28 * 1024 * 1024; // ~21 MB decoded image ceiling
const UPSTREAM_AI_TIMEOUT_MS = 45_000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5-minute sliding window
const RATE_LIMIT_MAX_REQUESTS = 25;

// Lightweight in-memory per-IP rate limiter for AI endpoints
const aiRateLimitMap = new Map<string, number[]>();

function aiRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  const forwarded = req.headers["x-forwarded-for"];
  const rawIp =
    (typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : undefined) ||
    req.socket.remoteAddress ||
    "unknown";

  // Periodically prune stale IP entries to keep memory bounded
  if (aiRateLimitMap.size > 500) {
    for (const [key, timestamps] of aiRateLimitMap.entries()) {
      const fresh = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) aiRateLimitMap.delete(key);
      else aiRateLimitMap.set(key, fresh);
    }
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

// Baseline response security headers (iframe-compatible)
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (req.path.startsWith("/mediapipe/")) {
    res.setHeader("Cache-Control", "public, max-age=86400");
    if (req.path.endsWith(".wasm")) {
      res.setHeader("Content-Type", "application/wasm");
    } else if (req.path.endsWith(".tflite")) {
      res.setHeader("Content-Type", "application/octet-stream");
    }
  }
  next();
});

// Set up body parsers with generous limits for high-resolution images
app.use(express.json({ limit: "30mb" }));
app.use(express.urlencoded({ limit: "30mb", extended: true }));

// Return clean JSON errors for malformed JSON or oversized image payloads
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err?.type === "entity.too.large") {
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
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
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
    const normalizedMime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
    return {
      mimeType: normalizedMime,
      base64Data: dataUriMatch[2].replace(/\s+/g, ""),
    };
  }

  // Raw base64 payload fallback (validated strictly for base64 alphabet)
  if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
    return {
      mimeType: "image/jpeg",
      base64Data: trimmed.replace(/\s+/g, ""),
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
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || err);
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

function extractImageFromResponse(response: any): { image: string | null; text: string | null } {
  let image: string | null = null;
  let text: string | null = null;
  const parts = response?.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    if (part.inlineData?.data) {
      const mime = part.inlineData.mimeType || "image/png";
      image = `data:${mime};base64,${part.inlineData.data}`;
      break;
    } else if (part.text) {
      text = part.text;
    }
  }
  return { image, text };
}

function formatGeminiError(error: any): string {
  const msg = error?.message || String(error);
  if (
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.toLowerCase().includes("quota")
  ) {
    return "AI Quota Exceeded (एआई कोटा समाप्त हो गया है). You can use our instant offline Auto-Remove BG, HD Deblur, and Magic Eraser tools with zero delay.";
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

// API: Health check (minimal status without exposing internal model names)
app.get("/api/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    hasApiKey: !!process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY",
    timestamp: new Date().toISOString(),
  });
});

// Apply per-IP rate limiting to all AI image routes
app.use("/api/gemini", aiRateLimiter);

// API: AI Background Removal and Replacement
app.post("/api/gemini/bg-remove", async (req: Request, res: Response) => {
  try {
    const { image, bgColorName, aspectRatio } = req.body ?? {};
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
  } catch (error: any) {
    console.error("AI Background Removal failed:", error);
    res.status(500).json({ error: formatGeminiError(error) });
  }
});

// API: AI Studio Lighting & Clarity Enhancement
app.post("/api/gemini/enhance", async (req: Request, res: Response) => {
  try {
    const { image, aspectRatio } = req.body ?? {};
    const parsedImage = parseBase64Image(image);
    if (!parsedImage) {
      res.status(400).json({ error: "Invalid or unsupported image format. Use JPEG, PNG, or WEBP." });
      return;
    }

    const ai = getGeminiClient();
    const targetAspect = normalizeAspectRatio(aspectRatio);

    const prompt = `Enhance this portrait to crisp professional passport-studio photo quality:
- Balance uneven shadows on the face and neck with soft, diffused front studio lighting.
- Improve image sharpness, clarity, and natural true-to-life skin color balance without plastic airbrushing.
- Remove glare on glasses or harsh reflections while keeping the person's exact identity, facial features, hairstyle, clothing, and background completely faithful to the original.`;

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
  } catch (error: any) {
    console.error("AI Studio Enhance failed:", error);
    res.status(500).json({ error: formatGeminiError(error) });
  }
});

// API: Create & Edit Images with Text Prompts (gemini-nano-banana-2.1)
app.post("/api/gemini/image-studio", async (req: Request, res: Response) => {
  try {
    const { prompt, image, aspectRatio, imageSize } = req.body ?? {};
    const sanitizedPrompt = sanitizeTextInput(prompt, MAX_PROMPT_LENGTH);
    if (!sanitizedPrompt) {
      res.status(400).json({ error: "Please provide a text prompt." });
      return;
    }

    const ai = getGeminiClient();
    const targetAspect = normalizeAspectRatio(aspectRatio);
    const targetSize = normalizeImageSize(imageSize);

    const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];
    if (image !== undefined && image !== null && image !== "") {
      const parsedImage = parseBase64Image(image);
      if (!parsedImage) {
        res.status(400).json({ error: "Invalid or unsupported source image. Use JPEG, PNG, or WEBP." });
        return;
      }
      parts.push({ inlineData: { data: parsedImage.base64Data, mimeType: parsedImage.mimeType } });
    }
    parts.push({ text: sanitizedPrompt });

    const response = await generateImageWithRetry(ai, {
      model: "gemini-nano-banana-2.1",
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
        model: "gemini-nano-banana-2.1",
      });
    } else {
      res.status(502).json({
        error: captionText
          ? `Model did not return an image: ${captionText.slice(0, 180)}`
          : "Model did not return an image. Try refining your prompt.",
      });
    }
  } catch (error: any) {
    console.error("Image Studio generation failed:", error);
    res.status(500).json({ error: formatGeminiError(error) });
  }
});

// API: AI HD OCR (Hindi + English + Handwriting / Forms / Tables) via gemini-4-hydrogen
app.post("/api/gemini/ocr", async (req: Request, res: Response) => {
  try {
    const { image, languageHint } = req.body ?? {};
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
  } catch (error: any) {
    console.error("AI HD OCR failed:", error);
    res.status(500).json({ error: formatGeminiError(error) });
  }
});

// Return clean JSON 404 for any unknown API route instead of SPA HTML fallback
app.all("/api/*", (_req: Request, res: Response) => {
  res.status(404).json({ error: "API route not found." });
});

// Setup dev vs production modes
async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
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
        hmr: false,
        ws: false,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();

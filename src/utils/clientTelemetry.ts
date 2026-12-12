/**
 * Lightweight client-error telemetry.
 *
 * Sends a small, sanitised error summary to `POST /api/client-error` so crashes
 * in the browser are visible in the server log instead of being invisible.
 * Deliberately privacy-safe: no photo data, no data: URLs, no query strings, no
 * cookies, no user identifiers. Reports are de-duplicated and capped per session
 * so a render loop cannot flood the endpoint.
 */

export type ClientErrorType = "error" | "unhandledrejection" | "boundary";

export interface ClientErrorPayload {
  type: ClientErrorType;
  message: string;
  source?: string;
  line?: number;
  column?: number;
  stack?: string;
  path: string;
}

export interface ClientErrorInput {
  type: ClientErrorType;
  message: unknown;
  source?: unknown;
  line?: unknown;
  column?: unknown;
  stack?: unknown;
  path?: unknown;
}

export const TELEMETRY_LIMITS = {
  message: 500,
  source: 200,
  stack: 2000,
  path: 200,
} as const;

const MAX_EVENTS_PER_SESSION = 5;
const DEDUPE_WINDOW_MS = 60_000;

// Control characters break structured log lines; strip them but keep \n and \t.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const DATA_URL_RE = /data:[^\s"')]+/gi;
const BLOB_URL_RE = /blob:[^\s"')]+/gi;

// Browser extensions and offline/network noise are not studio crashes.
const IGNORED_MESSAGES =
  /ResizeObserver|Failed to fetch|NetworkError|Load failed|ERR_INTERNET_DISCONNECTED|ERR_ABORTED/i;
const IGNORED_SOURCES = /^(chrome|moz|safari-web)-extension:\/\//i;

export function sanitizeErrorText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(DATA_URL_RE, "[data-url]")
    .replace(BLOB_URL_RE, "[blob-url]")
    .replace(CONTROL_CHARS, "")
    .trim()
    .slice(0, maxLength);
}

/** Keeps origin + pathname only; query strings and hashes can hold user input. */
export function sanitizeSourceUrl(value: unknown, base = "http://localhost"): string {
  if (typeof value !== "string" || value.length === 0) return "";
  try {
    const url = new URL(value, base);
    // Non-special schemes (chrome-extension:) report origin "null".
    const origin = url.origin === "null" ? `${url.protocol}//${url.host}` : url.origin;
    return `${origin}${url.pathname}`.slice(0, TELEMETRY_LIMITS.source);
  } catch {
    return sanitizeErrorText(value, TELEMETRY_LIMITS.source);
  }
}

function toBoundedInt(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return undefined;
  return Math.trunc(n);
}

export function buildClientErrorPayload(
  input: ClientErrorInput,
  base = "http://localhost"
): ClientErrorPayload | null {
  const message = sanitizeErrorText(input.message, TELEMETRY_LIMITS.message);
  if (!message) return null;

  const source = sanitizeSourceUrl(input.source, base);
  if (source && IGNORED_SOURCES.test(source)) return null;
  if (IGNORED_MESSAGES.test(message)) return null;

  const stack = sanitizeErrorText(input.stack, TELEMETRY_LIMITS.stack);
  const payload: ClientErrorPayload = {
    type: input.type,
    message,
    path: sanitizeSourceUrl(input.path, base) || "/",
  };

  if (source) payload.source = source;
  const line = toBoundedInt(input.line);
  if (line !== undefined) payload.line = line;
  const column = toBoundedInt(input.column);
  if (column !== undefined) payload.column = column;
  if (stack) payload.stack = stack;

  return payload;
}

export type PayloadSender = (payload: ClientErrorPayload) => void;

export interface ReporterOptions {
  send?: PayloadSender;
  now?: () => number;
  maxEvents?: number;
  dedupeWindowMs?: number;
}

export interface TelemetryReporter {
  report(input: ClientErrorInput): boolean;
}

/**
 * Pure, testable core: sanitises, de-duplicates and caps reports.
 * Returns true only when a report was actually sent.
 */
export function createTelemetryReporter(options: ReporterOptions = {}): TelemetryReporter {
  const send = options.send ?? sendPayload;
  const now = options.now ?? (() => Date.now());
  const maxEvents = options.maxEvents ?? MAX_EVENTS_PER_SESSION;
  const dedupeWindowMs = options.dedupeWindowMs ?? DEDUPE_WINDOW_MS;
  const lastSeen = new Map<string, number>();
  let sentCount = 0;

  return {
    report(input: ClientErrorInput): boolean {
      if (sentCount >= maxEvents) return false;
      const payload = buildClientErrorPayload(input);
      if (!payload) return false;

      const key = `${payload.type}|${payload.message.slice(0, 120)}|${payload.source ?? ""}|${payload.line ?? ""}`;
      const at = now();
      const previous = lastSeen.get(key);
      if (previous !== undefined && at - previous < dedupeWindowMs) return false;

      lastSeen.set(key, at);
      sentCount += 1;
      try {
        send(payload);
      } catch {
        // Telemetry must never break the app.
      }
      return true;
    },
  };
}

function sendPayload(payload: ClientErrorPayload): void {
  if (typeof window === "undefined") return;
  const body = JSON.stringify(payload);

  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    try {
      if (navigator.sendBeacon("/api/client-error", new Blob([body], { type: "application/json" }))) {
        return;
      }
    } catch {
      // Fall through to fetch.
    }
  }

  if (typeof fetch === "function") {
    void fetch("/api/client-error", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {
      // Offline or blocked: drop silently.
    });
  }
}

let defaultReporter: TelemetryReporter | null = null;

function getDefaultReporter(): TelemetryReporter {
  defaultReporter ??= createTelemetryReporter();
  return defaultReporter;
}

/** Used by the ErrorBoundary and by the global listeners below. */
export function reportClientError(input: ClientErrorInput): boolean {
  return getDefaultReporter().report(input);
}

declare global {
  interface Window {
    __STUDIO_TELEMETRY_DISABLED__?: boolean;
  }
}

/** Installs global error + unhandled-rejection listeners exactly once. */
export function initClientTelemetry(): void {
  if (typeof window === "undefined") return;
  if (window.__STUDIO_TELEMETRY_DISABLED__) return;
  if (window.__studioTelemetryInitialised) return;
  window.__studioTelemetryInitialised = true;

  window.addEventListener("error", (event) => {
    if (!(event instanceof ErrorEvent)) return;
    reportClientError({
      type: "error",
      message: event.message,
      source: event.filename,
      line: event.lineno,
      column: event.colno,
      stack: event.error instanceof Error ? event.error.stack : undefined,
      path: window.location?.pathname,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const error = reason instanceof Error ? reason : undefined;
    reportClientError({
      type: "unhandledrejection",
      message: error?.message ?? (typeof reason === "string" ? reason : "Unhandled promise rejection"),
      stack: error?.stack,
      path: window.location?.pathname,
    });
  });
}

declare global {
  interface Window {
    __studioTelemetryInitialised?: boolean;
  }
}

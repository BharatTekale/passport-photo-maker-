/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared AI availability & automatic offline fallback helpers for
 * Passport Studio, Document Scanner OCR, and AI Image Studio.
 */

export type AiFallbackReason =
  | "offline"
  | "billing"
  | "quota"
  | "unavailable"
  | "timeout"
  | "network";

export function classifyAiFailure(params: {
  status?: number;
  message?: string;
  code?: string;
  isOffline?: boolean;
}): { shouldFallback: boolean; reason: AiFallbackReason } {
  const { status, message = "", code, isOffline = false } = params;
  const lower = message.toLowerCase();

  if (isOffline || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    return { shouldFallback: true, reason: "offline" };
  }
  if (
    code === "BILLING_REQUIRED" ||
    lower.includes("billing-enabled") ||
    lower.includes("free-tier quota") ||
    lower.includes("free_tier") ||
    lower.includes("limit: 0")
  ) {
    return { shouldFallback: true, reason: "billing" };
  }
  // Validation or safety rejections (400 / 413 / 422) should be shown directly, not masked
  if (status === 400 || status === 413 || status === 422) {
    return { shouldFallback: false, reason: "unavailable" };
  }
  if (
    status === 429 ||
    lower.includes("quota") ||
    lower.includes("429") ||
    lower.includes("too many ai requests") ||
    lower.includes("resource_exhausted")
  ) {
    return { shouldFallback: true, reason: "quota" };
  }
  if (
    status === 504 ||
    lower.includes("timed out") ||
    lower.includes("deadline_exceeded")
  ) {
    return { shouldFallback: true, reason: "timeout" };
  }
  if (
    status === 503 ||
    status === 502 ||
    status === 500 ||
    lower.includes("key is not active") ||
    lower.includes("not configured") ||
    lower.includes("unavailable") ||
    lower.includes("did not return")
  ) {
    return { shouldFallback: true, reason: "unavailable" };
  }
  if (
    !status ||
    lower.includes("failed to fetch") ||
    lower.includes("network") ||
    lower.includes("load failed")
  ) {
    return { shouldFallback: true, reason: "network" };
  }
  // Validation or safety rejections (400 / 413 / 422) should be shown directly, not masked
  return { shouldFallback: false, reason: "unavailable" };
}

export function buildAiFallbackNotice(
  reason: AiFallbackReason,
  offlineAppliedLabel: string
): string {
  switch (reason) {
    case "offline":
      return `Offline detected — ${offlineAppliedLabel} instantly on your device.`;
    case "billing":
      return `Paid Gemini API key required for Cloud AI — ${offlineAppliedLabel}.`;
    case "quota":
      return `Cloud AI quota busy — ${offlineAppliedLabel} with zero wait.`;
    case "timeout":
      return `Cloud AI timed out — ${offlineAppliedLabel} instantly on your device.`;
    case "network":
      return `Network unstable — ${offlineAppliedLabel} locally on your device.`;
    case "unavailable":
    default:
      return `Cloud AI unavailable right now — ${offlineAppliedLabel} on your device.`;
  }
}

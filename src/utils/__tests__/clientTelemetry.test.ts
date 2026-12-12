import { describe, expect, it } from "vitest";
import {
  buildClientErrorPayload,
  createTelemetryReporter,
  sanitizeErrorText,
  sanitizeSourceUrl,
  type ClientErrorPayload,
} from "../clientTelemetry";

describe("sanitizeErrorText", () => {
  it("strips data and blob URLs so image bytes never leave the browser", () => {
    const text = "Failed to load data:image/png;base64,AAAA and blob:http://x/123";
    const clean = sanitizeErrorText(text, 500);
    expect(clean).not.toContain("base64");
    expect(clean).toContain("[data-url]");
    expect(clean).toContain("[blob-url]");
  });

  it("removes control characters, trims, and truncates", () => {
    expect(sanitizeErrorText("  bad\u0000\u0007text \u001f ", 100)).toBe("badtext");
    expect(sanitizeErrorText("x".repeat(900), 500)).toHaveLength(500);
    expect(sanitizeErrorText(undefined, 500)).toBe("");
  });
});

describe("sanitizeSourceUrl", () => {
  it("keeps origin and pathname but drops query strings and hashes", () => {
    expect(sanitizeSourceUrl("https://app.example/studio?photo=secret#x")).toBe(
      "https://app.example/studio"
    );
    expect(sanitizeSourceUrl("/passport?name=secret")).toBe("http://localhost/passport");
  });

  it("falls back to plain text for unparsable sources", () => {
    expect(sanitizeSourceUrl("chrome-extension://abc/inject.js")).toBe(
      "chrome-extension://abc/inject.js"
    );
  });
});

describe("buildClientErrorPayload", () => {
  it("builds a bounded payload", () => {
    const payload = buildClientErrorPayload({
      type: "error",
      message: "  Boom  ",
      source: "https://app.example/a.js?token=1",
      line: 12,
      column: 4,
      stack: "at x (data:text/plain;base64,ZZZ)",
      path: "/passport?photo=1",
    });

    expect(payload).toEqual({
      type: "error",
      message: "Boom",
      source: "https://app.example/a.js",
      line: 12,
      column: 4,
      stack: "at x ([data-url])",
      path: "http://localhost/passport",
    });
  });

  it("drops empty messages, extension sources and network noise", () => {
    expect(buildClientErrorPayload({ type: "error", message: "   " })).toBeNull();
    expect(
      buildClientErrorPayload({
        type: "error",
        message: "boom",
        source: "chrome-extension://id/content.js",
      })
    ).toBeNull();
    expect(buildClientErrorPayload({ type: "error", message: "Failed to fetch" })).toBeNull();
    expect(buildClientErrorPayload({ type: "error", message: "ResizeObserver loop" })).toBeNull();
  });

  it("ignores non-numeric or out-of-range line numbers", () => {
    const payload = buildClientErrorPayload({
      type: "unhandledrejection",
      message: "nope",
      line: Number.NaN,
      column: -1,
    });
    expect(payload).not.toBeNull();
    expect(payload!).not.toHaveProperty("line");
    expect(payload!).not.toHaveProperty("column");
  });
});

describe("createTelemetryReporter", () => {
  function collect() {
    const sent: ClientErrorPayload[] = [];
    return {
      sent,
      send: (payload: ClientErrorPayload) => sent.push(payload),
    };
  }

  it("sends one report and suppresses duplicates inside the window", () => {
    const { sent, send } = collect();
    let clock = 1_000;
    const reporter = createTelemetryReporter({ send, now: () => clock });

    expect(reporter.report({ type: "error", message: "boom" })).toBe(true);
    clock += 1_000;
    expect(reporter.report({ type: "error", message: "boom" })).toBe(false);
    clock += 61_000;
    expect(reporter.report({ type: "error", message: "boom" })).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it("caps reports per session", () => {
    const { sent, send } = collect();
    const reporter = createTelemetryReporter({ send, maxEvents: 2, now: () => 0 });

    expect(reporter.report({ type: "error", message: "one" })).toBe(true);
    expect(reporter.report({ type: "error", message: "two" })).toBe(true);
    expect(reporter.report({ type: "error", message: "three" })).toBe(false);
    expect(sent).toHaveLength(2);
  });

  it("never throws when the sender fails", () => {
    const reporter = createTelemetryReporter({
      send: () => {
        throw new Error("network down");
      },
      now: () => 0,
    });
    expect(reporter.report({ type: "error", message: "boom" })).toBe(true);
  });
});

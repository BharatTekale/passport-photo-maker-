import { describe, expect, it } from "vitest";
import { formatBytes, parsePageRange } from "../pdfPageRange";

describe("parsePageRange", () => {
  it("returns every page for an empty range", () => {
    expect(parsePageRange("", 5)).toEqual({ pages: [1, 2, 3, 4, 5], error: null });
    expect(parsePageRange("   ", 3)).toEqual({ pages: [1, 2, 3], error: null });
  });

  it("parses single pages, ranges and mixed tokens", () => {
    expect(parsePageRange("2", 5)).toEqual({ pages: [2], error: null });
    expect(parsePageRange("1-3", 5)).toEqual({ pages: [1, 2, 3], error: null });
    expect(parsePageRange("1-3, 5", 5)).toEqual({ pages: [1, 2, 3, 5], error: null });
    expect(parsePageRange("5, 2, 2, 1", 5)).toEqual({ pages: [1, 2, 5], error: null });
  });

  it("normalises descending ranges and ignores blank tokens", () => {
    expect(parsePageRange("5-3", 5)).toEqual({ pages: [3, 4, 5], error: null });
    expect(parsePageRange("1,,2,", 4)).toEqual({ pages: [1, 2], error: null });
  });

  it("rejects malformed and out-of-bounds input", () => {
    expect(parsePageRange("abc", 5).error).toBeTruthy();
    expect(parsePageRange("0", 5).error).toBeTruthy();
    expect(parsePageRange("1-0", 5).error).toBeTruthy();
    expect(parsePageRange("3-9", 5).error).toContain("exceeds");
    expect(parsePageRange("6", 5).error).toContain("out of range");
    expect(parsePageRange("1.5", 5).error).toBeTruthy();
    expect(parsePageRange("-", 5).error).toBeTruthy();
  });

  it("rejects documents without valid pages", () => {
    expect(parsePageRange("1", 0).error).toBeTruthy();
    expect(parsePageRange("1", -2).error).toBeTruthy();
    expect(parsePageRange("1", 2.5).error).toBeTruthy();
  });
});

describe("formatBytes", () => {
  it("formats zero, invalid and byte values", () => {
    expect(formatBytes(0)).toBe("0 KB");
    expect(formatBytes(-10)).toBe("0 KB");
    expect(formatBytes(Number.NaN)).toBe("0 KB");
    expect(formatBytes(512)).toBe("512 B");
  });

  it("formats kilobytes and megabytes", () => {
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(10 * 1024)).toBe("10 KB");
    expect(formatBytes(1024 * 1024)).toBe("1.00 MB");
    expect(formatBytes(131 * 1024)).toBe("131 KB");
  });
});

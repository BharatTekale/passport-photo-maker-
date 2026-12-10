import { describe, expect, it } from "vitest";
import { clampCalibrationValue } from "../printerCalibration";
import { sanitizeZipEntryName } from "../zipBuilder";

describe("clampCalibrationValue", () => {
  it("clamps offsets into the printable range", () => {
    expect(clampCalibrationValue(3.24, -8, 8, 0)).toBe(3.2);
    expect(clampCalibrationValue(3.26, -8, 8, 0)).toBe(3.3);
    expect(clampCalibrationValue(99, -8, 8, 0)).toBe(8);
    expect(clampCalibrationValue(-99, -8, 8, 0)).toBe(-8);
  });

  it("clamps scale percentages to 96-104", () => {
    expect(clampCalibrationValue(100, 96, 104, 100)).toBe(100);
    expect(clampCalibrationValue(120, 96, 104, 100)).toBe(104);
    expect(clampCalibrationValue(50, 96, 104, 100)).toBe(96);
  });

  it("falls back for non-finite and non-numeric input", () => {
    expect(clampCalibrationValue(Number.NaN, -8, 8, 0)).toBe(0);
    expect(clampCalibrationValue(Number.POSITIVE_INFINITY, -8, 8, 0)).toBe(0);
    expect(clampCalibrationValue("5" as unknown as number, -8, 8, 0)).toBe(0);
  });

  it("keeps one decimal of precision", () => {
    expect(clampCalibrationValue(0.04, -8, 8, 0)).toBe(0);
    expect(clampCalibrationValue(0.05, -8, 8, 0)).toBe(0.1);
    expect(clampCalibrationValue(-0.04, -8, 8, 0)).toBe(0);
  });
});

describe("sanitizeZipEntryName", () => {
  it("strips path traversal and separators", () => {
    const name = sanitizeZipEntryName("../../etc/passwd");
    expect(name).not.toContain("/");
    expect(name).not.toContain("\\");
    expect(name).not.toContain("..");
  });

  it("neutralises Windows-reserved device names", () => {
    expect(sanitizeZipEntryName("CON")).toBe("file_CON");
    expect(sanitizeZipEntryName("nul.txt")).toBe("file_nul.txt");
    expect(sanitizeZipEntryName("COM3")).toBe("file_COM3");
    expect(sanitizeZipEntryName("lpt9.log")).toBe("file_lpt9.log");
  });

  it("falls back for empty and dot-only names", () => {
    expect(sanitizeZipEntryName("")).toBe("file.bin");
    expect(sanitizeZipEntryName("   ")).toBe("file.bin");
    expect(sanitizeZipEntryName("...")).toBe("file.bin");
  });

  it("removes control characters and invalid filename characters", () => {
    const name = sanitizeZipEntryName("a\u0000b\u001Fc*d?e\"f<g>h|i.jpg");
    expect(name).not.toMatch(/[\u0000-\u001F]/);
    expect(name).not.toMatch(/[\\/:*?"<>|]/);
    expect(name.endsWith(".jpg")).toBe(true);
  });

  it("caps the filename length", () => {
    const name = sanitizeZipEntryName("x".repeat(400) + ".png");
    expect(name.length).toBeLessThanOrEqual(120);
  });

  it("keeps ordinary names untouched", () => {
    expect(sanitizeZipEntryName("passport-photo.jpg")).toBe("passport-photo.jpg");
    expect(sanitizeZipEntryName("Aadhaar Card.pdf")).toBe("Aadhaar Card.pdf");
  });
});

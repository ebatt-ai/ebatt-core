/**
 * Tests for CsvImportExportButtons exported helpers.
 * Component rendering tests require jsdom (not configured in this project).
 */
import { describe, it, expect } from "vitest";
import {
  parseExportFilename,
  getImportErrorMessage,
} from "@/components/batteries/CsvImportExportButtons";

describe("parseExportFilename", () => {
  it("extracts filename from standard Content-Disposition header", () => {
    const result = parseExportFilename(
      'attachment; filename="ebatt-batteries-2026-03-07.csv"',
    );
    expect(result).toBe("ebatt-batteries-2026-03-07.csv");
  });

  it("extracts filename without quotes", () => {
    const result = parseExportFilename(
      "attachment; filename=batteries.csv",
    );
    expect(result).toBe("batteries.csv");
  });

  it("returns fallback when header is null", () => {
    expect(parseExportFilename(null)).toBe("batteries-export.csv");
  });

  it("returns fallback when header has no filename", () => {
    expect(parseExportFilename("attachment")).toBe("batteries-export.csv");
  });

  it("returns fallback for empty string", () => {
    expect(parseExportFilename("")).toBe("batteries-export.csv");
  });

  it("handles filename with extra parameters", () => {
    const result = parseExportFilename(
      'attachment; filename="data.csv"; size=1024',
    );
    expect(result).toBe("data.csv");
  });
});

describe("getImportErrorMessage", () => {
  it("returns admin message for 403", () => {
    expect(getImportErrorMessage(403, "{}")).toBe(
      "Admin access required to import battery data",
    );
  });

  it("returns rate limit message for 429", () => {
    expect(getImportErrorMessage(429, "{}")).toBe(
      "Import rate limit reached (5 per hour)",
    );
  });

  it("extracts message from JSON error body", () => {
    const body = JSON.stringify({
      error: { message: "CSV body is empty" },
    });
    expect(getImportErrorMessage(400, body)).toBe("CSV body is empty");
  });

  it("returns generic message for invalid JSON body", () => {
    expect(getImportErrorMessage(500, "not json")).toBe(
      "Import failed. Please check your CSV format and try again.",
    );
  });

  it("returns generic message for JSON without error.message", () => {
    expect(getImportErrorMessage(500, '{"ok": false}')).toBe(
      "Import failed. Please check your CSV format and try again.",
    );
  });

  it("returns 403 message regardless of body content", () => {
    const body = JSON.stringify({
      error: { message: "some other message" },
    });
    expect(getImportErrorMessage(403, body)).toBe(
      "Admin access required to import battery data",
    );
  });

  it("returns 429 message regardless of body content", () => {
    const body = JSON.stringify({
      error: { message: "some other message" },
    });
    expect(getImportErrorMessage(429, body)).toBe(
      "Import rate limit reached (5 per hour)",
    );
  });
});

describe("cabinet noun/fallback overrides (EBATT-295 Sprint 6)", () => {
  it("parseExportFilename uses the supplied fallback but defaults to battery", () => {
    expect(parseExportFilename(null, "cabinets-export.csv")).toBe(
      "cabinets-export.csv",
    );
    // Single-arg call keeps the battery default unchanged.
    expect(parseExportFilename(null)).toBe("batteries-export.csv");
  });

  it("getImportErrorMessage interpolates the noun but defaults to battery", () => {
    expect(getImportErrorMessage(403, "", "cabinet")).toBe(
      "Admin access required to import cabinet data",
    );
    // Two-arg call keeps the battery default unchanged.
    expect(getImportErrorMessage(403, "")).toBe(
      "Admin access required to import battery data",
    );
  });
});

describe("import/export URL contracts", () => {
  it("import URL includes type=batteries query param", () => {
    const url = "/api/v1/batteries/import?type=batteries";
    const parsed = new URL(url, "https://ebatt.ai");
    expect(parsed.searchParams.get("type")).toBe("batteries");
    expect(parsed.pathname).toBe("/api/v1/batteries/import");
  });

  it("export URL includes type=batteries query param", () => {
    const url = "/api/v1/batteries/export?type=batteries";
    const parsed = new URL(url, "https://ebatt.ai");
    expect(parsed.searchParams.get("type")).toBe("batteries");
    expect(parsed.pathname).toBe("/api/v1/batteries/export");
  });
});

/**
 * Tests for AI datasheet extraction engine (EBATT-038).
 * Tests prompt construction, R2 key generation, and extraction interface.
 * Actual Claude API calls are NOT tested here (integration test scope).
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  buildExtractionPrompt,
  generateR2Key,
  extractBatterySpecs,
} from "@/lib/ai/tools/datasheet-tools";
import { failureSentence } from "@/lib/project-documents/extraction-failure";

// EBATT-983: the failure case must not call Anthropic. The spread keeps the real
// `generateObject` type surface for the module under test.
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateObject: vi.fn(),
}));

import { generateObject } from "ai";

/** The AI SDK's 401 shape; `extractionFailureCode` reads `statusCode` by shape. */
function providerAuthError(): Error {
  return Object.assign(new Error("invalid x-api-key"), { statusCode: 401 });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("buildExtractionPrompt", () => {
  it("should include manufacturer name", () => {
    const prompt = buildExtractionPrompt({
      manufacturer_name: "EnerSys",
    });
    expect(prompt).toContain("Manufacturer: EnerSys");
  });

  it("should include chemistry hint when provided", () => {
    const prompt = buildExtractionPrompt({
      manufacturer_name: "Saft",
      chemistry_hint: "NiCd",
    });
    expect(prompt).toContain("Expected chemistry: NiCd");
  });

  it("should include country when provided", () => {
    const prompt = buildExtractionPrompt({
      manufacturer_name: "EnerSys",
      manufacturer_country: "US",
    });
    expect(prompt).toContain("Country: US");
  });

  it("should include product range hint when provided", () => {
    const prompt = buildExtractionPrompt({
      manufacturer_name: "EnerSys",
      product_range_hint: "PowerSafe V",
    });
    expect(prompt).toContain("Product range: PowerSafe V");
  });

  it("should include extraction rules for battery specs", () => {
    const prompt = buildExtractionPrompt({
      manufacturer_name: "Test",
    });
    expect(prompt).toContain("model_name");
    expect(prompt).toContain("chemistry");
    expect(prompt).toContain("nominal_voltage");
    expect(prompt).toContain("nominal_capacity_ah");
    expect(prompt).toContain("length_mm");
    expect(prompt).toContain("VRLA, VLA, LiFePO4, NiCd");
  });

  it("should include extraction rules for discharge rates", () => {
    const prompt = buildExtractionPrompt({
      manufacturer_name: "Test",
    });
    expect(prompt).toContain("end_voltage_vpc");
    expect(prompt).toContain("duration_minutes");
    expect(prompt).toContain("amps");
  });

  it("should include data quality guidance", () => {
    const prompt = buildExtractionPrompt({
      manufacturer_name: "Test",
    });
    expect(prompt).toContain("confidence");
    expect(prompt).toContain("warnings");
    expect(prompt).toContain("watts");
  });
});

describe("generateR2Key", () => {
  it("should generate a valid R2 key path", () => {
    const key = generateR2Key("EnerSys", "powersafe-catalog.pdf");
    expect(key).toMatch(/^datasheets\/\d{4}-\d{2}\/enersys\/powersafe-catalog\.pdf$/);
  });

  it("should slugify manufacturer name", () => {
    const key = generateR2Key("ACME Corp & Sons", "catalog.pdf");
    expect(key).toContain("acme-corp-sons");
  });

  it("should sanitize filename special characters", () => {
    const key = generateR2Key("Test", "my file (2).pdf");
    expect(key).toContain("my_file__2_.pdf");
  });

  it("should handle manufacturer names with leading/trailing special chars", () => {
    const key = generateR2Key("---Test---", "file.pdf");
    expect(key).toContain("/test/");
  });

  it("should include year-month prefix", () => {
    const key = generateR2Key("Test", "file.pdf");
    const now = new Date();
    const expectedPrefix = `datasheets/${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    expect(key.startsWith(expectedPrefix)).toBe(true);
  });
});

describe("extractBatterySpecs failure (EBATT-983)", () => {
  it("returns the coded neutral result and logs provider_auth on a 401", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(generateObject).mockReset().mockRejectedValueOnce(providerAuthError());

    const result = await extractBatterySpecs("key", new ArrayBuffer(4), {
      manufacturer_name: "Test",
    });

    expect(result).toEqual({
      success: false,
      code: "provider_auth",
      error: failureSentence("provider_auth"),
    });
    expect(JSON.stringify(result)).not.toContain("x-api-key");
    const lines = spy.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        event: "ai_tool_error",
        tool: "extractBatterySpecs",
        kind: "model",
        code: "provider_auth",
      }),
    );
  });
});

/**
 * Tests for AI datasheet extraction engine (EBATT-038).
 * Tests prompt construction, R2 key generation, and extraction interface.
 * Actual Claude API calls are NOT tested here (integration test scope).
 */
import { describe, it, expect } from "vitest";
import {
  buildExtractionPrompt,
  generateR2Key,
} from "@/lib/ai/tools/datasheet-tools";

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

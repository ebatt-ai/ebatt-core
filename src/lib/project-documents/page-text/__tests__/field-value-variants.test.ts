/**
 * Tests for the value spellings and label variants (EBATT-954 Sprint 1).
 */
import { describe, it, expect } from "vitest";
import {
  FIELD_LABEL_VARIANTS,
  numberSpellings,
  valueCandidates,
} from "@/lib/project-documents/page-text/field-value-variants";
import {
  labelPattern,
  valuePattern,
} from "@/lib/project-documents/page-text/quote-locator";

describe("numberSpellings", () => {
  it("adds the comma-grouped spelling only for integers >= 1000", () => {
    expect(numberSpellings(2500)).toEqual(["2500", "2,500"]);
    expect(numberSpellings(2.5)).toEqual(["2.5"]);
    expect(numberSpellings(999)).toEqual(["999"]);
  });
});

describe("valuePattern", () => {
  it("matches both numeral spellings with a unit and rejects other numbers", () => {
    const watt = valuePattern(2500, "W");
    expect(watt).not.toBeNull();
    expect(watt?.test("2500 W")).toBe(true);
    expect(watt?.test("2,500 W")).toBe(true);
    expect(watt?.test("12500 W")).toBe(false);
    expect(watt?.test("2500 kW")).toBe(false);
    expect(valuePattern(2.5, "kW")?.test("2.5 kW")).toBe(true);
    expect(valuePattern(108, "V")?.test("108 VDC")).toBe(true);
  });
});

describe("valueCandidates", () => {
  it("adds the factor and percentage for design margin", () => {
    const fromPercent = valueCandidates({ key: "designMarginPercent", unit: "%" }, 15, {});
    expect(fromPercent).toContainEqual({ value: 1.15 });
    const fromFactor = valueCandidates({ key: "designMarginPercent", unit: "%" }, 1.15, {});
    expect(fromFactor).toContainEqual({ value: 15, unit: "%" });
    expect(fromFactor).toContainEqual({ value: 1.15 });
  });

  it("derives watt and kilowatt spellings only when the voltage is present", () => {
    const withVoltage = valueCandidates(
      { key: "totalContinuousLoad", unit: "A" },
      23.15,
      { systemVoltage: 108 },
    );
    expect(withVoltage).toContainEqual({ value: 2500, unit: "W" });
    expect(withVoltage).toContainEqual({ value: 2.5, unit: "kW" });
    const withoutVoltage = valueCandidates({ key: "totalContinuousLoad", unit: "A" }, 23.15, {});
    expect(withoutVoltage).toHaveLength(1);
    expect(withoutVoltage[0]).toEqual({ value: 23.15, unit: "A" });
  });

  it("lists the three labelled fields #3181 reports", () => {
    expect(FIELD_LABEL_VARIANTS.designMarginPercent).toContain("design margin");
    expect(FIELD_LABEL_VARIANTS.totalContinuousLoad).toContain("standing load");
    expect(FIELD_LABEL_VARIANTS.ambientTemperature).toContain("temperature correction basis");
  });
});

describe("labelPattern", () => {
  it("matches the basis label and not the ambient range", () => {
    const pattern = labelPattern(["temperature correction basis", "sizing basis"]);
    expect(pattern).not.toBeNull();
    expect(pattern?.test("Temperature correction basis")).toBe(true);
    expect(pattern?.test("Ambient temperature range")).toBe(false);
    expect(labelPattern([])).toBeNull();
  });
});

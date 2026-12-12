/**
 * EBATT-718 Sprint 2, SPEC §5 Sprint 2 cases 1–4: the pure assembly in `compare.ts`
 * (`pickExtractedModel`, `summarise`, `compareBatteryWithReading`). No database, no mocks.
 */
import { describe, expect, it } from "vitest";
import type { ExtractedBatteryInput, ExtractedDatasheet } from "@/lib/import-export/extraction-schemas";
import { compareBatteryWithReading, pickExtractedModel, summarise } from "../compare";
import { MACHINE_READ_LABEL, type StoredBattery } from "../types";

function battery(overrides: Partial<ExtractedBatteryInput> = {}): ExtractedBatteryInput {
  return {
    model_name: "S512/100",
    product_range: "S-series",
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 200,
    weight_kg: 60,
    length_mm: 500,
    width_mm: 200,
    height_mm: 250,
    design_life_years: 12,
    ...overrides,
  };
}

const stored: StoredBattery = {
  id: "7180001",
  name: "S512/100",
  manufacturerName: "Eltek",
  attested: {
    manufacturer_id: null,
    model_name: "S512/100",
    product_range: "S-series",
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 200,
    weight_kg: 60,
    length_mm: 500,
    width_mm: 200,
    height_mm: 250,
    design_life_years: 12,
    capacity_rate_hours: 10,
    end_cell_voltage: 1.8,
    capacity_ref_temp_c: 25,
  },
  dischargeRates: [
    { endVoltageVpc: 1.8, durationMinutes: 60, amps: 40 },
    { endVoltageVpc: 1.8, durationMinutes: 120, amps: 20 },
    { endVoltageVpc: 1.75, durationMinutes: 240, amps: 10 },
    { endVoltageVpc: 1.65, durationMinutes: 480, amps: 6 },
    { endVoltageVpc: 1.7, durationMinutes: 300, amps: 8 },
  ],
};

/** Deliberately unsorted: product_range unread, chemistry differs, a stored cell the reading lacks. */
const datasheet: ExtractedDatasheet = {
  manufacturer: { name: "Eltek" },
  batteries: [
    battery({
      product_range: undefined,
      chemistry: "LiFePO4",
      design_life_years: undefined,
    }),
  ],
  dischargeRates: [
    { model_name: "S512/100", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 50 },
    { model_name: "S512/100", end_voltage_vpc: 1.7, duration_minutes: 300, amps: 9 },
    { model_name: "S512/100", end_voltage_vpc: 1.8, duration_minutes: 120, amps: 20 },
    { model_name: "S512/100", end_voltage_vpc: 1.75, duration_minutes: 240, amps: 10 },
    { model_name: "S512/100", end_voltage_vpc: 1.6, duration_minutes: 600, amps: 4 },
  ],
  confidence: 0.9,
  warnings: [],
  pageCount: 4,
};

const picked = { kind: "picked" as const, battery: datasheet.batteries[0], rates: datasheet.dischargeRates };

describe("compareBatteryWithReading ordering", () => {
  it("should order fields differs, missing, equal and cells differs, extracted_only, missing, equal", () => {
    const comparison = compareBatteryWithReading(stored, datasheet, picked, {
      id: 7180001,
      status: "review",
      filename: "enersys.pdf",
      confidence: 0.9,
      pageCount: 4,
    });

    expect(comparison.fields.map((field) => field.column)).toEqual([
      "chemistry",
      "product_range",
      "design_life_years",
      "capacity_rate_hours",
      "end_cell_voltage",
      "capacity_ref_temp_c",
      "manufacturer_id",
      "model_name",
      "nominal_voltage",
      "cell_count",
      "nominal_capacity_ah",
      "weight_kg",
      "length_mm",
      "width_mm",
      "height_mm",
    ]);
    expect(comparison.fields.slice(0, 6).map((field) => field.verdict)).toEqual([
      "differs",
      "missing",
      "missing",
      "missing",
      "missing",
      "missing",
    ]);

    // Differs (voltage then minutes), extracted_only, missing, equal (voltage then minutes).
    expect(comparison.cells.map((cell) => [cell.verdict, cell.endVoltageVpc, cell.durationMinutes])).toEqual([
      ["differs", 1.7, 300],
      ["differs", 1.8, 60],
      ["extracted_only", 1.6, 600],
      ["missing", 1.65, 480],
      ["equal", 1.75, 240],
      ["equal", 1.8, 120],
    ]);
    expect(comparison.counts).toEqual({
      fields: { differs: 1, missing: 5, extractedOnly: 0, equal: 9 },
      cells: { differs: 2, missing: 1, extractedOnly: 1, equal: 2 },
    });
    expect(comparison.label).toBe(MACHINE_READ_LABEL);
    expect(comparison.extractedModel).toBe("S512/100");
    expect(comparison.extraction).toEqual({ status: "review", filename: "enersys.pdf", confidence: 0.9, pageCount: 4 });
  });

  it("should not mutate the stored table or the datasheet cells", () => {
    const storedOrder = stored.dischargeRates.map((rate) => `${rate.endVoltageVpc}/${rate.durationMinutes}`);
    const readOrder = datasheet.dischargeRates.map((rate) => `${rate.end_voltage_vpc}/${rate.duration_minutes}`);
    compareBatteryWithReading(stored, datasheet, picked, {
      id: 1,
      status: "review",
      filename: "f.pdf",
      confidence: null,
      pageCount: null,
    });
    expect(stored.dischargeRates.map((rate) => `${rate.endVoltageVpc}/${rate.durationMinutes}`)).toEqual(storedOrder);
    expect(datasheet.dischargeRates.map((rate) => `${rate.end_voltage_vpc}/${rate.duration_minutes}`)).toEqual(readOrder);
  });
});

describe("summarise", () => {
  it("should state one difference and the unread count without claiming verification", () => {
    const text = summarise({ differs: 1, missing: 4, extractedOnly: 0, equal: 10 }, { differs: 0, missing: 0, extractedOnly: 0, equal: 6 });
    expect(text).toBe("1 difference found by the machine reading; 4 values it did not read");
    expect(text).not.toMatch(/\bverified\b/i);
  });

  it("should state no differences, and the singular unread value", () => {
    expect(summarise({ differs: 0, missing: 0, extractedOnly: 0, equal: 15 }, { differs: 0, missing: 0, extractedOnly: 0, equal: 6 })).toBe(
      "No differences found by the machine reading",
    );
    expect(summarise({ differs: 0, missing: 1, extractedOnly: 0, equal: 14 }, { differs: 0, missing: 0, extractedOnly: 0, equal: 6 })).toBe(
      "No differences found by the machine reading; 1 value it did not read",
    );
  });

  it("should count an extracted-only cell as a difference", () => {
    const text = summarise({ differs: 0, missing: 0, extractedOnly: 0, equal: 15 }, { differs: 0, missing: 0, extractedOnly: 2, equal: 4 });
    expect(text).toBe("2 differences found by the machine reading");
    expect(text).not.toMatch(/\bverified\b/i);
  });
});

describe("pickExtractedModel", () => {
  const twoModels: ExtractedDatasheet = {
    manufacturer: { name: "Eltek" },
    batteries: [battery({ model_name: "Model A" }), battery({ model_name: "Model B" })],
    dischargeRates: [
      { model_name: "Model A", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 40 },
      { model_name: "Model A", end_voltage_vpc: 1.75, duration_minutes: 120, amps: 20 },
      { model_name: "Model B", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 10 },
    ],
    confidence: 0.9,
    warnings: [],
  };

  it("should pick one model under the text rule and return only its rates", () => {
    const outcome = pickExtractedModel(twoModels, "  model   a ");
    expect(outcome.kind).toBe("picked");
    if (outcome.kind !== "picked") throw new Error("expected a pick");
    expect(outcome.battery.model_name).toBe("Model A");
    expect(outcome.rates.map((rate) => rate.amps)).toEqual([40, 20]);
  });

  it("should return the unique model list when no model matches", () => {
    expect(pickExtractedModel(twoModels, "Model C")).toEqual({ kind: "no_single_match", models: ["Model A", "Model B"] });
  });

  it("should return the unique model list when the name matches twice", () => {
    const duplicate: ExtractedDatasheet = { ...twoModels, batteries: [battery({ model_name: "Model A" }), battery({ model_name: "Model A" }), battery({ model_name: "Model B" })] };
    expect(pickExtractedModel(duplicate, "Model A")).toEqual({ kind: "no_single_match", models: ["Model A", "Model B"] });
  });
});

describe("compareBatteryWithReading warnings", () => {
  it("should keep the reading's warnings first and append the repeated-cell warning", () => {
    const repeated: ExtractedDatasheet = {
      manufacturer: { name: "Eltek" },
      batteries: [battery()],
      dischargeRates: [
        { model_name: "S512/100", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 40 },
        { model_name: "S512/100", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 41 },
      ],
      confidence: 0.8,
      warnings: ["reading warning"],
    };
    const comparison = compareBatteryWithReading(
      { ...stored, dischargeRates: [{ endVoltageVpc: 1.8, durationMinutes: 60, amps: 40 }] },
      repeated,
      { kind: "picked", battery: repeated.batteries[0], rates: repeated.dischargeRates },
      { id: 7, status: "review", filename: "f.pdf", confidence: 0.8, pageCount: null },
    );
    expect(comparison.warnings[0]).toBe("reading warning");
    expect(comparison.warnings).toHaveLength(2);
    expect(comparison.warnings[1]).toContain("more than once");
    expect(comparison.label).toBe(MACHINE_READ_LABEL);
    expect(comparison.extractedModel).toBe("S512/100");
    expect(comparison.counts.cells).toEqual({ differs: 0, missing: 0, extractedOnly: 0, equal: 1 });
  });
});

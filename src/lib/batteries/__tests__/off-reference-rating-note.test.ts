/**
 * EBATT-990 Sprint 1 — the one rating-basis disclosure sentence. It returns the
 * exact stored-value string for a non-10-hour basis, nothing for a 10-hour or
 * absent basis, and `generateReasoning` places it straight after the capacity
 * margin line unless a 25 °C conversion line speaks instead (EBATT-804).
 */
import { describe, it, expect } from "vitest";
import type { BatteryRow } from "@/lib/batteries/schemas";
import type { Configuration } from "@/lib/batteries/selection-schemas";
import type { DischargeChecks } from "@/lib/batteries/discharge-adequacy";
import {
  offReferenceRatingNote,
  generateReasoning,
  REFERENCE_RATE_HOURS,
} from "@/lib/batteries/selection-reasoning";

const EXACT_12_100G =
  "Rated 100 Ah at 20 h to 1.75 V/cell at 20 °C; compared on the printed rating, not a 10-hour rating.";

function battery(overrides: Partial<BatteryRow> = {}): BatteryRow {
  return {
    id: 1,
    manufacturer: "EverExceed",
    model_name: "12-100G",
    product_range: "EE Deep Cycle Gel Range",
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 100,
    weight_kg: 30,
    dimensions: { length_mm: 330, width_mm: 171, height_mm: 214 },
    design_life_years: 12,
    rating_basis: { capacity_rate_hours: 20, end_cell_voltage: 1.75, capacity_ref_temp_c: 20 },
    ...overrides,
  };
}

const CONFIG: Configuration = {
  cellsInSeries: 6,
  stringsInParallel: 1,
  totalUnits: 6,
  totalWeightKg: 30,
  providedCapacityAh: 100,
  capacityMarginPercent: 0,
};

const NO_CHECKS: DischargeChecks = {
  peak: { input: null, verdict: { status: "not-applicable" } },
  continuous: { input: null, verdict: { status: "not-applicable" } },
};

describe("offReferenceRatingNote (EBATT-990)", () => {
  it("should print the stored 12-100G values exactly, without rounding 1.75 to 1.8", () => {
    expect(offReferenceRatingNote(battery())).toBe(EXACT_12_100G);
    expect(offReferenceRatingNote(battery())).not.toContain("1.8");
  });

  it("should return null for a 10-hour basis", () => {
    expect(
      offReferenceRatingNote(
        battery({ rating_basis: { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 } }),
      ),
    ).toBeNull();
  });

  it("should return null for a null basis", () => {
    expect(offReferenceRatingNote(battery({ rating_basis: null }))).toBeNull();
  });

  it("should return null for an absent basis", () => {
    const { rating_basis: _unused, ...withoutBasis } = battery();
    expect(offReferenceRatingNote(withoutBasis)).toBeNull();
  });

  it("should name the 10-hour reference as the comparison constant", () => {
    expect(REFERENCE_RATE_HOURS).toBe(10);
  });
});

describe("generateReasoning rating-basis placement (EBATT-990)", () => {
  it("should push the note straight after the capacity-margin line for a VRLA 20-hour row", () => {
    const reasons = generateReasoning(battery(), CONFIG, NO_CHECKS);
    expect(reasons[0]).toContain("capacity margin");
    expect(reasons[1]).toBe(EXACT_12_100G);
  });

  it("should not push the note when the 25 °C conversion line speaks instead", () => {
    // A VLA row at 20 °C is converted (factor 1.056): the EBATT-804 line is the
    // disclosure, so the rating note must not also appear.
    const vla = battery({
      chemistry: "VLA",
      model_name: "OPzS-100",
      rating_basis: { capacity_rate_hours: 20, end_cell_voltage: 1.75, capacity_ref_temp_c: 20 },
    });
    const reasons = generateReasoning(vla, CONFIG, NO_CHECKS);
    expect(reasons).not.toContain(EXACT_12_100G);
    expect(reasons.some((r) => r.includes("Capacity compared on the IEEE 485 25 °C basis"))).toBe(true);
  });
});

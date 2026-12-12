/**
 * OD-39 rating basis (EBATT-725 Sprint 3, spec §4.2 and §5-Sprint-3 cases
 * 1-2): the three column names, the bounds and messages of each CSV field,
 * the scale-then-round behaviour (A6: a half rounds toward +∞, so -12.25 at
 * one decimal is -12.2) and the "all three or none" test the custodian import
 * uses. Pure module, no D1, no mocks.
 */
import { describe, expect, it } from "vitest";
import {
  missingRatingBasisFields,
  RATING_BASIS_FIELDS,
  ratingBasisCsvFields,
  roundRatingBasis,
} from "../rating-basis";

/** Parse one CSV cell through its field schema; returns the value or an error message. */
function parseCell(
  field: (typeof RATING_BASIS_FIELDS)[number],
  cell: string,
): { value?: number; message?: string } {
  const result = ratingBasisCsvFields[field].safeParse(cell);
  if (result.success) return { value: result.data };
  return { message: result.error.issues[0]?.message };
}

describe("rating-basis (EBATT-725 Sprint 3)", () => {
  it("names the three OD-39 columns in rate/voltage/temperature order", () => {
    expect(RATING_BASIS_FIELDS).toEqual([
      "capacity_rate_hours",
      "end_cell_voltage",
      "capacity_ref_temp_c",
    ]);
  });

  it("capacity_rate_hours coerces, bounds 0.01-240 and rounds to 3 decimals", () => {
    expect(parseCell("capacity_rate_hours", "8").value).toBe(8);
    expect(parseCell("capacity_rate_hours", "0.01").value).toBe(0.01);
    expect(parseCell("capacity_rate_hours", "240").value).toBe(240);
    expect(parseCell("capacity_rate_hours", "7.12349").value).toBe(7.123);

    expect(parseCell("capacity_rate_hours", "0").value).toBeUndefined();
    expect(parseCell("capacity_rate_hours", "241").value).toBeUndefined();
    expect(parseCell("capacity_rate_hours", "241").message).toContain("0.01 to 240");
  });

  it("end_cell_voltage coerces, bounds 0.8-2.1 and names the per-cell unit", () => {
    expect(parseCell("end_cell_voltage", "1.80").value).toBe(1.8);
    expect(parseCell("end_cell_voltage", "1.8004").value).toBe(1.8);
    expect(parseCell("end_cell_voltage", "0.8").value).toBe(0.8);
    expect(parseCell("end_cell_voltage", "2.10").value).toBe(2.1);

    expect(parseCell("end_cell_voltage", "0.79").value).toBeUndefined();
    expect(parseCell("end_cell_voltage", "2.11").value).toBeUndefined();
    const blockMessage = parseCell("end_cell_voltage", "10.5").message;
    expect(blockMessage).toContain("volts per cell");
    expect(blockMessage).toContain("not per block");
  });

  it("capacity_ref_temp_c coerces, bounds -20-50, rounds to 1 decimal and rounds a half toward +∞", () => {
    expect(parseCell("capacity_ref_temp_c", "25").value).toBe(25);
    expect(parseCell("capacity_ref_temp_c", "24.96").value).toBe(25);
    expect(parseCell("capacity_ref_temp_c", "50").value).toBe(50);
    expect(parseCell("capacity_ref_temp_c", "-20").value).toBe(-20);
    // A6: Math.round(-122.5) is -122, so -12.25 stores as -12.2, not -12.3.
    expect(parseCell("capacity_ref_temp_c", "-12.25").value).toBe(-12.2);

    expect(parseCell("capacity_ref_temp_c", "-21").value).toBeUndefined();
    expect(parseCell("capacity_ref_temp_c", "77").value).toBeUndefined();
    expect(parseCell("capacity_ref_temp_c", "77").message).toContain("-20 to 50");
  });

  it("missingRatingBasisFields reports absent or null fields in column order and keeps a stated zero", () => {
    expect(missingRatingBasisFields({})).toEqual([
      "capacity_rate_hours",
      "end_cell_voltage",
      "capacity_ref_temp_c",
    ]);
    expect(
      missingRatingBasisFields({
        capacity_rate_hours: 8,
        end_cell_voltage: 1.8,
        capacity_ref_temp_c: 25,
      }),
    ).toEqual([]);
    expect(
      missingRatingBasisFields({
        capacity_rate_hours: 8,
        end_cell_voltage: null,
        capacity_ref_temp_c: 25,
      }),
    ).toEqual(["end_cell_voltage"]);
    expect(
      missingRatingBasisFields({
        capacity_rate_hours: 8,
        end_cell_voltage: 1.8,
        capacity_ref_temp_c: 0,
      }),
    ).toEqual([]);
  });

  it("roundRatingBasis rounds rate and voltage to 3 decimals and temperature to 1 (case 9)", () => {
    expect(roundRatingBasis({ rateHours: 8.00049, endCellVoltage: 1.80051, refTempC: 25.04 })).toEqual(
      { rateHours: 8, endCellVoltage: 1.801, refTempC: 25 },
    );
  });
});

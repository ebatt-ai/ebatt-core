/**
 * EBATT-718 Sprint 1 (SPEC §5 Sprint 1, cases 7–10): the discharge-cell comparison — matching,
 * the one-difference case, key rounding, missing and extracted-only cells, duplicate read keys.
 * Pure vitest — no mocks, no I/O.
 */
import { describe, expect, it } from "vitest";
import type { ExtractedDischargeRateInput } from "@/lib/import-export/extraction-schemas";
import { cellKey, compareCells } from "../cells";
import type { CellComparison, StoredDischargeRate } from "../types";

const STORED_CELLS: readonly StoredDischargeRate[] = [
  { endVoltageVpc: 1.8, durationMinutes: 15, amps: 400 },
  { endVoltageVpc: 1.8, durationMinutes: 30, amps: 250 },
  { endVoltageVpc: 1.8, durationMinutes: 60, amps: 121 },
  { endVoltageVpc: 1.8, durationMinutes: 120, amps: 70 },
  { endVoltageVpc: 1.75, durationMinutes: 180, amps: 50 },
  { endVoltageVpc: 1.75, durationMinutes: 240, amps: 40 },
];

/** The same six cells in a different order, the 60-minute current 2 % high. */
const READ_CELLS: readonly ExtractedDischargeRateInput[] = [
  { model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.75, duration_minutes: 240, amps: 40, source_page: 3 },
  { model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 123.42, source_page: 4 },
  { model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.8, duration_minutes: 15, amps: 400, source_page: 3 },
  { model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.8, duration_minutes: 120, amps: 70, source_page: 3 },
  { model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.8, duration_minutes: 30, amps: 250, source_page: 3 },
  { model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.75, duration_minutes: 180, amps: 50, source_page: 3 },
];

function findCell(cells: CellComparison[], endVoltageVpc: number, durationMinutes: number): CellComparison {
  const found = cells.find((cell) => cell.endVoltageVpc === endVoltageVpc && cell.durationMinutes === durationMinutes);
  if (found === undefined) throw new Error(`no compared cell for ${endVoltageVpc} V / ${durationMinutes} min`);
  return found;
}

describe("cell comparison (SPEC §5 Sprint 1)", () => {
  it("case 7: six stored cells, five equal and the 2 % current differs, in stored order", () => {
    const { cells, warnings } = compareCells(STORED_CELLS, READ_CELLS);
    expect(warnings).toEqual([]);
    expect(cells).toHaveLength(6);

    // Stored order is preserved, not the reading's order.
    expect(cells.map((cell) => [cell.endVoltageVpc, cell.durationMinutes])).toEqual(
      STORED_CELLS.map((cell) => [cell.endVoltageVpc, cell.durationMinutes]),
    );

    expect(cells.filter((cell) => cell.verdict === "equal")).toHaveLength(5);
    const differs = cells.filter((cell) => cell.verdict === "differs");
    expect(differs).toHaveLength(1);
    expect(differs[0].endVoltageVpc).toBe(1.8);
    expect(differs[0].durationMinutes).toBe(60);
    expect(differs[0].storedAmps).toBe(121);
    expect(differs[0].extractedAmps).toBe(123.42);
    expect(differs[0].page).toBe(4);
  });

  it("case 8: cells match on end voltage rounded to millivolts, so 1.8 matches 1.80 and not 1.81", () => {
    expect(cellKey(1.8, 60)).toBe(cellKey(1.8, 60));
    // Rounded to millivolts: 1.8000000001 is the same key as 1.8, 1.81 is not.
    expect(cellKey(1.8, 60)).toBe(cellKey(1.8000000001, 60));
    expect(cellKey(1.8, 60)).not.toBe(cellKey(1.81, 60));

    const rounded = compareCells(
      [{ endVoltageVpc: 1.8, durationMinutes: 60, amps: 121 }],
      [{ model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 121 }],
    );
    expect(rounded.cells).toHaveLength(1);
    expect(rounded.cells[0].verdict).toBe("equal");

    const apart = compareCells(
      [{ endVoltageVpc: 1.8, durationMinutes: 60, amps: 121 }],
      [{ model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.81, duration_minutes: 60, amps: 121 }],
    );
    expect(findCell(apart.cells, 1.8, 60).verdict).toBe("missing");
    expect(findCell(apart.cells, 1.81, 60).verdict).toBe("extracted_only");
  });

  it("case 9: a stored cell the reading lacks is missing; a read cell the table lacks is extracted_only", () => {
    const { cells } = compareCells(
      [{ endVoltageVpc: 1.8, durationMinutes: 60, amps: 121 }],
      [{ model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.8, duration_minutes: 30, amps: 250, source_page: 5 }],
    );
    const missing = findCell(cells, 1.8, 60);
    expect(missing.verdict).toBe("missing");
    expect(missing.storedAmps).toBe(121);
    expect(missing.extractedAmps).toBeNull();
    expect(missing.page).toBeNull();

    const extractedOnly = findCell(cells, 1.8, 30);
    expect(extractedOnly.verdict).toBe("extracted_only");
    expect(extractedOnly.storedAmps).toBeNull();
    expect(extractedOnly.extractedAmps).toBe(250);
    expect(extractedOnly.page).toBe(5);
  });

  it("case 10: a read key listed twice keeps its first value and warns once with voltage and minutes", () => {
    const { cells, warnings } = compareCells(
      [{ endVoltageVpc: 1.8, durationMinutes: 60, amps: 121 }],
      [
        { model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 121 },
        { model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 130 },
      ],
    );
    expect(cells).toHaveLength(1);
    expect(cells[0].verdict).toBe("equal");
    expect(cells[0].extractedAmps).toBe(121);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("1.8");
    expect(warnings[0]).toContain("60");
  });
});

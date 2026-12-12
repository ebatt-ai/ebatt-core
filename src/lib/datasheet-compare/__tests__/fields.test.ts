/**
 * EBATT-718 Sprint 1 (SPEC §5 Sprint 1, cases 1–6): the field comparison's tolerances, text rule,
 * verdict precedence, manufacturer handling and page numbers. Pure vitest — no mocks, no I/O.
 */
import { describe, expect, it } from "vitest";
import type { ExtractedBatteryInput } from "@/lib/import-export/extraction-schemas";
import { BATTERIES_DESCRIPTOR } from "@/lib/catalogue-review/descriptors/batteries";
import { compareFields, FIELD_RULES, judge, normaliseText, withinTolerance } from "../fields";
import {
  FLOAT_ALLOWANCE,
  KEY_VOLTAGE_DECIMALS,
  MILLIMETRE_TOLERANCE,
  RELATIVE_FLOOR,
  RELATIVE_TOLERANCE,
  VOLTAGE_TOLERANCE_V,
  type FieldComparison,
  type StoredBattery,
} from "../types";

const STORED: StoredBattery = {
  id: "7180001",
  name: "PowerSafe VE 2V 200",
  manufacturerName: "EnerSys",
  attested: {
    manufacturer_id: 7180000,
    model_name: "PowerSafe VE 2V 200",
    product_range: "PowerSafe VE",
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 200,
    weight_kg: 14.2,
    length_mm: 103,
    width_mm: 206,
    height_mm: 360,
    design_life_years: 20,
    capacity_rate_hours: 10,
    end_cell_voltage: 1.8,
    capacity_ref_temp_c: 25,
  },
  dischargeRates: [],
};

const READ: ExtractedBatteryInput = {
  model_name: "PowerSafe VE 2V 200",
  product_range: "PowerSafe VE",
  chemistry: "VRLA",
  nominal_voltage: 12,
  cell_count: 6,
  nominal_capacity_ah: 200,
  weight_kg: 14.2,
  length_mm: 103,
  width_mm: 206,
  height_mm: 360,
  design_life_years: 20,
  source_page: 2,
};

const READ_NO_PAGE: ExtractedBatteryInput = {
  model_name: "PowerSafe VE 2V 200",
  product_range: "PowerSafe VE",
  chemistry: "VRLA",
  nominal_voltage: 12,
  cell_count: 6,
  nominal_capacity_ah: 200,
  weight_kg: 14.2,
  length_mm: 103,
  width_mm: 206,
  height_mm: 360,
  design_life_years: 20,
};

function row(rows: FieldComparison[], column: string): FieldComparison {
  const found = rows.find((candidate) => candidate.column === column);
  if (found === undefined) throw new Error(`no compared row for ${column}`);
  return found;
}

describe("field comparison (SPEC §5 Sprint 1)", () => {
  it("case 1: FIELD_RULES keys equal the descriptor columns in both directions, and compareFields returns every column in descriptor order", () => {
    const ruleKeys = Object.keys(FIELD_RULES).sort();
    const descriptorKeys = BATTERIES_DESCRIPTOR.columns.map((column) => column.column).sort();
    expect(ruleKeys).toEqual(descriptorKeys);

    const rows = compareFields(STORED, READ, "EnerSys");
    expect(rows).toHaveLength(15);
    expect(rows.map((r) => r.column)).toEqual(BATTERIES_DESCRIPTOR.columns.map((column) => column.column));
    for (const column of BATTERIES_DESCRIPTOR.columns) {
      const compared = row(rows, column.column);
      expect(compared.label).toBe(column.label);
      expect(compared.unit).toBe(column.unit);
    }
  });

  it("case 2: each numeric tolerance holds at its bound and fails just past it", () => {
    // The constants themselves, pinned so an edit cannot drag the boundary tests with it.
    expect(VOLTAGE_TOLERANCE_V).toBe(0.005);
    expect(RELATIVE_TOLERANCE).toBe(0.005);
    expect(RELATIVE_FLOOR).toBe(0.01);
    expect(MILLIMETRE_TOLERANCE).toBe(1);
    expect(FLOAT_ALLOWANCE).toBe(1e-9);
    expect(KEY_VOLTAGE_DECIMALS).toBe(3);

    expect(withinTolerance("voltage", 12.0, 12.005)).toBe(true);
    expect(withinTolerance("voltage", 12.0, 12.006)).toBe(false);
    expect(withinTolerance("relative", 100, 100.5)).toBe(true);
    expect(withinTolerance("relative", 100, 100.6)).toBe(false);
    expect(withinTolerance("relative", 1.0, 1.01)).toBe(true);
    expect(withinTolerance("relative", 1.0, 1.011)).toBe(false);
    expect(withinTolerance("millimetre", 171, 172)).toBe(true);
    expect(withinTolerance("millimetre", 171, 173)).toBe(false);
    expect(withinTolerance("exact", 6, 6)).toBe(true);
    expect(withinTolerance("exact", 6, 7)).toBe(false);
  });

  it("case 3: the text rule trims, collapses whitespace and ignores case, and still separates different values", () => {
    expect(normaliseText("PowerSafe  VE 2V 200 ")).toBe("powersafe ve 2v 200");
    expect(judge("text", "PowerSafe  VE 2V 200 ", "powersafe ve 2v 200")).toBe("equal");
    expect(judge("text", "VRLA", "VLA")).toBe("differs");
  });

  it("case 4: verdict precedence — not read wins, then stored empty, then type, then tolerance", () => {
    const storedNoLife: StoredBattery = {
      ...STORED,
      attested: { ...STORED.attested, design_life_years: null, product_range: null },
    };
    const readNoLife: ExtractedBatteryInput = {
      model_name: READ.model_name,
      product_range: READ.product_range,
      chemistry: READ.chemistry,
      nominal_voltage: READ.nominal_voltage,
      cell_count: READ.cell_count,
      nominal_capacity_ah: READ.nominal_capacity_ah,
      weight_kg: READ.weight_kg,
      length_mm: READ.length_mm,
      width_mm: READ.width_mm,
      height_mm: READ.height_mm,
      source_page: 2,
    };
    const rows = compareFields(storedNoLife, readNoLife, "EnerSys");

    // Absent from the reading → missing, even though the stored value is also null.
    expect(row(rows, "design_life_years").verdict).toBe("missing");
    expect(row(rows, "design_life_years").stored).toBeNull();
    expect(row(rows, "design_life_years").extracted).toBeNull();

    // The extraction has no field for the rating basis: missing with values on both sides.
    for (const column of ["capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c"]) {
      expect(row(rows, column).stored).not.toBeNull();
      expect(row(rows, column).verdict).toBe("missing");
    }

    // Stored empty with a reading → differs.
    expect(row(rows, "product_range").stored).toBeNull();
    expect(row(rows, "product_range").extracted).toBe("PowerSafe VE");
    expect(row(rows, "product_range").verdict).toBe("differs");

    // A number on the stored side against a string on the read side → differs.
    expect(judge("voltage", 12, "12")).toBe("differs");
  });

  it("case 5: the manufacturer row compares the brand name, never manufacturer_id", () => {
    const rows = compareFields(STORED, READ, "EnerSys");
    const manufacturer = row(rows, "manufacturer_id");
    expect(manufacturer.stored).toBe("EnerSys");
    expect(manufacturer.stored).not.toBe(7180000);
    expect(manufacturer.extracted).toBe("EnerSys");
    expect(manufacturer.verdict).toBe("equal");

    const other = row(compareFields(STORED, READ, "Panasonic"), "manufacturer_id");
    expect(other.extracted).toBe("Panasonic");
    expect(other.verdict).toBe("differs");
  });

  it("case 6: every field carries the reading's source_page, or null when it has none", () => {
    for (const compared of compareFields(STORED, READ, "EnerSys")) {
      expect(compared.page).toBe(2);
    }
    for (const compared of compareFields(STORED, READ_NO_PAGE, "EnerSys")) {
      expect(compared.page).toBeNull();
    }
  });
});

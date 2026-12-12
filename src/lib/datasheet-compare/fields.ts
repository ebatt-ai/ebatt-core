/**
 * EBATT-718 Sprint 1 (mt-dv MT_DV_S11, DV-9), SPEC §2.4 and §4.2: the field-by-field comparison of
 * a stored battery's attested values with one machine-read model. Pure: it reads its arguments and
 * writes nothing. The reading is an aid, never evidence, and every machine-read value is unverified.
 */
import { BATTERIES_DESCRIPTOR } from "@/lib/catalogue-review/descriptors/batteries";
import type { AttestedValue } from "@/lib/catalogue-review/types";
import type { ExtractedBatteryInput } from "@/lib/import-export/extraction-schemas";
import {
  FLOAT_ALLOWANCE,
  MILLIMETRE_TOLERANCE,
  RELATIVE_FLOOR,
  RELATIVE_TOLERANCE,
  VOLTAGE_TOLERANCE_V,
  type CompareVerdict,
  type FieldComparison,
  type StoredBattery,
  type ToleranceKind,
} from "./types";

type ExtractedSource = keyof ExtractedBatteryInput | "manufacturer" | null;

/** Spec §2.4. One entry per BATTERIES_DESCRIPTOR column; a test pins the key sets equal. */
export const FIELD_RULES: Readonly<Record<string, { tolerance: ToleranceKind; source: ExtractedSource }>> = {
  manufacturer_id: { tolerance: "text", source: "manufacturer" },
  model_name: { tolerance: "text", source: "model_name" },
  product_range: { tolerance: "text", source: "product_range" },
  chemistry: { tolerance: "text", source: "chemistry" },
  nominal_voltage: { tolerance: "voltage", source: "nominal_voltage" },
  cell_count: { tolerance: "exact", source: "cell_count" },
  nominal_capacity_ah: { tolerance: "relative", source: "nominal_capacity_ah" },
  weight_kg: { tolerance: "relative", source: "weight_kg" },
  length_mm: { tolerance: "millimetre", source: "length_mm" },
  width_mm: { tolerance: "millimetre", source: "width_mm" },
  height_mm: { tolerance: "millimetre", source: "height_mm" },
  design_life_years: { tolerance: "exact", source: "design_life_years" },
  capacity_rate_hours: { tolerance: "not_extracted", source: null },
  end_cell_voltage: { tolerance: "not_extracted", source: null },
  capacity_ref_temp_c: { tolerance: "not_extracted", source: null },
};

/** The text rule: trim, collapse inner whitespace, ignore case (SPEC §2.4). */
export function normaliseText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/** One numeric tolerance of SPEC §2.4, with a 1e-9 allowance for binary rounding on the bound. */
export function withinTolerance(
  kind: "exact" | "voltage" | "relative" | "millimetre",
  stored: number,
  read: number,
): boolean {
  const gap = Math.abs(stored - read);
  switch (kind) {
    case "exact":
      return gap === 0;
    case "voltage":
      return gap <= VOLTAGE_TOLERANCE_V + FLOAT_ALLOWANCE;
    case "millimetre":
      return gap <= MILLIMETRE_TOLERANCE + FLOAT_ALLOWANCE;
    case "relative":
      return gap <= Math.max(RELATIVE_FLOOR, RELATIVE_TOLERANCE * Math.abs(stored)) + FLOAT_ALLOWANCE;
  }
}

/** Spec §2.4 verdict rules, in order: not read → missing; stored empty → differs; type or tolerance. */
export function judge(kind: ToleranceKind, stored: AttestedValue, read: AttestedValue): CompareVerdict {
  if (kind === "not_extracted" || read === null) return "missing";
  if (stored === null) return "differs";
  if (kind === "text") {
    return typeof stored === "string" && typeof read === "string" && normaliseText(stored) === normaliseText(read)
      ? "equal"
      : "differs";
  }
  if (typeof stored !== "number" || typeof read !== "number") return "differs";
  return withinTolerance(kind, stored, read) ? "equal" : "differs";
}

/** Every descriptor column in descriptor order; ordering by verdict is compare.ts's job. */
export function compareFields(
  stored: StoredBattery,
  read: ExtractedBatteryInput,
  readManufacturer: string,
): FieldComparison[] {
  return BATTERIES_DESCRIPTOR.columns.map((column): FieldComparison => {
    const rule = FIELD_RULES[column.column];
    if (rule === undefined) throw new Error(`datasheet compare: no rule for ${column.column}`);
    const storedValue = column.column === "manufacturer_id" ? stored.manufacturerName : stored.attested[column.column] ?? null;
    const raw = rule.source === null ? undefined : rule.source === "manufacturer" ? readManufacturer : read[rule.source];
    const readValue: AttestedValue = typeof raw === "number" || typeof raw === "string" ? raw : null;
    return {
      column: column.column,
      label: column.label,
      unit: column.unit,
      stored: storedValue,
      extracted: readValue,
      verdict: judge(rule.tolerance, storedValue, readValue),
      tolerance: rule.tolerance,
      page: read.source_page ?? null,
    };
  });
}

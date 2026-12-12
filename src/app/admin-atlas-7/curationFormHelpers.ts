/**
 * EBATT-318 Sprint 1 — pure helpers for ProductCurationForm (F-1 split to keep
 * the component under the 300-line file gate). No React, no fetch, no state:
 * field metadata, form-value hydration, integer/positive validation, and the
 * conditional PUT-body builder that OMITS blank optionals (R2).
 */
import type { CurationRow, MappedChemistry } from "@/lib/atlas/curation-schemas";

export type NumericKey =
  | "cell_count"
  | "length_mm"
  | "width_mm"
  | "height_mm"
  | "weight_kg"
  | "design_life_years"
  | "corrected_nominal_voltage"
  | "corrected_capacity_ah";
export type FormKey = NumericKey | "notes";

/** integer=true fields mirror the Zod `.int().positive()`; false = `.positive()`. */
export const NUMERIC_FIELDS: ReadonlyArray<{
  key: NumericKey;
  label: string;
  integer: boolean;
}> = [
  { key: "cell_count", label: "Cell count", integer: true },
  { key: "length_mm", label: "Length (mm)", integer: true },
  { key: "width_mm", label: "Width (mm)", integer: true },
  { key: "height_mm", label: "Height (mm)", integer: true },
  { key: "weight_kg", label: "Weight (kg)", integer: false },
  { key: "design_life_years", label: "Design life (years)", integer: true },
  {
    key: "corrected_nominal_voltage",
    label: "Corrected nominal voltage (V)",
    integer: false,
  },
  {
    key: "corrected_capacity_ah",
    label: "Corrected capacity (Ah)",
    integer: false,
  },
];

export function emptyValues(): Record<FormKey, string> {
  return {
    cell_count: "",
    length_mm: "",
    width_mm: "",
    height_mm: "",
    weight_kg: "",
    design_life_years: "",
    corrected_nominal_voltage: "",
    corrected_capacity_ah: "",
    notes: "",
  };
}

export function rowToValues(curation: CurationRow): Record<FormKey, string> {
  const values = emptyValues();
  for (const f of NUMERIC_FIELDS) {
    const raw = curation[f.key];
    values[f.key] = raw == null ? "" : String(raw);
  }
  values.notes = curation.notes ?? "";
  return values;
}

/** Empty ⇒ omit; invalid ⇒ error; else the parsed positive (optionally integer) number. */
export function validateNumber(
  raw: string,
  integer: boolean,
): { value?: number; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return {};
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) {
    return { error: "Must be a positive number" };
  }
  if (integer && !Number.isInteger(n)) {
    return { error: "Must be a whole number" };
  }
  return { value: n };
}

/** Build the PUT body: valid numerics included, blank optionals OMITTED (R2). */
export function buildCurationBody(
  values: Record<FormKey, string>,
  chemistryMapped: MappedChemistry,
  chemistryConfirmed: boolean,
): { body: Record<string, unknown>; errors: Record<string, string> } {
  const body: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const f of NUMERIC_FIELDS) {
    const r = validateNumber(values[f.key], f.integer);
    if (r.error) errors[f.key] = r.error;
    else if (r.value !== undefined) body[f.key] = r.value;
  }
  const notes = values.notes.trim();
  if (notes !== "") body.notes = notes;
  body.chemistry_mapped = chemistryMapped;
  body.chemistry_confirmed = chemistryConfirmed;
  return { body, errors };
}

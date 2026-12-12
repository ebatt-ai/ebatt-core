/**
 * EBATT-318 Sprint 2 — pure helpers for DischargeRateGrid (F-A split to keep the
 * component under the 300-line file gate, mirroring the Sprint-1
 * curationFormHelpers.ts precedent). No React, no fetch, no state: the row type,
 * field metadata, blank-row factory/detector, per-row validation, and the
 * client-side duplicate-tuple detector that mirrors the EBATT-316 route.
 */
import { validateNumber } from "./curationFormHelpers";

/** String-input row (like the curation form's string values). */
export interface RateRow {
  end_voltage_vpc: string;
  duration_minutes: string;
  amps: string;
}

/** The parsed, numeric shape sent to the PUT route (Zod ProductDischargeRate). */
export interface ParsedRate {
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

/**
 * integer=true mirrors the Zod `.int().positive()`; false = `.positive()`, EXCEPT
 * end_voltage_vpc, which is `.min(0)` (EBATT-408 Sprint 6) and carries allowZero.
 * 0 is the documented no-per-cell-lithium-end-voltage sentinel, so without the
 * flag a reviewer could not enter genuine LiFePO4 data the API now accepts.
 */
export const RATE_FIELDS: ReadonlyArray<{
  key: keyof RateRow;
  label: string;
  integer: boolean;
  allowZero?: boolean;
}> = [
  {
    key: "end_voltage_vpc",
    label: "End voltage (V/cell)",
    integer: false,
    allowZero: true,
  },
  { key: "duration_minutes", label: "Duration (min)", integer: true },
  { key: "amps", label: "Amps (A)", integer: false },
];

export function blankRow(): RateRow {
  return { end_voltage_vpc: "", duration_minutes: "", amps: "" };
}

/** True when every field is blank — fully-empty rows are dropped, not sent/validated. */
export function isBlankRow(r: RateRow): boolean {
  return RATE_FIELDS.every((f) => r[f.key].trim() === "");
}

export type RowErrors = Record<number, Partial<Record<keyof RateRow, string>>>;

/**
 * Validate every non-blank row's three fields via validateNumber (positive,
 * optional-integer for duration_minutes). Fully-blank rows are dropped. Returns
 * per-row errors keyed by ORIGINAL row index (so the UI aligns), and the parsed
 * numeric rates for rows that validated cleanly.
 */
export function validateRows(rows: RateRow[]): {
  errors: RowErrors;
  parsed: ParsedRate[];
} {
  const errors: RowErrors = {};
  const parsed: ParsedRate[] = [];
  rows.forEach((r, i) => {
    if (isBlankRow(r)) return;
    const rowErr: Partial<Record<keyof RateRow, string>> = {};
    const out: Partial<ParsedRate> = {};
    for (const f of RATE_FIELDS) {
      // EBATT-408 Sprint 6. validateNumber rejects <= 0 and is SHARED with every
      // numeric curation field (curationFormHelpers.ts) — widening it would let 0
      // into cell_count, weight_kg and the rest. So the sentinel is admitted here,
      // per-field, by matching the exact literal "0" after trimming. Textual on
      // purpose: 0 is a sentinel, not a measurement, so "0.0"/"0.00" need not map
      // to it, and the special case avoids re-implementing validateNumber's
      // finite/NaN handling for every other value. Not a parsing bug.
      const res =
        f.allowZero && r[f.key].trim() === "0"
          ? { value: 0 }
          : validateNumber(r[f.key], f.integer);
      if (res.value === undefined) rowErr[f.key] = res.error ?? "Required";
      else out[f.key] = res.value;
    }
    if (Object.keys(rowErr).length > 0) errors[i] = rowErr;
    else parsed.push(out as ParsedRate);
  });
  return { errors, parsed };
}

/**
 * Client-side duplicate-tuple detector. Mirrors the route's hasDuplicateRateTuples
 * byte-for-byte: the key is `${end_voltage_vpc}|${duration_minutes}` on the PARSED
 * numbers, amps EXCLUDED (not part of the composite PK) — same voltage+duration
 * with different amps is still a conflict.
 */
export function hasDuplicateTuples(parsed: ParsedRate[]): boolean {
  const seen = new Set<string>();
  for (const p of parsed) {
    seen.add(`${p.end_voltage_vpc}|${p.duration_minutes}`);
  }
  return seen.size < parsed.length;
}

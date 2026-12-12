/**
 * EBATT-718 Sprint 1 (mt-dv MT_DV_S11, DV-9): the prepared comparison of a stored battery with a
 * datasheet reading. Types and constants only, no zod and no server-only, so the console imports it.
 * Nothing here decides a review: the comparison is a machine-read aid and writes nothing.
 *
 * SPEC §4.1. The verdict vocabulary and the tolerance constants are the module's public surface;
 * the tolerance values themselves are pinned by `fields.test.ts` (SPEC §2.4, §5 case 2).
 */
import type { AttestedValue } from "@/lib/catalogue-review/types";

export const COMPARE_VERDICTS = ["differs", "missing", "equal"] as const;
export type CompareVerdict = (typeof COMPARE_VERDICTS)[number];
/** A discharge cell may also be listed by the reading only. */
export const CELL_VERDICTS = ["differs", "extracted_only", "missing", "equal"] as const;
export type CellVerdict = (typeof CELL_VERDICTS)[number];

/** Spec §2.4. */
export type ToleranceKind = "text" | "exact" | "voltage" | "relative" | "millimetre" | "not_extracted";
export const VOLTAGE_TOLERANCE_V = 0.005;
export const RELATIVE_TOLERANCE = 0.005;
export const RELATIVE_FLOOR = 0.01;
export const MILLIMETRE_TOLERANCE = 1;
export const FLOAT_ALLOWANCE = 1e-9;
/** Discharge cells match on the end voltage rounded to millivolts. */
export const KEY_VOLTAGE_DECIMALS = 3;

export const MACHINE_READ_LABEL = "Machine-read from the datasheet and unverified";
export const NO_DIFFERENCES_TEXT = "No differences found by the machine reading";

export interface StoredDischargeRate {
  endVoltageVpc: number;
  durationMinutes: number;
  amps: number;
}

/** The stored side: descriptor values (history.ts attestedValues), the brand name and the table. */
export interface StoredBattery {
  id: string;
  name: string;
  manufacturerName: string | null;
  attested: Record<string, AttestedValue>;
  dischargeRates: readonly StoredDischargeRate[];
}

export interface FieldComparison {
  column: string;
  label: string;
  unit: string | null;
  stored: AttestedValue;
  extracted: AttestedValue;
  verdict: CompareVerdict;
  tolerance: ToleranceKind;
  /** The reading's source_page for this model, when it has one. */
  page: number | null;
}

export interface CellComparison {
  endVoltageVpc: number;
  durationMinutes: number;
  storedAmps: number | null;
  extractedAmps: number | null;
  verdict: CellVerdict;
  page: number | null;
}

export interface ComparisonCounts {
  differs: number;
  missing: number;
  extractedOnly: number;
  equal: number;
}

export interface BatteryComparison {
  batteryId: string;
  batteryName: string;
  extractionId: number;
  extraction: { status: string; filename: string; confidence: number | null; pageCount: number | null };
  /** The model of the reading that was compared. */
  extractedModel: string;
  label: typeof MACHINE_READ_LABEL;
  summary: string;
  /** Differs, then missing, then equal; descriptor order inside each group. */
  fields: FieldComparison[];
  /** Differs, extracted_only, missing, equal; by end voltage then minutes inside each group. */
  cells: CellComparison[];
  counts: { fields: ComparisonCounts; cells: ComparisonCounts };
  /** The reading's own warnings, then any repeated-cell warning. */
  warnings: string[];
}

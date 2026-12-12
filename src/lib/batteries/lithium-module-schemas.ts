/**
 * EBATT-940 Sprint 2: the lithium module catalogue store's types, constants and validation
 * (SPEC §4.1). Client-safe: this module imports only `zod`, so the pure writer/import code and the
 * response schema in `schemas.ts` can share one definition.
 *
 * The 19 column names are declared in the migration/SPEC order (migrations/0130:17-35,
 * SPEC §6). The writer builds its UPDATE from `LITHIUM_MODULE_COLUMNS`, so the emitted statement
 * cannot reorder or drop a column; the tests pin that order.
 */
import { z } from "zod";

/** The 19 batteries columns, in migration/UPDATE order. One source for the writer and the import SQL. */
export const LITHIUM_MODULE_COLUMNS = [
  "cells_in_series",
  "module_low_voltage_disconnect_v",
  "charge_voltage_v",
  "bms_discharge_cutoff_a",
  "short_time_peak_w",
  "short_time_peak_w_seconds",
  "short_time_peak_a",
  "short_time_peak_a_seconds",
  "charge_current_limit_a",
  "charge_temp_min_c",
  "charge_temp_max_c",
  "discharge_temp_min_c",
  "discharge_temp_max_c",
  "cycle_life_cycles",
  "cycle_life_rate_c",
  "cycle_life_temp_c",
  "cycle_life_depth_pct",
  "cycle_life_end_soh_pct",
  "calendar_life_years",
] as const;

export type LithiumModuleColumn = (typeof LITHIUM_MODULE_COLUMNS)[number];

/** Every column is stored NULL when the datasheet does not print it (never zero, never defaulted). */
export type LithiumModuleFields = { [K in LithiumModuleColumn]: number | null };

/** A SELECT fragment for `batteries b`: "b.cells_in_series, b.module_low_voltage_disconnect_v, …". */
export const LITHIUM_MODULE_SELECT: string = LITHIUM_MODULE_COLUMNS.map((column) => `b.${column}`).join(", ");

export const MODULE_TABLE_KINDS = ["CC", "CP", "energy"] as const;
export type ModuleTableKind = (typeof MODULE_TABLE_KINDS)[number];

export const MODULE_TABLE_LIFE_BASES = ["BOL", "EOL"] as const;
export type ModuleTableLifeBasis = (typeof MODULE_TABLE_LIFE_BASES)[number];

export const lithiumModuleFillSchema = z.object({
  cells_in_series: z.number().int().positive().nullable(),
  module_low_voltage_disconnect_v: z.number().positive().nullable(),
  charge_voltage_v: z.number().positive().nullable(),
  bms_discharge_cutoff_a: z.number().positive().nullable(),
  short_time_peak_w: z.number().positive().nullable(),
  short_time_peak_w_seconds: z.number().int().positive().nullable(),
  short_time_peak_a: z.number().positive().nullable(),
  short_time_peak_a_seconds: z.number().int().positive().nullable(),
  charge_current_limit_a: z.number().positive().nullable(),
  charge_temp_min_c: z.number().min(-60).max(100).nullable(),
  charge_temp_max_c: z.number().min(-60).max(100).nullable(),
  discharge_temp_min_c: z.number().min(-60).max(100).nullable(),
  discharge_temp_max_c: z.number().min(-60).max(100).nullable(),
  cycle_life_cycles: z.number().int().positive().nullable(),
  cycle_life_rate_c: z.number().positive().nullable(),
  cycle_life_temp_c: z.number().min(-60).max(100).nullable(),
  cycle_life_depth_pct: z.number().gt(0).lte(100).nullable(),
  cycle_life_end_soh_pct: z.number().gt(0).lte(100).nullable(),
  calendar_life_years: z.number().positive().nullable(),
});

export type LithiumModuleFill = z.infer<typeof lithiumModuleFillSchema>;

export const batteryModuleTableRowSchema = z.object({
  kind: z.enum(MODULE_TABLE_KINDS),
  end_voltage_v: z.number().positive(),
  duration_minutes: z.number().int().positive(),
  value: z.number().positive(),
  temperature_c: z.number().min(-60).max(100),
  life_basis: z.enum(MODULE_TABLE_LIFE_BASES),
});

export type BatteryModuleTableRow = z.infer<typeof batteryModuleTableRowSchema>;

export interface LithiumModuleWrite {
  batteryId: number;
  fill: LithiumModuleFill;
  tables: readonly BatteryModuleTableRow[];
}

export class LithiumModuleValidationError extends Error {}

/** "kind|endVoltage|duration|temperature|lifeBasis", used for the duplicate check and the tests. */
export function moduleTableKey(row: BatteryModuleTableRow): string {
  return `${row.kind}|${row.end_voltage_v}|${row.duration_minutes}|${row.temperature_c}|${row.life_basis}`;
}

/** Zod first, then the cross-field rules. Returns a validated copy; never mutates its input. */
export function validateLithiumModuleWrite(write: LithiumModuleWrite): LithiumModuleWrite {
  if (!Number.isInteger(write.batteryId) || write.batteryId <= 0) {
    throw new LithiumModuleValidationError("batteryId must be a positive integer");
  }
  const parsed = lithiumModuleFillSchema.safeParse(write.fill);
  if (!parsed.success) {
    throw new LithiumModuleValidationError(
      `lithium module fill: ${parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")}`,
    );
  }
  const fill = parsed.data;
  const ordered = (min: number | null, max: number | null): boolean => min === null || max === null || min <= max;
  if (!ordered(fill.charge_temp_min_c, fill.charge_temp_max_c)) throw new LithiumModuleValidationError("charge_temp_min_c must not exceed charge_temp_max_c");
  if (!ordered(fill.discharge_temp_min_c, fill.discharge_temp_max_c)) throw new LithiumModuleValidationError("discharge_temp_min_c must not exceed discharge_temp_max_c");
  const paired = (value: number | null, seconds: number | null): boolean => (value === null) === (seconds === null);
  if (!paired(fill.short_time_peak_w, fill.short_time_peak_w_seconds)) throw new LithiumModuleValidationError("short_time_peak_w and short_time_peak_w_seconds must be set together");
  if (!paired(fill.short_time_peak_a, fill.short_time_peak_a_seconds)) throw new LithiumModuleValidationError("short_time_peak_a and short_time_peak_a_seconds must be set together");
  const life = [fill.cycle_life_cycles, fill.cycle_life_rate_c, fill.cycle_life_temp_c, fill.cycle_life_depth_pct, fill.cycle_life_end_soh_pct];
  if (life.some((value) => value === null) && life.some((value) => value !== null)) throw new LithiumModuleValidationError("a cycle-life claim needs cycles, rate, temperature, depth and end state of health together");
  const keys = new Set<string>();
  const tables = write.tables.map((row) => {
    const value = batteryModuleTableRowSchema.parse(row); // a Zod throw is the validation error
    const key = moduleTableKey(value);
    if (keys.has(key)) throw new LithiumModuleValidationError(`duplicate module table row: ${key}`);
    keys.add(key);
    return value;
  });
  return { batteryId: write.batteryId, fill, tables };
}

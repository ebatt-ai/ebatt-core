/**
 * EBATT-965 (CURMAP_GRID / F6): the current-map store's types and validation.
 * A cell is one printed (temperature, state of charge) point; a printed "N/A" is an absent cell,
 * never zero (OD-55 a / FX-6). The short-time pair is stored whole or not at all.
 *
 * Client-safe: this module imports only `zod`, so the writer, the route, the import and the grid
 * share one shape.
 */
import { z } from "zod";

/** The five stored columns besides battery_id, in migration 0133 order. */
export const CURRENT_MAP_COLUMNS = [
  "temperature_c",
  "state_of_charge_pct",
  "continuous_a",
  "short_time_a",
  "short_time_seconds",
] as const;
export type CurrentMapColumn = (typeof CURRENT_MAP_COLUMNS)[number];

/** One map may not hold more cells than this; a larger body is a mistake, not data. */
export const MAX_CURRENT_MAP_CELLS = 500;

/** The store's temperature window, matching the catalogue's lithium temperature columns. */
export const CURRENT_MAP_TEMPERATURE_MIN_C = -60;
export const CURRENT_MAP_TEMPERATURE_MAX_C = 100;

export const currentMapCellSchema = z.object({
  temperature_c: z.number().finite().min(CURRENT_MAP_TEMPERATURE_MIN_C).max(CURRENT_MAP_TEMPERATURE_MAX_C),
  state_of_charge_pct: z.number().finite().min(0).max(100),
  continuous_a: z.number().finite().positive(),
  short_time_a: z.number().finite().positive().nullable(),
  short_time_seconds: z.number().int().positive().nullable(),
});
export type CurrentMapCell = z.infer<typeof currentMapCellSchema>;

export interface CurrentMapWrite {
  batteryId: number;
  cells: readonly CurrentMapCell[];
}

export class CurrentMapValidationError extends Error {}

/** "temperature|stateOfCharge": the primary key in one string, for the duplicate check and tests. */
export function currentMapCellKey(cell: CurrentMapCell): string {
  return `${cell.temperature_c}|${cell.state_of_charge_pct}`;
}

/** Zod first, then the pair rule and uniqueness. Returns a validated copy; never mutates its input. */
export function validateCurrentMapWrite(write: CurrentMapWrite): CurrentMapWrite {
  if (!Number.isInteger(write.batteryId) || write.batteryId <= 0) {
    throw new CurrentMapValidationError("batteryId must be a positive integer");
  }
  if (write.cells.length > MAX_CURRENT_MAP_CELLS) {
    throw new CurrentMapValidationError(`a current map holds at most ${MAX_CURRENT_MAP_CELLS} cells`);
  }
  const keys = new Set<string>();
  const cells = write.cells.map((cell, index) => {
    const parsed = currentMapCellSchema.safeParse(cell);
    if (!parsed.success) {
      throw new CurrentMapValidationError(
        `cell ${index + 1}: ${parsed.error.issues
          .map((issue) => `${issue.path.join(".")} ${issue.message}`)
          .join("; ")}`,
      );
    }
    const value = parsed.data;
    if ((value.short_time_a === null) !== (value.short_time_seconds === null)) {
      throw new CurrentMapValidationError(
        `cell ${index + 1}: short_time_a and short_time_seconds must be set together`,
      );
    }
    const key = currentMapCellKey(value);
    if (keys.has(key)) throw new CurrentMapValidationError(`duplicate current-map cell: ${key}`);
    keys.add(key);
    return value;
  });
  return { batteryId: write.batteryId, cells };
}

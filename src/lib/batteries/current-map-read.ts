/**
 * EBATT-965: the read-back for a battery's current map, ordered temperature ASC, state of charge
 * ASC. An empty result is an empty map; the reader never invents, interpolates or rounds a cell.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { CurrentMapCell } from "./current-map-schemas";

/** The five stored columns, in read order (battery_id is the filter). */
const CURRENT_MAP_SELECT =
  "temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds";

export async function getBatteryCurrentMap(
  db: D1Database,
  batteryId: number,
): Promise<CurrentMapCell[]> {
  const result = await db
    .prepare(
      `SELECT ${CURRENT_MAP_SELECT} FROM battery_current_maps
       WHERE battery_id = ? ORDER BY temperature_c ASC, state_of_charge_pct ASC`,
    )
    .bind(batteryId)
    .all<CurrentMapCell>();
  return result.results ?? [];
}

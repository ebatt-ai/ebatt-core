/**
 * EBATT-965: the one validated write path for a module's current map. A call replaces the whole
 * per-battery map, so a partial merge can never leave a stale cell from an earlier datasheet revision.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { validateCurrentMapWrite, type CurrentMapWrite } from "./current-map-schemas";

export interface CurrentMapSql {
  sql: string;
  binds: readonly (string | number | null)[];
}

/** A refusal the route can map to a status: a missing battery (404) or a non-LFP product (400). */
export class CurrentMapWriteError extends Error {
  constructor(
    message: string,
    readonly reason: "missing" | "chemistry",
  ) {
    super(message);
  }
}

const INSERT_SQL =
  "INSERT INTO battery_current_maps (battery_id, temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds) VALUES (?, ?, ?, ?, ?, ?)";

/** Pure: validates, then returns DELETE followed by one INSERT per cell. */
export function currentMapWriteSql(write: CurrentMapWrite): CurrentMapSql[] {
  const valid = validateCurrentMapWrite(write);
  return [
    { sql: "DELETE FROM battery_current_maps WHERE battery_id = ?", binds: [valid.batteryId] },
    ...valid.cells.map((cell) => ({
      sql: INSERT_SQL,
      binds: [
        valid.batteryId,
        cell.temperature_c,
        cell.state_of_charge_pct,
        cell.continuous_a,
        cell.short_time_a,
        cell.short_time_seconds,
      ],
    })),
  ];
}

/** Refuses a missing battery and any chemistry but LiFePO4; runs every statement in one batch. */
export async function writeCurrentMap(
  db: D1Database,
  write: CurrentMapWrite,
): Promise<{ cells: number }> {
  const existing = await db
    .prepare("SELECT id, chemistry FROM batteries WHERE id = ?")
    .bind(write.batteryId)
    .first<{ id: number; chemistry: string }>();
  if (existing === null) {
    throw new CurrentMapWriteError(`battery ${write.batteryId} does not exist`, "missing");
  }
  if (existing.chemistry !== "LiFePO4") {
    throw new CurrentMapWriteError(
      `battery ${write.batteryId} has chemistry ${existing.chemistry}; only LiFePO4 modules store a current map`,
      "chemistry",
    );
  }
  await db.batch(currentMapWriteSql(write).map(({ sql, binds }) => db.prepare(sql).bind(...binds)));
  return { cells: write.cells.length };
}

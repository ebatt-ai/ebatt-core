/**
 * EBATT-940 Sprint 2: the one validated write path for the lithium module catalogue store
 * (SPEC §4.2). A call replaces the whole per-battery store — the 19 columns and the printed
 * module rows — so a partial merge can never leave a stale value from an earlier datasheet
 * revision (SPEC Decision 2.3.6).
 *
 * The review lapse is not application code: the Sprint 1 `batteries_lithium_module_lapse` trigger
 * does it for this writer, the operator import and any future route (SPEC Decision 2.3.4).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import {
  LITHIUM_MODULE_COLUMNS,
  validateLithiumModuleWrite,
  type LithiumModuleWrite,
} from "./lithium-module-schemas";

export interface LithiumModuleSql {
  sql: string;
  binds: readonly (string | number | null)[];
}

export class LithiumModuleWriteError extends Error {}

const INSERT_SQL =
  "INSERT INTO battery_module_tables (battery_id, kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis) VALUES (?, ?, ?, ?, ?, ?, ?)";

/** Pure: validates, then returns UPDATE batteries, DELETE battery_module_tables, one INSERT per row. */
export function lithiumModuleWriteSql(write: LithiumModuleWrite): LithiumModuleSql[] {
  const valid = validateLithiumModuleWrite(write);
  const assignments = LITHIUM_MODULE_COLUMNS.map((column) => `${column} = ?`).join(", ");
  const statements: LithiumModuleSql[] = [
    {
      sql: `UPDATE batteries SET ${assignments}, updated_at = unixepoch() WHERE id = ?`,
      binds: [
        ...LITHIUM_MODULE_COLUMNS.map((column) => valid.fill[column]),
        valid.batteryId,
      ],
    },
    {
      sql: "DELETE FROM battery_module_tables WHERE battery_id = ?",
      binds: [valid.batteryId],
    },
  ];
  for (const row of valid.tables) {
    statements.push({
      sql: INSERT_SQL,
      binds: [
        valid.batteryId,
        row.kind,
        row.end_voltage_v,
        row.duration_minutes,
        row.value,
        row.temperature_c,
        row.life_basis,
      ],
    });
  }
  return statements;
}

/**
 * The D1 write path for a runtime caller. Refuses a missing battery and any chemistry but LiFePO4
 * (the catalogue's LFP value), then runs every statement in one db.batch. The guard runs before any
 * write, so a refused call leaves the database untouched.
 */
export async function writeLithiumModule(
  db: D1Database,
  write: LithiumModuleWrite,
): Promise<{ tableRows: number }> {
  const existing = await db
    .prepare("SELECT id, chemistry FROM batteries WHERE id = ?")
    .bind(write.batteryId)
    .first<{ id: number; chemistry: string }>();
  if (existing === null) {
    throw new LithiumModuleWriteError(`battery ${write.batteryId} does not exist`);
  }
  if (existing.chemistry !== "LiFePO4") {
    throw new LithiumModuleWriteError(
      `battery ${write.batteryId} has chemistry ${existing.chemistry}; only LiFePO4 modules are stored`,
    );
  }
  const statements = lithiumModuleWriteSql(write).map(({ sql, binds }) => db.prepare(sql).bind(...binds));
  await db.batch(statements);
  return { tableRows: write.tables.length };
}

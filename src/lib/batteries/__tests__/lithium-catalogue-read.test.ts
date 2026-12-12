/**
 * EBATT-940 Sprint 4: the catalogue read path over the real migrated schema. Every migration in
 * `migrations/` is applied to one in-memory SQLite database in code-unit filename order (the
 * `nicd-read-path.test.ts` loop), the handle is wrapped in the D1 adapter the interview tests use,
 * and the real query functions and module-table reader run against it — no mock of the unit under
 * test.
 *
 * Pins the 19-key `lithium_module` block on the list and detail reads (absent for a VRLA row with no
 * lithium values) and the reader's ordering/filtering, including that a printed "N/A" cell is an
 * absent row rather than zero.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { createSqliteD1 } from "@/__tests__/interviews/helpers/sqlite-d1";
import { getBatteries, getBatteryById } from "@/lib/batteries/queries";
import { getBatteryModuleTables, getBatteryModuleTableSeries } from "@/lib/batteries/module-tables";
import { batteryRowSchema, type BatteryRow } from "@/lib/batteries/schemas";
import { LITHIUM_MODULE_COLUMNS } from "@/lib/batteries/lithium-module-schemas";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";

const dir = join(process.cwd(), "migrations");
/** Code-unit comparison is locale-independent (`0033_…` before `0033a_…`). */
const files = readdirSync(dir)
  .filter((file) => file.endsWith(".sql"))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** `Object.hasOwn` is ES2022; the repo compiles to ES2017. */
const hasOwn = (target: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(target, key);

const MANUFACTURER = "RA940 Labs";
const LFP_MODEL = "RA940-LFP-230";
const VRLA_MODEL = "RA940-VRLA-100";

describe("lithium catalogue read path over the migrated schema (EBATT-940)", () => {
  let sqlite: SqliteDb;
  let db: D1Database;
  let lfpId: number;
  let vrlaId: number;

  beforeAll(async () => {
    sqlite = openSqlite(":memory:");
    sqlite.exec("PRAGMA foreign_keys = ON");
    for (const file of files) {
      const sql = readFileSync(join(dir, file), "utf-8");
      sqlite.exec("BEGIN");
      try {
        sqlite.exec(sql);
        sqlite.exec("COMMIT");
      } catch (error) {
        try {
          sqlite.exec("ROLLBACK");
        } catch {
          // rollback failure is secondary to the migration error
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${file}: ${message}`);
      }
    }
    ({ db } = createSqliteD1(sqlite));

    sqlite.exec(`INSERT INTO manufacturers (id, name) VALUES (9400, '${MANUFACTURER}')`);
    // The 19 fill columns exactly as the fictional fixture prints them (SPEC §4.4).
    sqlite.exec(`INSERT INTO batteries
      (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
       length_mm, width_mm, height_mm, tenant_id,
       cells_in_series, module_low_voltage_disconnect_v, charge_voltage_v, bms_discharge_cutoff_a,
       short_time_peak_w, short_time_peak_w_seconds, short_time_peak_a, short_time_peak_a_seconds,
       charge_current_limit_a, charge_temp_min_c, charge_temp_max_c, discharge_temp_min_c,
       discharge_temp_max_c, cycle_life_cycles, cycle_life_rate_c, cycle_life_temp_c,
       cycle_life_depth_pct, cycle_life_end_soh_pct, calendar_life_years)
      VALUES
      (940230, 9400, '${LFP_MODEL}', 'LiFePO4', 51.2, 16, 230, 600, 480, 90, 'ebatt',
       16, 43.2, 58.4, 100, 4800, 10, 230, 10, 80, 0, 45, -10, 55, 6000, 0.5, 25, 80, 80, 10)`);
    sqlite.exec(`INSERT INTO batteries
      (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
       length_mm, width_mm, height_mm, tenant_id)
      VALUES (940100, 9400, '${VRLA_MODEL}', 'VRLA', 12, 6, 100, 330, 171, 220, 'ebatt')`);
    // Two printed rows for the LFP module; the CP 46 V / 60 min "N/A" cell is an absent row.
    sqlite.exec(`INSERT INTO battery_module_tables
      (battery_id, kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis) VALUES
      (940230, 'CP', 46, 120, 2400, 25, 'BOL'),
      (940230, 'CC', 44, 120, 120, 10, 'EOL')`);
    // One row on the other battery, to prove the reader filters by battery_id.
    sqlite.exec(`INSERT INTO battery_module_tables
      (battery_id, kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis) VALUES
      (940100, 'CC', 12, 60, 50, 25, 'BOL')`);

    lfpId = 940230;
    vrlaId = 940100;
  });

  afterAll(() => {
    sqlite.close();
  });

  it("1. getBatteryModuleTables orders the battery's rows and excludes another battery's rows", async () => {
    const rows = await getBatteryModuleTables(db, lfpId);
    expect(rows).toHaveLength(2);
    // kind ASC: CC before CP; the N/A CP 46 V / 60 min row is absent, never zero.
    expect(rows[0]).toMatchObject({ kind: "CC", end_voltage_v: 44, duration_minutes: 120, value: 120, temperature_c: 10, life_basis: "EOL" });
    expect(rows[1]).toMatchObject({ kind: "CP", end_voltage_v: 46, duration_minutes: 120, value: 2400, temperature_c: 25, life_basis: "BOL" });
    expect(rows.some((row) => row.value === 50 && row.kind === "CC" && row.end_voltage_v === 12)).toBe(false);
  });

  it("2. getBatteryModuleTableSeries filters kind/temperature/life basis and returns [] for an absent series", async () => {
    const cpBol = await getBatteryModuleTableSeries(db, lfpId, "CP", 25, "BOL");
    expect(cpBol).toHaveLength(1);
    expect(cpBol[0].value).toBe(2400);

    const absent = await getBatteryModuleTableSeries(db, lfpId, "CP", 25, "EOL");
    expect(absent).toEqual([]);
  });

  it("3. the list and detail reads publish exactly 19 keys, and no key on the VRLA row", async () => {
    const result = await getBatteries(db, EBATT_VISIBILITY, {
      manufacturer: MANUFACTURER,
      page: 1,
      limit: 50,
      sort: "model_name",
      order: "asc",
    });
    expect(result.pagination.total).toBe(2);

    const lfp = result.batteries.find((row) => row.id === lfpId) as BatteryRow;
    expect(lfp).toBeDefined();
    expect(batteryRowSchema.parse(lfp)).toBeTruthy();
    expect(hasOwn(lfp, "lithium_module")).toBe(true);
    expect(Object.keys(lfp.lithium_module ?? {}).sort()).toEqual([...LITHIUM_MODULE_COLUMNS].sort());
    expect(lfp.lithium_module?.cells_in_series).toBe(16);
    expect(lfp.lithium_module?.bms_discharge_cutoff_a).toBe(100);

    const vrla = result.batteries.find((row) => row.id === vrlaId) as BatteryRow;
    expect(hasOwn(vrla, "lithium_module")).toBe(false);

    const detailLfp = await getBatteryById(db, EBATT_VISIBILITY, lfpId);
    expect(detailLfp).not.toBeNull();
    expect(batteryRowSchema.parse(detailLfp?.battery)).toBeTruthy();
    expect(detailLfp?.battery.lithium_module?.cells_in_series).toBe(16);

    const detailVrla = await getBatteryById(db, EBATT_VISIBILITY, vrlaId);
    expect(hasOwn(detailVrla?.battery ?? {}, "lithium_module")).toBe(false);
  });
});

/**
 * EBATT-950 Sprint 1: the CP-eligibility catalogue read over the real migrated schema. Every
 * migration in `migrations/` is applied to one in-memory SQLite database in code-unit filename
 * order (the `lithium-catalogue-read.test.ts` loop), the handle is wrapped in the D1 adapter the
 * interview tests use, and `listUpsEligibleProducts` runs against it — no mock of the unit under
 * test.
 *
 * The SQL predicate is the specification: only products with a `kind = 'CP'` module-table row,
 * not deactivated, under the ADR-026 visibility clause, ordered manufacturer → model → id and
 * bounded by the module constant.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { visibilityOf } from "@/__tests__/helpers/battery-visibility";
import { createSqliteD1, type RunLog } from "@/__tests__/interviews/helpers/sqlite-d1";
import { listUpsEligibleProducts, UPS_ELIGIBLE_LIMIT } from "@/lib/batteries/ups-eligible";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";

const dir = join(process.cwd(), "migrations");
/** Code-unit comparison is locale-independent (`0033_…` before `0033a_…`). */
const files = readdirSync(dir)
  .filter((file) => file.endsWith(".sql"))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

describe("UPS-eligible catalogue read over the migrated schema (EBATT-950)", () => {
  let sqlite: SqliteDb;
  let db: D1Database;
  let runs: RunLog[];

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
    ({ db, runs } = createSqliteD1(sqlite));

    sqlite.exec(`INSERT INTO manufacturers (id, name) VALUES
      (9500, 'RA950 Labs'),
      (9510, 'AA950 Labs')`);

    // 950001: CP and CC rows — offered, and proves CP wins when other kinds also exist.
    sqlite.exec(`INSERT INTO batteries
      (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
       length_mm, width_mm, height_mm, tenant_id, cells_in_series)
      VALUES (950001, 9500, 'RA950-LFP-230', 'LiFePO4', 51.2, 16, 230, 600, 480, 90, 'ebatt', 16)`);
    // 950002: CC only — never offered.
    sqlite.exec(`INSERT INTO batteries
      (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
       length_mm, width_mm, height_mm, tenant_id)
      VALUES (950002, 9500, 'RA950-CC-100', 'VRLA', 12, 6, 100, 330, 171, 220, 'ebatt')`);
    // 950003: no module rows — never offered.
    sqlite.exec(`INSERT INTO batteries
      (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
       length_mm, width_mm, height_mm, tenant_id)
      VALUES (950003, 9500, 'RA950-VRLA-100', 'VRLA', 12, 6, 100, 330, 171, 220, 'ebatt')`);
    // 950004: a CP row but deactivated — never offered.
    sqlite.exec(`INSERT INTO batteries
      (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
       length_mm, width_mm, height_mm, tenant_id, deactivated_at)
      VALUES (950004, 9500, 'RA950-LFP-OLD', 'LiFePO4', 51.2, 16, 230, 600, 480, 90, 'ebatt',
              1700000000)`);
    // 950005: CP row, NULL cells_in_series; orders first (AA950 Labs).
    sqlite.exec(`INSERT INTO batteries
      (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
       length_mm, width_mm, height_mm, tenant_id, cells_in_series)
      VALUES (950005, 9510, 'RA950-LFP-48', 'LiFePO4', 48, 16, 100, 600, 480, 90, 'ebatt', NULL)`);
    // 950006: another tenant's CP-bearing row — visible only under a tenant-plus-global scope.
    sqlite.exec(`INSERT INTO batteries
      (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
       length_mm, width_mm, height_mm, tenant_id)
      VALUES (950006, 9510, 'RA950-OTHER-100', 'VRLA', 12, 6, 100, 330, 171, 220, 'other')`);

    sqlite.exec(`INSERT INTO battery_module_tables
      (battery_id, kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis) VALUES
      (950001, 'CP', 46, 120, 2400, 25, 'BOL'),
      (950001, 'CC', 44, 120, 120, 25, 'BOL'),
      (950002, 'CC', 12, 60, 50, 25, 'BOL'),
      (950004, 'CP', 46, 120, 2400, 25, 'BOL'),
      (950005, 'CP', 46, 120, 2400, 25, 'BOL'),
      (950006, 'CP', 46, 120, 2400, 25, 'BOL')`);
  });

  afterAll(() => {
    sqlite.close();
  });

  it("case 1: lists CP-bearing products and excludes CC-only, row-less and deactivated ones", async () => {
    const products = await listUpsEligibleProducts(db, visibilityOf("ebatt"));
    expect(products.map((product) => product.id)).toEqual([950005, 950001]);
  });

  it("case 2: a deactivated product stays excluded even though its CP row exists", async () => {
    const products = await listUpsEligibleProducts(db, visibilityOf("ebatt"));
    expect(products.some((product) => product.id === 950004)).toBe(false);
  });

  it("case 3: applies the ADR-026 visibility clause for each scope", async () => {
    const tenantOnly = await listUpsEligibleProducts(db, visibilityOf("other", "tenant_only"));
    expect(tenantOnly.map((product) => product.id)).toEqual([950006]);

    const plusGlobal = await listUpsEligibleProducts(db, visibilityOf("other", "tenant_plus_global"));
    expect(plusGlobal.map((product) => product.id)).toEqual([950005, 950006, 950001]);

    const ebatt = await listUpsEligibleProducts(db, visibilityOf("ebatt"));
    expect(ebatt.some((product) => product.id === 950006)).toBe(false);
  });

  it("case 4: maps every field exactly, keeping a NULL cells_in_series null", async () => {
    const products = await listUpsEligibleProducts(db, visibilityOf("ebatt"));
    const withNullCells = products.find((product) => product.id === 950005);
    expect(withNullCells).toEqual({
      id: 950005,
      manufacturer_name: "AA950 Labs",
      model_name: "RA950-LFP-48",
      chemistry: "LiFePO4",
      nominal_voltage: 48,
      nominal_capacity_ah: 100,
      cells_in_series: null,
    });

    const withCells = products.find((product) => product.id === 950001);
    expect(withCells?.cells_in_series).toBe(16);
    expect(withCells?.manufacturer_name).toBe("RA950 Labs");
  });

  it("case 5: orders by manufacturer name, then model name, then id", async () => {
    const products = await listUpsEligibleProducts(db, visibilityOf("ebatt"));
    expect(products.map((product) => `${product.manufacturer_name}/${product.model_name}`)).toEqual([
      "AA950 Labs/RA950-LFP-48",
      "RA950 Labs/RA950-LFP-230",
    ]);
  });

  it("case 6: the recorded SQL ends in LIMIT ? with UPS_ELIGIBLE_LIMIT as the last bind", async () => {
    await listUpsEligibleProducts(db, visibilityOf("ebatt"));
    const last = runs.at(-1);
    expect(last).toBeDefined();
    expect(last!.sql.trimEnd()).toMatch(/\bLIMIT \?$/);
    expect(last!.args.at(-1)).toBe(UPS_ELIGIBLE_LIMIT);
    expect(UPS_ELIGIBLE_LIMIT).toBe(200);
  });
});

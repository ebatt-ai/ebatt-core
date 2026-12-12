/**
 * EBATT-711 Sprint 1 (spec test 17, plan §4 Phase 5): every migration in `migrations/` applies in
 * code-unit filename order on a fresh in-memory database, each inside BEGIN / COMMIT the way wrangler
 * applies one migration. Membership, not equality: other migrations may add triggers of their own.
 * No skip list — a failure names the file and rethrows (F-d: the sprint stops, the old migration is
 * not edited). EBATT-717 adds 0104: every custodian row carries EBATT-DCSC-<id> and its product's
 * model_number equals the code.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { REVIEW_GUARD_TRIGGERS } from "../types";

const dir = join(process.cwd(), "migrations");

/** EBATT-715 Sprint 1: migration 0103's five batteries columns. The three trigger names are in
 *  `REVIEW_GUARD_TRIGGERS` since Sprint 3, so the loop below covers them without a local literal. */
const BATTERY_COLUMNS = [
  "review_status",
  "last_review_id",
  "capacity_rate_hours",
  "end_cell_voltage",
  "capacity_ref_temp_c",
] as const;

/** EBATT-725 Sprint 1: migration 0105's four dc_systems columns. Its three review triggers join
 *  `REVIEW_GUARD_TRIGGERS` in Sprint 4, so the loop below covers them; `dc_systems_row_version` is
 *  0092's trigger (re-created by 0105) and is asserted explicitly below instead. */
const DC_SYSTEM_COLUMNS = [
  "capacity_rate_hours",
  "end_cell_voltage",
  "capacity_ref_temp_c",
  "last_review_id",
] as const;

/** Code-unit comparison keeps `0033_…` before `0033a_…` and is locale-independent. */
const files = readdirSync(dir)
  .filter((file) => file.endsWith(".sql"))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

function rows(db: SqliteDb, sql: string): Record<string, unknown>[] {
  const statement = db.prepare(sql) as unknown as { all: () => Record<string, unknown>[] };
  return statement.all().map((row) => ({ ...row }));
}

describe("every migration applies in order on a fresh database", () => {
  it("applies all migrations and leaves the catalogue-review objects in place", () => {
    const db = openSqlite(":memory:");
    try {
      db.exec("PRAGMA foreign_keys = ON");
      const applied: string[] = [];
      for (const file of files) {
        const sql = readFileSync(join(dir, file), "utf-8");
        db.exec("BEGIN");
        try {
          db.exec(sql);
          db.exec("COMMIT");
        } catch (error) {
          try {
            db.exec("ROLLBACK");
          } catch {
            // rollback failure is secondary to the migration error
          }
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`${file}: ${message}`);
        }
        applied.push(file);
      }

      expect(applied).toEqual(files);
      expect(applied.length).toBeGreaterThanOrEqual(100);

      const master = rows(db, "SELECT type, name FROM sqlite_master").map((row) => `${row.type}:${row.name}`);
      expect(master).toContain("table:catalogue_reviews");
      expect(master).toContain("index:idx_catalogue_reviews_row");
      for (const trigger of REVIEW_GUARD_TRIGGERS) expect(master).toContain(`trigger:${trigger}`);

      const componentColumns = rows(db, "PRAGMA table_info(power_components)").map((row) => row.name);
      const cabinetColumns = rows(db, "PRAGMA table_info(cabinets)").map((row) => row.name);
      expect(componentColumns).toContain("last_review_id");
      expect(cabinetColumns).toContain("last_review_id");

      const batteryColumns = rows(db, "PRAGMA table_info(batteries)").map((row) => row.name);
      for (const column of BATTERY_COLUMNS) expect(batteryColumns).toContain(column);

      // EBATT-725/0105: the four rating-basis/review columns; its three review triggers are covered
      // by REVIEW_GUARD_TRIGGERS above, and 0092's row-version trigger is kept as its own assertion.
      const dcSystemColumns = rows(db, "PRAGMA table_info(dc_systems)").map((row) => row.name);
      for (const column of DC_SYSTEM_COLUMNS) expect(dcSystemColumns).toContain(column);
      expect(master).toContain("trigger:dc_systems_row_version");

      // Empty on a fresh database today; the query catches a future migration that seeds a mismatch.
      expect(
        rows(db, `SELECT p.id FROM products p JOIN batteries b ON b.id = CAST(p.spec_id AS INTEGER)
          WHERE p.spec_table = 'batteries' AND p.review_status IS NOT b.review_status`),
      ).toEqual([]);

      // EBATT-717/0104: no custodian row is left uncoded, no code drifts from its id, and every
      // dc_systems row has a product whose model_number is the row's code.
      expect(
        rows(db, `SELECT id FROM dc_systems
          WHERE publisher_org_id = 'org_ebatt' AND system_code IS NULL`),
      ).toEqual([]);
      expect(
        rows(db, `SELECT id FROM dc_systems
          WHERE publisher_org_id = 'org_ebatt' AND system_code IS NOT 'EBATT-DCSC-' || id`),
      ).toEqual([]);
      expect(
        rows(db, `SELECT d.id FROM dc_systems d
          LEFT JOIN products p ON p.spec_table = 'dc_systems' AND p.spec_id = CAST(d.id AS TEXT)
          WHERE p.id IS NULL OR p.model_number IS NOT d.system_code`),
      ).toEqual([]);
    } finally {
      db.close();
    }
  });
});

/**
 * EBATT-676 (MT_C1_S2B): migration 0092 adds `dc_systems.row_version` and the AFTER UPDATE
 * trigger `dc_systems_row_version` that bumps it whenever any other column changes.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the
 * ALTER, the trigger's `IS NOT` comparison and SQLite's change counting are engine behaviour.
 *
 * Proves: M1 additive-only shape; M2 default/backfill and column constraints; M3 the trigger's
 * column census; M3b future ADD COLUMNs must re-create the trigger (amendment A3); M4 content
 * bumps (including NULL semantics); M5 no recursion with recursive_triggers ON or OFF; M6
 * lifecycle/no-op/changes accounting; M7 the EBATT-717 custodian applier: an insert stays at
 * row_version 1, a supersede raises the old row by exactly one, and an unchanged apply moves none
 * (amendment A2, re-stated for the diff applier that replaced the full-table replace).
 * Does NOT prove workerd D1 behaviour (spec §8.A probes that).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { applyDcSystemsSchema, createRegistryDb } from "../products/sqlite-harness";
import { dcSystemCsvRowObject } from "@/lib/dc-systems/csv-import";
import { diffCustodianRows, type CustodianRow } from "@/lib/dc-systems/custodian-diff";
import { applyCustodianDiff } from "@/lib/dc-systems/custodian-queries";
import { loadCustodianState } from "@/lib/dc-systems/custodian-read";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const migrationFiles = readdirSync(dir).filter((f) => /^\d{4}_dc-systems-row-version\.sql$/.test(f));
const sql = migrationFiles.length === 1 ? readFileSync(join(dir, migrationFiles[0]), "utf-8") : "";
/** Comment-stripped SQL, for the "additive only" assertion (M1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** Minimal FK targets for 0063 + 0090 (the columns those migrations and the trigger name). */
const BASE_SCHEMA = `
  CREATE TABLE organisations (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'active'
  );
  CREATE TABLE manufacturers (
    id INTEGER PRIMARY KEY,
    name TEXT,
    vendor_type TEXT,
    org_id TEXT
  );
`;

const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

/** The `CREATE TABLE …` block starting at `marker`, through its terminator (M7's memberships DDL). */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((text) => source.indexOf(text, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

/** One parsed custodian file row: the validated 21 CSV columns plus the code the diff keys on. */
function fileRow(systemCode: string, batteryCapacityAmpHours: number): CustodianRow {
  return {
    ...dcSystemCsvRowObject.parse({
      battery_voltage: 48,
      charger_amps: 100,
      battery_capacity_amp_hours: batteryCapacityAmpHours,
      charger_enclosure_height_mm: 2100,
      charger_enclosure_width_mm: 800,
      charger_enclosure_depth_mm: 800,
      charger_enclosure_description: "Floor-standing charger",
      battery_enclosure_height_mm: 2100,
      battery_enclosure_width_mm: 1200,
      battery_enclosure_depth_mm: 800,
      battery_enclosure_description: "Floor-standing battery",
      charger_input_supply: 3,
      charger_input_mcb_poles_count: 3,
      charger_input_mcb_poles_rating: 32,
      vendor_description: "Eaton",
      country_of_origin: "Australia",
      origin_lat_lng: "-33.921010, 151.184037",
      total_price: 1000,
      currency_type: "AUD",
      review_status: "unreviewed",
      data_vintage: "2019-2020",
    }),
    system_code: systemCode,
  };
}

let db: SqliteDb;

const rowsOn = (handle: SqliteDb, query: string): Row[] =>
  handle.prepare(query).all().map((row) => ({ ...row }));
const rows = (query: string): Row[] => rowsOn(db, query);
const count = (query: string): number => Number(rows(query)[0]?.n);
const version = (id: number): unknown =>
  rows(`SELECT row_version FROM dc_systems WHERE id = ${id}`)[0]?.row_version;

/** One full dc_systems row (the 21 NOT NULL base columns plus owner/lifecycle). */
function insertRow(handle: SqliteDb, id: number, overrides: { battery_capacity_amp_hours?: number } = {}): void {
  handle.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
      publisher_org_id, system_code, version, status, published_at)
    VALUES (${id}, 48, 100, ${overrides.battery_capacity_amp_hours ?? 200}, 2100, 800, 800, 'C',
      2100, 1200, 800, 'B', 3, 3, 32, 'Kereru Power', 'New Zealand', '1.342051, 103.942513',
      1000, 'AUD', '2026', 'org_kereru', 'RA676-${id}', 1, 'pending_review', NULL);
  `);
}

/** 0063 + 0090 on a stub schema; 0092 is applied per test so M2 can insert before it. */
function baseSchema(handle: SqliteDb): void {
  handle.exec(BASE_SCHEMA);
  handle.exec(`INSERT OR IGNORE INTO organisations (id, status) VALUES ('org_kereru', 'active');`);
  handle.exec(read("0063_dc-systems-catalog.sql"));
  handle.exec(read("0090_dc-systems-publisher-owned.sql"));
}

function applyMigration(handle: SqliteDb = db): void {
  handle.exec(sql);
}

function triggerSql(): string {
  const row = rows("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'dc_systems_row_version'")[0];
  return typeof row?.sql === "string" ? row.sql : "";
}

/** The one `_dc-systems-rating-basis.sql` migration (suffix, never number) — M8. */
function ratingBasisMigration(): string {
  const files = readdirSync(dir).filter((file) => file.endsWith("_dc-systems-rating-basis.sql"));
  if (files.length !== 1) {
    throw new Error(`expected exactly one _dc-systems-rating-basis.sql migration, found ${files.length}`);
  }
  return read(files[0]);
}

/** Column names from a CREATE TABLE block; constraint lines are skipped. */
function createTableColumns(source: string, table: string): string[] {
  const body = new RegExp(`CREATE TABLE ${table} \\(([\\s\\S]*?)\\n\\);`).exec(source)?.[1] ?? "";
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => !/^(PRIMARY|UNIQUE|FOREIGN|CHECK|CONSTRAINT)\b/i.test(line))
    .map((line) => /^([A-Za-z_][A-Za-z0-9_]*)/.exec(line)?.[1])
    .filter((column): column is string => typeof column === "string");
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  baseSchema(db);
});

afterEach(() => {
  db.close();
});

describe("migration 0092: dc_systems.row_version (EBATT-676)", () => {
  it("should exist exactly once with a four-digit prefix and the _dc-systems-row-version suffix", () => {
    expect(migrationFiles).toHaveLength(1);
    expect(migrationFiles[0]).toMatch(/^\d{4}_dc-systems-row-version\.sql$/);
  });

  it("M1: is additive only — one ADD COLUMN and one CREATE TRIGGER, no DROP/CREATE TABLE/RENAME", () => {
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/CREATE TABLE/i);
    expect(flat).not.toMatch(/ALTER TABLE\s+dc_systems\s+RENAME/i);
    expect(flat.match(/ALTER TABLE dc_systems ADD COLUMN/gi) ?? []).toHaveLength(1);
    expect(flat.match(/CREATE TRIGGER/gi) ?? []).toHaveLength(1);
  });

  it("M2: a row inserted before 0092 and one after both read row_version 1; the column is NOT NULL DEFAULT 1", () => {
    insertRow(db, 1);
    applyMigration();
    insertRow(db, 2);

    expect(version(1)).toBe(1);
    expect(version(2)).toBe(1);
    const column = rows('SELECT name, "notnull" AS nn, dflt_value FROM pragma_table_info(\'dc_systems\')').find(
      (row) => row.name === "row_version",
    );
    expect(column).toMatchObject({ name: "row_version", nn: 1 });
    expect(String(column?.dflt_value)).toBe("1");
  });

  it("M3: the trigger names every column except id and row_version as content (36 columns)", () => {
    applyMigration();
    const trigger = triggerSql();
    expect(trigger).not.toBe("");

    const columns = rows("SELECT name FROM pragma_table_info('dc_systems')")
      .map((row) => String(row.name))
      .filter((name) => name !== "id" && name !== "row_version");
    expect(columns).toHaveLength(36);
    for (const column of columns) {
      expect(trigger, `${column} missing from the trigger`).toContain(
        `NEW.${column} IS NOT OLD.${column}`,
      );
    }
  });

  it("M3b: every migration-added dc_systems column appears in the last trigger (A3 future guard)", () => {
    const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
    const sources = files.map((file) => ({ file, text: read(file) }));

    const altered = new Set<string>();
    for (const { text } of sources) {
      for (const match of text.matchAll(/ALTER TABLE dc_systems ADD COLUMN\s+([A-Za-z_][A-Za-z0-9_]*)/gi)) {
        altered.add(match[1]);
      }
    }

    const createTable = sources.find(({ text }) => /CREATE TABLE dc_systems \(/.test(text));
    expect(createTable, "0063 CREATE TABLE dc_systems not found").toBeDefined();
    const created = createTableColumns(createTable?.text ?? "", "dc_systems");
    expect(created.length).toBeGreaterThan(0);

    const triggers = sources.flatMap(({ text }) =>
      text.match(/CREATE TRIGGER dc_systems_row_version[\s\S]*?END;/g) ?? [],
    );
    expect(triggers.length).toBeGreaterThan(0);
    const lastTrigger = triggers[triggers.length - 1];

    const columns = new Set([...created, ...altered]);
    columns.delete("id");
    columns.delete("row_version");
    for (const column of columns) {
      expect(lastTrigger, `${column} added without re-creating the trigger`).toContain(
        `NEW.${column} IS NOT OLD.${column}`,
      );
    }
  });

  it("M8: 0105 drops and re-creates the trigger with exactly the 40 content columns", () => {
    const migration = ratingBasisMigration();
    const dropAt = migration.indexOf("DROP TRIGGER dc_systems_row_version");
    const createAt = migration.indexOf("CREATE TRIGGER dc_systems_row_version");
    expect(dropAt).toBeGreaterThanOrEqual(0);
    expect(createAt).toBeGreaterThanOrEqual(0);
    expect(dropAt).toBeLessThan(createAt);

    const block = /CREATE TRIGGER dc_systems_row_version[\s\S]*?END;/.exec(migration)?.[0] ?? "";
    expect(block).not.toBe("");
    const compared = new Set(
      [...block.matchAll(/NEW\.([A-Za-z_][A-Za-z0-9_]*) IS NOT OLD\.([A-Za-z_][A-Za-z0-9_]*)/g)].map(
        (match) => match[1],
      ),
    );
    expect([...block.matchAll(/NEW\.[A-Za-z_][A-Za-z0-9_]* IS NOT OLD\./g)]).toHaveLength(40);

    const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
    const sources = files.map((file) => ({ file, text: read(file) }));
    const altered = new Set<string>();
    for (const { text } of sources) {
      for (const match of text.matchAll(/ALTER TABLE dc_systems ADD COLUMN\s+([A-Za-z_][A-Za-z0-9_]*)/gi)) {
        altered.add(match[1]);
      }
    }
    const createTable = sources.find(({ text }) => /CREATE TABLE dc_systems \(/.test(text));
    expect(createTable, "0063 CREATE TABLE dc_systems not found").toBeDefined();
    const columns = new Set([...createTableColumns(createTable?.text ?? "", "dc_systems"), ...altered]);
    columns.delete("id");
    columns.delete("row_version");
    expect(columns.size).toBe(40);
    expect(compared).toEqual(columns);
  });

  it("M4: a content change bumps once; a repeated no-op does not; NULL semantics hold", () => {    insertRow(db, 1);
    applyMigration();

    db.exec("UPDATE dc_systems SET battery_capacity_amp_hours = 250 WHERE id = 1");
    expect(version(1)).toBe(2);
    db.exec("UPDATE dc_systems SET battery_capacity_amp_hours = 250 WHERE id = 1");
    expect(version(1)).toBe(2);

    db.exec("UPDATE dc_systems SET weight_kg = NULL WHERE id = 1");
    expect(version(1)).toBe(2);
    db.exec("UPDATE dc_systems SET weight_kg = 5 WHERE id = 1");
    expect(version(1)).toBe(3);
    db.exec("UPDATE dc_systems SET weight_kg = NULL WHERE id = 1");
    expect(version(1)).toBe(4);
  });

  it("M5: one content UPDATE raises row_version by exactly 1 with recursive_triggers ON and OFF", () => {
    insertRow(db, 1);
    insertRow(db, 2);
    applyMigration();

    db.exec("PRAGMA recursive_triggers = ON");
    db.exec("UPDATE dc_systems SET charger_amps = 125 WHERE id = 1");
    expect(version(1)).toBe(2);

    db.exec("PRAGMA recursive_triggers = OFF");
    db.exec("UPDATE dc_systems SET charger_amps = 125 WHERE id = 2");
    expect(version(2)).toBe(2);
  });

  it("M6: lifecycle changes bump once, a row_version self-write does not, and trigger rows are not counted", () => {
    insertRow(db, 1);
    insertRow(db, 2);
    applyMigration();

    db.exec(
      "UPDATE dc_systems SET status = 'published', published_at = datetime('now') WHERE id = 1",
    );
    expect(version(1)).toBe(2);

    db.exec("UPDATE dc_systems SET row_version = row_version WHERE id = 1");
    expect(version(1)).toBe(2);

    db.exec("UPDATE dc_systems SET charger_amps = 110 WHERE id IN (1, 2)");
    expect(count("SELECT changes() AS n")).toBe(2);
    expect(version(1)).toBe(3);
    expect(version(2)).toBe(2);
  });

  it("M7: a custodian supersede raises the old row's row_version; an unchanged apply moves none", async () => {
    const { db: hdb, d1: hd1 } = createRegistryDb();
    try {
      applyDcSystemsSchema(hdb);
      hdb.exec(extractDdl("0086_organisations-memberships.sql", "CREATE TABLE memberships ("));
      hdb.exec(`INSERT INTO users (id, email, email_domain, domain_type, role) VALUES
        ('u-op', 'op@example.test', 'example.test', 'business', 'admin');`);
      hdb.exec(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
        VALUES ('u-op', 'org_ebatt', 'owner', 'all', 1, 'backfill');`);

      const custodianVersions = (): Row[] =>
        rowsOn(hdb, "SELECT id, system_code, status, row_version, superseded_by FROM dc_systems ORDER BY id");
      /** One-row custodian file, diffed against the live custodian state, applied as the operator. */
      const applyFile = async (capacityAh: number) => {
        const incoming = [fileRow("EBATT-DCSC-M7", capacityAh)];
        const diff = diffCustodianRows(incoming, await loadCustodianState(hd1));
        const outcome = await applyCustodianDiff(hd1, "u-op", diff);
        expect(outcome.kind).toBe("applied");
        return outcome as { kind: "applied"; result: { inserted: number; superseded: number; withdrawn: number; complete: boolean } };
      };

      // 1) a new code: one published row, row_version 1 — the applier writes manufacturer_id and
      //    price_minor inside the INSERT, so no UPDATE follows the insert.
      expect((await applyFile(200)).result).toEqual({ inserted: 1, superseded: 0, withdrawn: 0, complete: true });
      const first = custodianVersions();
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({ status: "published", row_version: 1, superseded_by: null });
      const firstId = Number(first[0].id);

      // 2) a changed row: the old version is superseded (its row_version rises by exactly one, the
      //    0092 trigger) and a new published version with a new id takes over.
      expect((await applyFile(250)).result).toEqual({ inserted: 1, superseded: 1, withdrawn: 0, complete: true });
      const second = custodianVersions();
      expect(second).toHaveLength(2);
      const oldRow = second.find((row) => Number(row.id) === firstId);
      const newRow = second.find((row) => Number(row.id) !== firstId);
      expect(oldRow).toMatchObject({ status: "superseded", row_version: 2 });
      expect(Number(oldRow?.superseded_by)).toBe(Number(newRow?.id));
      expect(newRow).toMatchObject({ status: "published", row_version: 1, superseded_by: null });

      // 3) the same file again: the diff is empty, so no row is written and no row_version moves.
      const snapshot = custodianVersions();
      expect((await applyFile(250)).result).toEqual({ inserted: 0, superseded: 0, withdrawn: 0, complete: true });
      expect(custodianVersions()).toEqual(snapshot);
    } finally {
      hdb.close();
    }
  });
});

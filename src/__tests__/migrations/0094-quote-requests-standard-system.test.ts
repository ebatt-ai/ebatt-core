/**
 * EBATT-679 (MT-C1-S4B) Sprint 1: migration 0094 adds `quote_requests.standard_system_id` /
 * `.standard_system_version`, two nullable INTEGER columns with no foreign key to `dc_systems`.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the
 * absent FK only shows in a real engine with `PRAGMA foreign_keys = ON`. `quote_requests` is
 * migration 0072's own DDL and `dc_systems` is built from 0063 + 0090, so neither table can drift.
 *
 * Proves: the column shapes, that a pre-existing row reads NULL, that deleting a referenced
 * dc_systems row (the custodian import's DELETE) still succeeds, and additive-only SQL.
 * Does NOT prove: production state (the owner applies 0094 remotely) or Runtime Acceptance
 * (spec §8.A, scheduled for Sprint 2).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return read(files[0]);
};

const sql = migration("quote-requests-standard-system");
/** Comment-stripped SQL, for the "additive only" assertion (test 4). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** The `CREATE TABLE …` block starting at `marker`, through its `);` / `) STRICT;` terminator. */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

/** Migration 0072's real `quote_requests` DDL, renamed from the scratch table. */
const m72 = read("0072_quote-requests-source-type-codification.sql");
const ddlStart = m72.indexOf("CREATE TABLE quote_requests_new (");
const ddlEnd = m72.indexOf(") STRICT;", ddlStart) + ") STRICT;".length;
const quoteRequestsDdl = m72.slice(ddlStart, ddlEnd).replace("quote_requests_new", "quote_requests");

/** The parent tables 0090 needs, from their own migrations (pattern of the 0090 test). */
const usersDdl = extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
  "users_new",
  "users",
);
const organisationsDdl = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE organisations (");
const organisationsSeed = (read("0086_organisations-memberships.sql").match(
  /INSERT INTO organisations \(id, slug, kind, name\) VALUES[\s\S]*?;/,
) ?? [])[0];
const manufacturersDdl = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const manufacturersAlters = [
  ...(read("0069_manufacturer-vendor-type.sql").match(/ALTER TABLE manufacturers[\s\S]+?;/) ?? []),
  ...(read("0086_organisations-memberships.sql").match(/ALTER TABLE manufacturers[^;]+;/g) ?? []),
];

const DC_SYSTEM_ID = 7001;
const PRE_EXISTING = "qr_pre_0094";

let db: SqliteDb;
const rows = (query: string): Row[] => db.prepare(query).all();

function insertDcSystem(id: number): void {
  db.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage)
    VALUES (${id}, 48, 100, 500, 2100, 600, 600, 'C', 2100, 600, 600, 'B', 3, 3, 32, 'Eltek',
      'Singapore', '1.342051, 103.942513', 1000.00, 'USD', '2019-2020');
  `);
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(usersDdl);
  db.exec(organisationsDdl);
  if (organisationsSeed === undefined) throw new Error("organisations seed not found in 0086");
  db.exec(organisationsSeed);
  db.exec(manufacturersDdl);
  for (const alter of manufacturersAlters) db.exec(alter);
  db.exec(read("0063_dc-systems-catalog.sql"));
  db.exec(migration("dc-systems-publisher-owned"));
  db.exec(`
    CREATE TABLE quote_responses (id TEXT PRIMARY KEY);
    CREATE TABLE project_contexts (id TEXT PRIMARY KEY);
  `);
  db.exec(quoteRequestsDdl);
  db.exec(`
    INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status)
      VALUES ('${PRE_EXISTING}', 'u_pre', 'pre-0094', 'manual', 1, 'draft');
  `);
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-679 Sprint 1 — migration 0094 quote_requests standard-system columns", () => {
  it("1: adds two nullable INTEGER columns with no default and no FK to dc_systems", () => {
    const columns = rows("PRAGMA table_info(quote_requests)");
    for (const name of ["standard_system_id", "standard_system_version"]) {
      const column = columns.find((c) => c.name === name);
      expect(column).toBeDefined();
      expect(column?.type).toBe("INTEGER");
      expect(column?.notnull).toBe(0);
      expect(column?.dflt_value).toBeNull();
    }
    const fks = rows("PRAGMA foreign_key_list(quote_requests)");
    expect(fks.filter((fk) => fk.table === "dc_systems")).toEqual([]);
  });

  it("2: a row inserted before 0094 reads both columns NULL", () => {
    const [row] = rows(
      `SELECT standard_system_id, standard_system_version FROM quote_requests WHERE id = '${PRE_EXISTING}'`,
    );
    expect(row).toEqual({ standard_system_id: null, standard_system_version: null });
  });

  it("3: deleting a referenced dc_systems row succeeds and the RFQ keeps its snapshot", () => {
    insertDcSystem(DC_SYSTEM_ID);
    db.exec(`
      INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status,
        standard_system_id, standard_system_version)
        VALUES ('qr_named', 'u_pre', 'names a system', 'dcsc_configurator', 1, 'draft', ${DC_SYSTEM_ID}, 3);
    `);
    expect(() => db.exec(`DELETE FROM dc_systems WHERE id = ${DC_SYSTEM_ID}`)).not.toThrow();
    expect(rows(`SELECT id FROM dc_systems WHERE id = ${DC_SYSTEM_ID}`)).toEqual([]);
    const [row] = rows(
      "SELECT standard_system_id, standard_system_version FROM quote_requests WHERE id = 'qr_named'",
    );
    expect(row).toEqual({ standard_system_id: DC_SYSTEM_ID, standard_system_version: 3 });
  });

  it("4: is additive only — no DROP, REFERENCES or CHECK", () => {
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/\bREFERENCES\b/i);
    expect(flat).not.toMatch(/\bCHECK\b/i);
    expect(flat.match(/ALTER TABLE quote_requests ADD COLUMN/g)).toHaveLength(2);
  });
});

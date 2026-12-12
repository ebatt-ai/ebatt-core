/**
 * Real-SQLite tests for the EBATT-678 market queries (plan cases 14–16 and 18): the
 * `json_each` market clause on the real 0090 schema. A mock cannot prove JSON1
 * behaviour, NULL handling or a malformed value, so this runs on `node:sqlite`
 * through `openSqlite` with the parent tables, 0063 and 0090 extracted from the
 * migrations themselves (the publisher-queries-sqlite.test.ts pattern).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { prefilterCandidateDcSystems } from "../queries";

type Row = Record<string, unknown>;

const OPERATOR = "org_ebatt";
const KERERU = "org_kereru";
const SUSPENDED = "org_suspended";

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

/** The `CREATE TABLE …` block starting at `marker`, through its terminator. */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

const usersDdl = extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
  "users_new",
  "users",
);
const organisationsDdl = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE organisations (");
const manufacturersDdl = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const manufacturersAlters = [
  ...(read("0069_manufacturer-vendor-type.sql").match(/ALTER TABLE manufacturers[\s\S]+?;/) ?? []),
  ...(read("0086_organisations-memberships.sql").match(/ALTER TABLE manufacturers[^;]+;/g) ?? []),
];

const emptyMeta = (changes = 0) => ({
  duration: 0,
  size_after: 0,
  rows_read: 0,
  rows_written: changes,
  last_row_id: 0,
  changes,
});

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

/** D1Database over the same handle (the publisher-queries-sqlite.test.ts adapter). */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint };
    };
    let args: unknown[] = [];
    const readRows = (): Row[] => widened.all(...args).map((row) => ({ ...row }));
    const statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({ results: readRows(), success: true, meta: emptyMeta() }),
      first: async () => readRows()[0] ?? null,
      run: async () => {
        const { changes } = widened.run(...args);
        return { results: [], success: true, meta: emptyMeta(Number(changes)) };
      },
      execute: () => {
        const { changes } = widened.run(...args);
        return { results: [] as Row[], changes: Number(changes) };
      },
    };
    return statement;
  };
  const db = {
    prepare,
    async batch(statements: Array<{ execute: () => { results: Row[]; changes: number } }>) {
      handle.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          const { results: rows, changes } = statement.execute();
          return { results: rows, success: true, meta: emptyMeta(changes) };
        });
        handle.exec("COMMIT");
        return results;
      } catch (error) {
        handle.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return db as unknown as D1Database;
}

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

let db: SqliteDb;
let d1: D1Database;

const rows = (query: string): Row[] => db.prepare(query).all().map((row) => ({ ...row }));

function setup(): void {
  db = openSqlite(":memory:");
  d1 = adapter(db);
  db.exec(usersDdl);
  db.exec(organisationsDdl);
  db.exec(manufacturersDdl);
  for (const alter of manufacturersAlters) db.exec(alter);
  db.exec(read("0063_dc-systems-catalog.sql"));
  db.exec(read("0090_dc-systems-publisher-owned.sql"));
  db.exec(`
    INSERT INTO organisations (id, slug, kind, name, status) VALUES
      ('${OPERATOR}', 'ebatt', 'operator', 'eBatt.ai', 'active'),
      ('${KERERU}', 'kereru', 'business', 'Kereru Power', 'active'),
      ('${SUSPENDED}', 'suspended', 'business', 'Suspended Co', 'suspended');
  `);
}

afterEach(() => {
  db.close();
});

interface InsertOpts {
  id: number;
  publisherOrg: string;
  market: string | null;
  status?: string;
}

function insertRow(opts: InsertOpts): void {
  db.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage,
      publisher_org_id, version, status, market_countries)
    VALUES (${opts.id}, 48, 200, 400, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3, 32,
      'Kereru Power', 'New Zealand', '1.342051, 103.942513', 1000, 'USD', 'unreviewed', '2026',
      ${lit(opts.publisherOrg)}, 1, ${lit(opts.status ?? "published")},
      ${opts.market === null ? "NULL" : lit(opts.market)});
  `);
}

const REQ = {
  nominalBatteryVoltage: 48,
  optimumChargerContinuousRatingA: 100,
  optimumBatteryCapacityAh: 200,
};

const ids = async (country?: string): Promise<number[]> =>
  (await prefilterCandidateDcSystems(d1, REQ, country)).map((row) => row.id).sort((a, b) => a - b);

describe("EBATT-678 market prefilter on real SQLite", () => {
  beforeEach(setup);

  it("(14) keeps a NULL-market row when a country is given", async () => {
    insertRow({ id: 100, publisherOrg: KERERU, market: null });
    expect(await ids("NZ")).toEqual([100]);
  });

  it("(15) keeps only rows whose JSON array lists the country", async () => {
    insertRow({ id: 101, publisherOrg: KERERU, market: '["AU"]' });
    insertRow({ id: 102, publisherOrg: KERERU, market: '["AU","NZ"]' });
    expect(await ids("NZ")).toEqual([102]);
  });

  it("(16) reads a malformed market_countries as [] instead of aborting", async () => {
    insertRow({ id: 103, publisherOrg: KERERU, market: "AU;NZ" });
    await expect(ids("NZ")).resolves.toEqual([]);
  });

  it("(18) returns the same id set with no country as the unchanged predicate", async () => {
    insertRow({ id: 301, publisherOrg: KERERU, market: null });
    insertRow({ id: 302, publisherOrg: KERERU, market: '["AU"]' });
    insertRow({ id: 303, publisherOrg: KERERU, market: '["NZ"]' });
    insertRow({ id: 304, publisherOrg: KERERU, market: "AU;NZ" });
    insertRow({ id: 305, publisherOrg: SUSPENDED, market: '["NZ"]' });

    expect(await ids()).toEqual([301, 302, 303, 304]);
    const sqlCount = Number(
      rows(`SELECT COUNT(*) AS n FROM dc_systems d
        JOIN organisations o ON o.id = d.publisher_org_id
        WHERE d.status = 'published' AND o.status = 'active'
          AND d.battery_voltage = 48 AND d.charger_amps >= 100
          AND d.battery_capacity_amp_hours >= 200`)[0]?.n,
    );
    expect(sqlCount).toBe(4);
  });
});

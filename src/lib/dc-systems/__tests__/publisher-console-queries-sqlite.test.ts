/**
 * Real-SQLite tests for the publisher console list (EBATT-677 Sprint 2, plan
 * Phase 2.1 cases 1–6 / spec tests 1–2). The harness follows
 * publisher-queries-sqlite.test.ts: the dc_systems DDL is read from
 * migrations 0063 + 0090, and a reduced adapter exposes only the
 * `.prepare().bind().all()` path the read uses.
 *
 * Proves the live/all/single-status filters, voltage and code narrowing,
 * cross-org and custodian isolation, version ordering and the 1000-row bound.
 * Does NOT prove D1 latency or the production index plan.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  listPublisherSystems,
  PUBLISHER_LIST_LIMIT,
} from "../publisher-console-queries";

type Row = Record<string, unknown>;

const KERERU = "org_kereru";
const SECOND = "org_second";
const EBATT = "org_ebatt";

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (value === undefined ? null : value));

/** Minimal Read adapter: `.prepare().bind().all()` only, like the D1 read path. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
    };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({
        results: widened.all(...args).map((row) => ({ ...row })),
        success: true,
        meta: { duration: 0, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
      }),
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

function setup(): void {
  // 0090's ALTERs reference these tables and its backfill inserts a manufacturer.
  db.exec("CREATE TABLE organisations (id TEXT PRIMARY KEY, slug TEXT, kind TEXT, name TEXT);");
  db.exec("CREATE TABLE manufacturers (id INTEGER PRIMARY KEY, name TEXT UNIQUE, vendor_type TEXT);");
  db.exec(read("0063_dc-systems-catalog.sql"));
  db.exec(read("0090_dc-systems-publisher-owned.sql"));
  db.exec(`INSERT INTO organisations (id, slug, kind, name) VALUES
    ('${KERERU}', 'kereru', 'business', 'Kereru Power'),
    ('${SECOND}', 'second', 'business', 'Second Co'),
    ('${EBATT}', 'ebatt', 'operator', 'eBatt.ai');`);
}

interface InsertOptions {
  id: number;
  org: string;
  code: string | null;
  status?: string;
  version?: number;
  voltage?: number;
  publishedAt?: string | null;
}

/** One full dc_systems row, inserted directly into the migrated table. */
function insertRow(opts: InsertOptions): void {
  const status = opts.status ?? "published";
  const version = opts.version ?? 1;
  const voltage = opts.voltage ?? 48;
  const publishedAt =
    opts.publishedAt === undefined
      ? status === "published"
        ? "'2026-01-01T00:00:00Z'"
        : "NULL"
      : opts.publishedAt === null
        ? "NULL"
        : `'${opts.publishedAt}'`;
  db.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
      publisher_org_id, system_code, version, status, published_at)
    VALUES (${opts.id}, ${voltage}, 100, 200, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3,
      32, 'Kereru Power', 'New Zealand', '1.342051, 103.942513', 1000, 'AUD', '2026',
      '${opts.org}', ${opts.code === null ? "NULL" : `'${opts.code}'`},
      ${version}, '${status}', ${publishedAt});
  `);
}

function seedFixtures(): void {
  // org A history: H v1 superseded, H v2 published, P pending, W withdrawn, V24 published.
  insertRow({ id: 1, org: KERERU, code: "H", version: 1, status: "superseded" });
  insertRow({ id: 2, org: KERERU, code: "H", version: 2, status: "published" });
  insertRow({ id: 3, org: KERERU, code: "P", status: "pending_review" });
  insertRow({ id: 4, org: KERERU, code: "W", status: "withdrawn" });
  insertRow({ id: 5, org: KERERU, code: "V24", voltage: 24 });
  // org B and the custodian must never appear.
  insertRow({ id: 6, org: SECOND, code: "B-1" });
  insertRow({ id: 7, org: EBATT, code: null });
}

const codes = (rows: ReadonlyArray<{ system_code: string | null }>): string[] =>
  rows.map((row) => String(row.system_code));

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  db = openSqlite(":memory:");
  d1 = adapter(db);
  setup();
});

afterEach(() => {
  db.close();
});

describe("listPublisherSystems on real SQLite", () => {
  it("(1) live returns only the publisher's pending_review and published rows", async () => {
    seedFixtures();
    const { rows, truncated } = await listPublisherSystems(d1, KERERU, { status: "live" });
    expect(truncated).toBe(false);
    expect(rows.map((row) => row.id).sort((a, b) => a - b)).toEqual([2, 3, 5]);
    expect(codes(rows).sort()).toEqual(["H", "P", "V24"]);
    expect(rows.every((row) => row.publisher_org_id === KERERU)).toBe(true);
  });

  it("(2) all + systemCode returns every version, newest first", async () => {
    seedFixtures();
    const { rows } = await listPublisherSystems(d1, KERERU, { status: "all", systemCode: "H" });
    expect(rows.map((row) => [row.version, row.status])).toEqual([
      [2, "published"],
      [1, "superseded"],
    ]);
  });

  it("(3) the voltage filter narrows the live set", async () => {
    seedFixtures();
    const { rows } = await listPublisherSystems(d1, KERERU, {
      status: "live",
      batteryVoltage: 24,
    });
    expect(codes(rows)).toEqual(["V24"]);
  });

  it("(4) a single status filter returns only that status", async () => {
    seedFixtures();
    const { rows } = await listPublisherSystems(d1, KERERU, { status: "withdrawn" });
    expect(codes(rows)).toEqual(["W"]);
  });

  it("(5) never returns another org's rows, a custodian row or a NULL code", async () => {
    seedFixtures();
    const { rows } = await listPublisherSystems(d1, KERERU, { status: "all" });
    expect(rows.some((row) => row.publisher_org_id === SECOND)).toBe(false);
    expect(rows.some((row) => row.publisher_org_id === EBATT)).toBe(false);
    expect(rows.some((row) => row.system_code === null)).toBe(false);
  });

  it("(6) bounds the result at PUBLISHER_LIST_LIMIT and reports truncation", async () => {
    const statements: string[] = [];
    for (let i = 0; i < PUBLISHER_LIST_LIMIT + 1; i += 1) {
      const code = `T${String(i).padStart(4, "0")}`;
      statements.push(
        `INSERT INTO dc_systems (battery_voltage, charger_amps, battery_capacity_amp_hours,
          charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
          charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
          battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
          charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
          country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
          publisher_org_id, system_code, version, status, published_at)
        VALUES (48, 100, 200, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3, 32,
          'Kereru Power', 'New Zealand', '1.342051, 103.942513', 1000, 'AUD', '2026',
          '${KERERU}', '${code}', 1, 'published', '2026-01-01T00:00:00Z');`,
      );
    }
    db.exec(statements.join("\n"));

    const truncated = await listPublisherSystems(d1, KERERU, { status: "live" });
    expect(truncated.rows).toHaveLength(PUBLISHER_LIST_LIMIT);
    expect(truncated.truncated).toBe(true);

    db.exec(`DELETE FROM dc_systems WHERE system_code = 'T0000';`);
    const exact = await listPublisherSystems(d1, KERERU, { status: "live" });
    expect(exact.rows).toHaveLength(PUBLISHER_LIST_LIMIT);
    expect(exact.truncated).toBe(false);
  });
});

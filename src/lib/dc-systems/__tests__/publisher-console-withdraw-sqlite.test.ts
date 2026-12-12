/**
 * Real-SQLite tests for `withdrawPublisherSystem` (EBATT-677 Sprint 3, plan
 * Phase 3.3 W1–W7 / spec tests 1–4). Harness copied from
 * publisher-queries-sqlite.test.ts:40-262 — the same transactional,
 * change-reporting adapter over the migrations' own DDL. The Sprint 2 console
 * SQLite file's adapter is read-only, hence this separate file.
 *
 * Proves: one code's live rows are withdrawn and superseded history is
 * untouched, pending rows withdraw, A4's two-live-rows case, not_found for an
 * unknown/other-org/already-withdrawn code, the real ACTOR_GUARD abort for a
 * member and a suspended C1 grant, and (only when 0092 exists) exactly one
 * row_version bump. Does NOT reproduce workerd's `meta.changes` trigger
 * double-count: node:sqlite's change count excludes trigger writes; RA-677d is
 * the runtime check for that.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { withdrawPublisherSystem } from "../publisher-console-queries";
import type { PublisherActor } from "../publisher-queries";

type Row = Record<string, unknown>;

const KERERU = "org_kereru";
const SECOND = "org_second";
const EBATT = "org_ebatt";
const ADMIN: PublisherActor = { orgId: KERERU, userId: "u-admin" };
const MEMBER: PublisherActor = { orgId: KERERU, userId: "u-member" };

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const HAS_0092 = existsSync(join(dir, "0092_dc-systems-row-version.sql"));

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
const membershipsDdl = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE memberships (");
const capabilityGrantsDdl = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE capability_grants (");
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

/** Transactional AND change-reporting D1Database over the same handle.
 *  RETURNING statements count as reads, as EBATT-676's harness does, so this
 *  file works before and after that merge. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint };
    };
    const isRead = /^\s*(SELECT|WITH)\b/i.test(query) || /\bRETURNING\b/i.test(query);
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
        if (isRead) return { results: readRows(), changes: 0 };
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
  db.exec(usersDdl);
  db.exec(organisationsDdl);
  db.exec(membershipsDdl);
  db.exec(capabilityGrantsDdl);
  db.exec(manufacturersDdl);
  for (const alter of manufacturersAlters) db.exec(alter);
  db.exec(read("0063_dc-systems-catalog.sql"));
  db.exec(read("0090_dc-systems-publisher-owned.sql"));
  if (HAS_0092) db.exec(read("0092_dc-systems-row-version.sql"));
  // EBATT-717: the withdraw batch now appends the registry statements, and this adapter compiles
  // SQL eagerly, so the products tables must exist before the first write.
  db.exec(extractDdl("0097_product-registry.sql", "CREATE TABLE brands ("));
  db.exec(extractDdl("0097_product-registry.sql", "CREATE TABLE products ("));
  db.exec(`
    INSERT INTO users (id, email, email_domain, domain_type) VALUES
      ('u-admin', 'admin@example.test', 'example.test', 'business'),
      ('u-member', 'member@example.test', 'example.test', 'business'),
      ('u-second', 'second@example.test', 'example.test', 'business');
    INSERT INTO organisations (id, slug, kind, name) VALUES
      ('${EBATT}', 'ebatt', 'operator', 'eBatt.ai'),
      ('${KERERU}', 'kereru', 'business', 'Kereru Power'),
      ('${SECOND}', 'second', 'business', 'Second Co');
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      ('u-admin', '${KERERU}', 'admin', 'all', 1, 'backfill'),
      ('u-member', '${KERERU}', 'member', 'own', 0, 'backfill'),
      ('u-second', '${SECOND}', 'admin', 'all', 1, 'backfill');
    INSERT INTO capability_grants (org_id, capability, status, granted_by) VALUES
      ('${KERERU}', 'C1', 'active', 'test'),
      ('${SECOND}', 'C1', 'active', 'test');
    INSERT INTO manufacturers (name, vendor_type, org_id) VALUES ('Kereru Power', 'dc_system', '${KERERU}');
  `);
}

/** One full row inserted directly (fixtures, other-org and custodian rows). */
function insertDirectRow(opts: {
  id: number;
  publisherOrg: string;
  systemCode: string | null;
  status?: string;
  version?: number;
  publishedAt?: string | null;
  supersededBy?: number | null;
}): void {
  const status = opts.status ?? "published";
  const version = opts.version ?? 1;
  const publishedAt =
    opts.publishedAt === undefined
      ? "datetime('now')"
      : opts.publishedAt === null
        ? "NULL"
        : lit(opts.publishedAt);
  const supersededBy = opts.supersededBy === undefined || opts.supersededBy === null ? "NULL" : String(opts.supersededBy);
  db.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
      publisher_org_id, system_code, version, status, published_at, superseded_by)
    VALUES (${opts.id}, 48, 100, 200, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3, 32,
      'Kereru Power', 'New Zealand', '1.342051, 103.942513', 1000, 'AUD', '2026',
      ${lit(opts.publisherOrg)}, ${opts.systemCode === null ? "NULL" : lit(opts.systemCode)},
      ${version}, ${lit(status)}, ${publishedAt}, ${supersededBy});
  `);
}

/** H v1 superseded by H v2 (published); P pending; D v1 published + v2 pending;
 *  W withdrawn; X published for the second org; one NULL-coded custodian row. */
function seedFixtures(): void {
  insertDirectRow({ id: 2, publisherOrg: KERERU, systemCode: "H", version: 2, status: "published" });
  insertDirectRow({ id: 1, publisherOrg: KERERU, systemCode: "H", version: 1, status: "superseded", publishedAt: null, supersededBy: 2 });
  insertDirectRow({ id: 3, publisherOrg: KERERU, systemCode: "P", version: 1, status: "pending_review", publishedAt: null });
  insertDirectRow({ id: 4, publisherOrg: KERERU, systemCode: "D", version: 1, status: "published" });
  insertDirectRow({ id: 5, publisherOrg: KERERU, systemCode: "D", version: 2, status: "pending_review", publishedAt: null });
  insertDirectRow({ id: 6, publisherOrg: KERERU, systemCode: "W", version: 1, status: "withdrawn", publishedAt: null });
  insertDirectRow({ id: 7, publisherOrg: SECOND, systemCode: "X", version: 1, status: "published" });
  insertDirectRow({ id: 8, publisherOrg: EBATT, systemCode: null, version: 1, status: "published" });
}

const snapshot = (): Row[] =>
  rows(
    "SELECT id, publisher_org_id, system_code, version, status, published_at, superseded_by " +
      "FROM dc_systems ORDER BY id",
  );

const statusOf = (id: number): string => String(rows(`SELECT status FROM dc_systems WHERE id = ${id}`)[0]?.status);

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  setup();
  seedFixtures();
  d1 = adapter(db);
});

afterEach(() => {
  db.close();
});

describe("withdrawPublisherSystem on real SQLite", () => {
  it("W1: withdraws a published code and leaves its superseded history untouched", async () => {
    const before = snapshot();
    const outcome = await withdrawPublisherSystem(d1, ADMIN, "H");
    expect(outcome).toEqual({
      kind: "withdrawn",
      systemCode: "H",
      withdrawn: 1,
      rows: [{ id: 2, version: 2 }],
    });
    expect(statusOf(2)).toBe("withdrawn");
    const hV1 = rows("SELECT status, superseded_by FROM dc_systems WHERE id = 1")[0];
    expect(hV1).toEqual({ status: "superseded", superseded_by: 2 });
    const after = snapshot();
    expect(after.filter((row) => Number(row.id) !== 2)).toEqual(
      before.filter((row) => Number(row.id) !== 2),
    );
    expect(after.filter((row) => Number(row.id) === 2)[0]?.status).toBe("withdrawn");
  });

  it("W2: withdraws a pending row", async () => {
    const outcome = await withdrawPublisherSystem(d1, ADMIN, "P");
    expect(outcome).toEqual({
      kind: "withdrawn",
      systemCode: "P",
      withdrawn: 1,
      rows: [{ id: 3, version: 1 }],
    });
    expect(statusOf(3)).toBe("withdrawn");
  });

  it("W3 (A4): withdraws both live rows of a partially uploaded code", async () => {
    const outcome = await withdrawPublisherSystem(d1, ADMIN, "D");
    expect(outcome).toEqual({
      kind: "withdrawn",
      systemCode: "D",
      withdrawn: 2,
      rows: [
        { id: 5, version: 2 },
        { id: 4, version: 1 },
      ],
    });
    expect(statusOf(4)).toBe("withdrawn");
    expect(statusOf(5)).toBe("withdrawn");
  });

  it("W4: unknown, other-org and already-withdrawn codes are not_found and write nothing", async () => {
    const before = snapshot();
    await expect(withdrawPublisherSystem(d1, ADMIN, "NOPE")).resolves.toEqual({ kind: "not_found" });
    await expect(withdrawPublisherSystem(d1, ADMIN, "X")).resolves.toEqual({ kind: "not_found" });
    await expect(withdrawPublisherSystem(d1, ADMIN, "W")).resolves.toEqual({ kind: "not_found" });
    expect(snapshot()).toEqual(before);
  });

  it("W5b: the withdrawn code's product turns org_private; a refused withdraw writes no product", async () => {
    const productCount = (): number => rows("SELECT id FROM products").length;
    const productOf = (id: number): Row | undefined =>
      rows(`SELECT visibility, owner_org_id FROM products WHERE spec_table = 'dc_systems' AND spec_id = '${id}'`)[0];

    await expect(withdrawPublisherSystem(d1, MEMBER, "H")).resolves.toEqual({ kind: "forbidden" });
    expect(productCount()).toBe(0);

    await expect(withdrawPublisherSystem(d1, ADMIN, "H")).resolves.toMatchObject({ kind: "withdrawn", withdrawn: 1 });
    // Every version of the code is upserted: the withdrawn v2 and its superseded v1.
    expect(productOf(2)).toMatchObject({ visibility: "org_private", owner_org_id: KERERU });
    expect(productOf(1)).toMatchObject({ visibility: "org_private", owner_org_id: KERERU });
  });

  it("W5: a member's real ACTOR_GUARD abort is forbidden and writes nothing", async () => {
    const before = snapshot();
    await expect(withdrawPublisherSystem(d1, MEMBER, "H")).resolves.toEqual({ kind: "forbidden" });
    expect(snapshot()).toEqual(before);
    expect(statusOf(2)).toBe("published");
  });

  it("W5: a suspended C1 grant is forbidden and writes nothing", async () => {
    db.exec(`UPDATE capability_grants SET status = 'suspended' WHERE org_id = '${KERERU}' AND capability = 'C1'`);
    const before = snapshot();
    await expect(withdrawPublisherSystem(d1, ADMIN, "H")).resolves.toEqual({ kind: "forbidden" });
    expect(snapshot()).toEqual(before);
  });

  it.skipIf(!HAS_0092)("W6: the 0092 trigger bumps the withdrawn row's row_version by exactly 1", async () => {
    const beforeV2 = Number(rows("SELECT row_version FROM dc_systems WHERE id = 2")[0]?.row_version);
    const beforeV1 = Number(rows("SELECT row_version FROM dc_systems WHERE id = 1")[0]?.row_version);
    const outcome = await withdrawPublisherSystem(d1, ADMIN, "H");
    expect(outcome).toMatchObject({ kind: "withdrawn", withdrawn: 1 });
    expect(Number(rows("SELECT row_version FROM dc_systems WHERE id = 2")[0]?.row_version)).toBe(beforeV2 + 1);
    expect(Number(rows("SELECT row_version FROM dc_systems WHERE id = 1")[0]?.row_version)).toBe(beforeV1);
  });

  it("W7: the custodian actor throws before any write", async () => {
    const before = snapshot();
    await expect(
      withdrawPublisherSystem(d1, { orgId: EBATT, userId: "u-admin" }, "H"),
    ).rejects.toThrow("operator custodian");
    expect(snapshot()).toEqual(before);
  });
});

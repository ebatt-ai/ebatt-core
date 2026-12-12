/**
 * Real-SQLite tests for the operator review queue (EBATT-671 Sprint 5, plan
 * R1–R6, amendment A6): the A1 guard only shows its real behaviour in a real
 * engine — a failed guard writes NULL into NOT NULL `status`, SQLite aborts the
 * statement, and the transactional adapter rolls the whole batch back. The
 * adapter is the publisher-queries-sqlite.test.ts one: both transactional and
 * change-reporting.
 *
 * Proves: operator approve, non-operator refusal with rollback, a suspended
 * operator org, reject, a stale id set, and a two-chunk atomic approve plus a
 * refused two-chunk batch. Does NOT prove D1's own rollback on workerd
 * (Sprint 5's probe).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { DcSystemRow } from "../types";
import { hashPendingRows, reviewPendingPublication } from "../review-queue";

type Row = Record<string, unknown>;

const KERERU = "org_kereru";
const SECOND = "org_second";
const EBATT = "org_ebatt";
const OPERATOR = "u-op";
const KERERU_ADMIN = "u-pba";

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

/** Transactional AND change-reporting D1Database over the same handle. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint };
    };
    // A RETURNING statement returns rows like a SELECT; node:sqlite's run() drops them.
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
const count = (query: string): number => Number(rows(query)[0]?.n);

function setupSchema(): void {
  db.exec(usersDdl);
  db.exec(organisationsDdl);
  db.exec(membershipsDdl);
  db.exec(capabilityGrantsDdl);
  db.exec(manufacturersDdl);
  for (const alter of manufacturersAlters) db.exec(alter);
  db.exec(read("0063_dc-systems-catalog.sql"));
  db.exec(read("0090_dc-systems-publisher-owned.sql"));
  db.exec(read("0092_dc-systems-row-version.sql"));
  // EBATT-717: the review batch appends the registry statements, and this adapter compiles SQL
  // eagerly, so the products tables must exist before the first batch.
  db.exec(extractDdl("0097_product-registry.sql", "CREATE TABLE brands ("));
  db.exec(extractDdl("0097_product-registry.sql", "CREATE TABLE products ("));
}

function seedIdentity(): void {
  db.exec(`
    INSERT INTO users (id, email, email_domain, domain_type, role) VALUES
      ('${OPERATOR}', 'op@example.test', 'example.test', 'business', 'super_admin'),
      ('${KERERU_ADMIN}', 'pba@example.test', 'example.test', 'business', 'admin');
    INSERT INTO organisations (id, slug, kind, name) VALUES
      ('${EBATT}', 'ebatt', 'operator', 'eBatt.ai'),
      ('${KERERU}', 'kereru', 'business', 'Kereru Power'),
      ('${SECOND}', 'second', 'business', 'Second Co');
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      ('${OPERATOR}', '${EBATT}', 'owner', 'all', 1, 'backfill'),
      ('${KERERU_ADMIN}', '${KERERU}', 'admin', 'all', 1, 'backfill');
  `);
}

const insertRow = (opts: {
  id: number;
  publisherOrg: string;
  systemCode: string;
  status?: string;
  version?: number;
  publishedAt?: string | null;
}): void => {
  const status = opts.status ?? "pending_review";
  const publishedAt =
    opts.publishedAt === undefined ? "NULL" : opts.publishedAt === null ? "NULL" : lit(opts.publishedAt);
  db.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
      publisher_org_id, system_code, version, status, published_at)
    VALUES (${opts.id}, 48, 100, 200, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3, 32,
      'Kereru Power', 'New Zealand', '1.342051, 103.942513', 1000, 'AUD', '2026',
      ${lit(opts.publisherOrg)}, ${lit(opts.systemCode)}, ${opts.version ?? 1},
      ${lit(status)}, ${publishedAt});
  `);
};

const pendingRows = (orgId: string): DcSystemRow[] =>
  rows(
    `SELECT * FROM dc_systems WHERE publisher_org_id = ${lit(orgId)} AND status = 'pending_review' ORDER BY id`,
  ) as unknown as DcSystemRow[];

async function review(orgId: string, userId: string, action: "approve" | "reject") {
  const pending = pendingRows(orgId);
  return reviewPendingPublication(d1, {
    userId,
    orgId,
    action,
    ids: pending.map((row) => row.id),
    queueHash: await hashPendingRows(pending),
  });
}

function snapshot(): Row[] {
  return rows("SELECT id, publisher_org_id, status, published_at FROM dc_systems ORDER BY id");
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  setupSchema();
  seedIdentity();
  d1 = adapter(db);
});

afterEach(() => {
  db.close();
});

describe("reviewPendingPublication on real SQLite (R1–R6)", () => {
  it("R1: an operator approve publishes the org's rows and leaves the other org untouched", async () => {
    insertRow({ id: 1, publisherOrg: KERERU, systemCode: "RA671-A" });
    insertRow({ id: 2, publisherOrg: KERERU, systemCode: "RA671-B" });
    insertRow({ id: 3, publisherOrg: SECOND, systemCode: "RA671-A" });

    const outcome = await review(KERERU, OPERATOR, "approve");

    expect(outcome).toMatchObject({ kind: "reviewed", requested: 2, rows: 2 });
    expect(
      rows(`SELECT status, published_at FROM dc_systems WHERE publisher_org_id = '${KERERU}' ORDER BY id`),
    ).toEqual([
      { status: "published", published_at: expect.any(String) },
      { status: "published", published_at: expect.any(String) },
    ]);
    expect(
      rows(`SELECT status, published_at FROM dc_systems WHERE publisher_org_id = '${SECOND}'`),
    ).toEqual([{ status: "pending_review", published_at: null }]);
    // EBATT-717: approve publishes the products of the reviewed codes in the same batch.
    expect(
      rows("SELECT model_number, visibility, owner_org_id FROM products WHERE spec_table = 'dc_systems' ORDER BY model_number"),
    ).toEqual([
      { model_number: "RA671-A", visibility: "public", owner_org_id: null },
      { model_number: "RA671-B", visibility: "public", owner_org_id: null },
    ]);
  });

  it("R2: a Kereru Power admin who is not operator staff is forbidden and the batch rolls back", async () => {
    insertRow({ id: 1, publisherOrg: KERERU, systemCode: "RA671-A" });
    insertRow({ id: 2, publisherOrg: KERERU, systemCode: "RA671-B" });
    const before = snapshot();

    await expect(review(KERERU, KERERU_ADMIN, "approve")).resolves.toEqual({
      kind: "forbidden",
    });
    expect(snapshot()).toEqual(before);
    expect(count(`SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'pending_review'`)).toBe(2);
  });

  it("R3: a suspended operator organisation fails the guard and nothing changes", async () => {
    insertRow({ id: 1, publisherOrg: KERERU, systemCode: "RA671-A" });
    db.exec(`UPDATE organisations SET status = 'suspended' WHERE id = '${EBATT}'`);
    const before = snapshot();

    await expect(review(KERERU, OPERATOR, "approve")).resolves.toEqual({
      kind: "forbidden",
    });
    expect(snapshot()).toEqual(before);
  });

  it("R4: reject withdraws the row and never sets published_at", async () => {
    insertRow({ id: 1, publisherOrg: KERERU, systemCode: "RA671-A" });

    const outcome = await review(KERERU, OPERATOR, "reject");

    expect(outcome).toMatchObject({ kind: "reviewed", action: "reject", rows: 1 });
    expect(
      rows(`SELECT status, published_at FROM dc_systems WHERE publisher_org_id = '${KERERU}'`),
    ).toEqual([{ status: "withdrawn", published_at: null }]);
    // EBATT-717: a reject leaves the product org_private, owned by the publisher.
    expect(
      rows("SELECT visibility, owner_org_id FROM products WHERE spec_table = 'dc_systems'"),
    ).toEqual([{ visibility: "org_private", owner_org_id: KERERU }]);
  });

  it("R5: an id that is not pending (a published row) makes the request stale", async () => {
    insertRow({ id: 1, publisherOrg: KERERU, systemCode: "RA671-A" });
    insertRow({ id: 2, publisherOrg: KERERU, systemCode: "RA671-OLD", status: "published", publishedAt: "2026-01-01 00:00:00" });
    const pending = pendingRows(KERERU);

    const outcome = await reviewPendingPublication(d1, {
      userId: OPERATOR,
      orgId: KERERU,
      action: "approve",
      ids: [1, 2],
      queueHash: await hashPendingRows(pending),
    });

    expect(outcome).toEqual({ kind: "stale" });
    expect(
      rows("SELECT id, status FROM dc_systems ORDER BY id"),
    ).toEqual([
      { id: 1, status: "pending_review" },
      { id: 2, status: "published" },
    ]);
    // EBATT-717 reviewer M1: a stale request returns before the batch, so it writes no product.
    expect(count("SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems'")).toBe(0);
  });

  it("R6: 120 pending rows approve atomically in two chunks; a refused two-chunk batch leaves all 120 pending", async () => {
    const ids = Array.from({ length: 120 }, (_, index) => index + 1);
    for (const id of ids) insertRow({ id, publisherOrg: KERERU, systemCode: `RA671-${id}` });

    await expect(review(KERERU, OPERATOR, "approve")).resolves.toMatchObject({
      kind: "reviewed",
      requested: 120,
      rows: 120,
    });
    expect(count(`SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'published'`)).toBe(120);
    expect(count(`SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems'`)).toBe(120);
    expect(count(`SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems' AND visibility = 'public'`)).toBe(120);

    // Back to pending, then refuse as a non-operator: both chunks must roll back.
    db.exec(
      `UPDATE dc_systems SET status = 'pending_review', published_at = NULL WHERE publisher_org_id = '${KERERU}'`,
    );
    await expect(review(KERERU, KERERU_ADMIN, "approve")).resolves.toEqual({
      kind: "forbidden",
    });
    expect(count(`SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'pending_review'`)).toBe(120);
    expect(count(`SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'published'`)).toBe(0);
  });
});

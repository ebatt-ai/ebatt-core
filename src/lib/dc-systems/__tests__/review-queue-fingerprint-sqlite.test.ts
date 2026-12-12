/**
 * EBATT-676 (MT_C1_S2B) real-SQLite tests for the review queue's in-batch row-fingerprint
 * check (plan R7–R11). The window being closed is a write that lands after
 * `reviewPendingPublication`'s re-read and before its `db.batch`; only a real engine and a
 * wrapper that runs the write between those two steps can show it.
 *
 * Harness: duplicated from review-queue-sqlite.test.ts (plan §4b fallback — extracting it
 * would have changed more than ~60 lines of the 307-line sibling, which stays as it was apart
 * from one `0092` exec in setupSchema).
 *
 * Proves: R7 a real `applyPublisherDiff` rewrite (A5) aborts the approve as stale; R8 the same
 * on reject; R9 a rewrite in the third check chunk; R10 a row withdrawn between read and batch;
 * R11 (A1) every row of the third chunk deleted still aborts instead of publishing chunks 1–2.
 * Does NOT prove workerd D1 (spec §8.A probe).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
} from "@/lib/cloudflare-types";
import { ratingBasisAlters } from "../../../__tests__/products/sqlite-harness";
import type { DcSystemRow } from "../types";
import { hashPendingRows, reviewPendingPublication } from "../review-queue";
import { diffPublisherRows } from "../publisher-diff";
import {
  applyPublisherDiff,
  loadPublisherState,
  type PublisherActor,
} from "../publisher-queries";
import { parsePublisherDcSystemRow, type PublisherDcSystemRow } from "../publisher-rows";

type Row = Record<string, unknown>;

const KERERU = "org_kereru";
const SECOND = "org_second";
const EBATT = "org_ebatt";
const OPERATOR = "u-op";
const KERERU_ADMIN = "u-pba";
const ADMIN: PublisherActor = { orgId: KERERU, userId: KERERU_ADMIN };
const VINTAGE = "2026";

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
          const { results: statementRows, changes } = statement.execute();
          return { results: statementRows, success: true, meta: emptyMeta(changes) };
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

/**
 * Wraps `target` so its FIRST `batch` call runs `before()` against the unwrapped adapter
 * first. The module's re-read uses `prepare(...).all()`, which the wrapper delegates without
 * running `before`, so the interposed write lands after the re-read and before the batch.
 */
function interposed(target: D1Database, before: () => Promise<void> | void): D1Database {
  let ran = false;
  const wrapper = {
    prepare: (query: string) => target.prepare(query),
    dump: () => target.dump(),
    exec: (query: string) => target.exec(query),
    async batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
      if (!ran) {
        ran = true;
        await before();
      }
      return target.batch(statements);
    },
  };
  return wrapper as unknown as D1Database;
}

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const BASE_ROW = {
  battery_voltage: 48,
  charger_amps: 100,
  battery_capacity_amp_hours: 200,
  charger_enclosure_height_mm: 2100,
  charger_enclosure_width_mm: 800,
  charger_enclosure_depth_mm: 800,
  charger_enclosure_description: "Floor-standing",
  battery_enclosure_height_mm: 2100,
  battery_enclosure_width_mm: 1200,
  battery_enclosure_depth_mm: 800,
  battery_enclosure_description: "Battery cabinet",
  charger_input_supply: 3,
  charger_input_mcb_poles_count: 3,
  charger_input_mcb_poles_rating: 32,
  vendor_description: "Kereru Power",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: 1000,
  currency_type: "AUD",
};

const parsedRow = (overrides: Record<string, unknown> = {}): PublisherDcSystemRow => {
  const result = parsePublisherDcSystemRow({ ...BASE_ROW, ...overrides });
  if (result.errors.length > 0) throw new Error(JSON.stringify(result.errors));
  return result.rows[0];
};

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
  // EBATT-725: the writer's INSERT names 0105's three basis columns (ALTERs only — the file's
  // triggers read catalogue_reviews, which this harness does not build).
  for (const alter of ratingBasisAlters()) db.exec(alter);
  // EBATT-717: every apply/review batch now appends the registry statements; this adapter compiles
  // SQL eagerly, so the products tables must exist or prepare throws before the batch runs.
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
    INSERT INTO capability_grants (org_id, capability, status, granted_by) VALUES
      ('${KERERU}', 'C1', 'active', 'test');
    INSERT INTO manufacturers (name, vendor_type, org_id) VALUES ('Kereru Power', 'dc_system', '${KERERU}');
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

const rowVersion = (systemCode: string): unknown =>
  rows(`SELECT row_version FROM dc_systems WHERE system_code = ${lit(systemCode)}`)[0]?.row_version;

async function review(
  target: D1Database,
  action: "approve" | "reject",
  orgId = KERERU,
  userId = OPERATOR,
) {
  const pending = pendingRows(orgId);
  return reviewPendingPublication(target, {
    userId,
    orgId,
    action,
    ids: pending.map((row) => row.id),
    queueHash: await hashPendingRows(pending),
  });
}

/** Publisher write path used for R7's interposition (A5). */
async function applyPublisher(
  incoming: readonly PublisherDcSystemRow[],
  target: D1Database = d1,
) {
  const state = await loadPublisherState(target, KERERU);
  const diff = diffPublisherRows(incoming, state, { scope: "range", dataVintage: VINTAGE });
  return applyPublisherDiff(target, ADMIN, diff, { dataVintage: VINTAGE, publish: false });
}

function seedTwoPending(): void {
  insertRow({ id: 1, publisherOrg: KERERU, systemCode: "RA676-A" });
  insertRow({ id: 2, publisherOrg: KERERU, systemCode: "RA676-B" });
}

function seedManyPending(total: number): void {
  for (let id = 1; id <= total; id += 1) {
    insertRow({ id, publisherOrg: KERERU, systemCode: `RA676-${id}` });
  }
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

describe("reviewPendingPublication fingerprint interposition on real SQLite (R7–R11)", () => {
  it("R7: a real publisher rewrite between re-read and batch makes approve stale; the rewrite stands", async () => {
    const first = await applyPublisher([
      parsedRow({ system_code: "RA676-A" }),
      parsedRow({ system_code: "RA676-B" }),
    ]);
    expect(first.kind).toBe("applied");

    const wrapper = interposed(d1, async () => {
      const rewrite = await applyPublisher([
        parsedRow({ system_code: "RA676-A" }),
        parsedRow({ system_code: "RA676-B", battery_capacity_amp_hours: 250 }),
      ]);
      expect(rewrite).toMatchObject({ kind: "applied", result: { rewritten: 1 } });
    });

    await expect(review(wrapper, "approve")).resolves.toEqual({ kind: "stale" });

    expect(
      rows(`SELECT system_code, status, published_at, battery_capacity_amp_hours FROM dc_systems ORDER BY system_code`),
    ).toEqual([
      { system_code: "RA676-A", status: "pending_review", published_at: null, battery_capacity_amp_hours: 200 },
      { system_code: "RA676-B", status: "pending_review", published_at: null, battery_capacity_amp_hours: 250 },
    ]);
    expect(rowVersion("RA676-A")).toBe(1);
    expect(rowVersion("RA676-B")).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'published'")).toBe(0);
    // EBATT-717 reviewer M1: the stale review writes nothing — the publisher path's two products
    // stay org_private, owned by the publisher, and still carry the rewrite's 250 Ah.
    expect(
      rows(
        "SELECT model_number, name, visibility, owner_org_id FROM products WHERE spec_table = 'dc_systems' ORDER BY model_number",
      ),
    ).toEqual([
      {
        model_number: "RA676-A",
        name: "Kereru Power 48 V 100 A 200 Ah",
        visibility: "org_private",
        owner_org_id: "org_kereru",
      },
      {
        model_number: "RA676-B",
        name: "Kereru Power 48 V 100 A 250 Ah",
        visibility: "org_private",
        owner_org_id: "org_kereru",
      },
    ]);
  });

  it("R8: the same interposition on reject gives stale and withdraws nothing", async () => {
    seedTwoPending();

    const wrapper = interposed(d1, () => {
      db.exec("UPDATE dc_systems SET battery_capacity_amp_hours = 250 WHERE system_code = 'RA676-B'");
    });

    await expect(review(wrapper, "reject")).resolves.toEqual({ kind: "stale" });
    expect(
      rows("SELECT system_code, status FROM dc_systems ORDER BY system_code"),
    ).toEqual([
      { system_code: "RA676-A", status: "pending_review" },
      { system_code: "RA676-B", status: "pending_review" },
    ]);
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'withdrawn'")).toBe(0);
    // EBATT-717 reviewer M1: the stale reject writes no product either.
    expect(count("SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems'")).toBe(0);
  });

  it("R9: a rewrite of row 110 in the third check chunk aborts the whole 120-row approve", async () => {
    seedManyPending(120);

    const wrapper = interposed(d1, () => {
      db.exec("UPDATE dc_systems SET battery_capacity_amp_hours = 250 WHERE id = 110");
    });

    await expect(review(wrapper, "approve")).resolves.toEqual({ kind: "stale" });
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'published'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'pending_review'")).toBe(120);
    // EBATT-717 reviewer M1: the stale approve writes no product, even for its first two chunks.
    expect(count("SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems'")).toBe(0);
  });

  it("R10: a row withdrawn between re-read and batch aborts the approve", async () => {
    seedTwoPending();

    const wrapper = interposed(d1, () => {
      db.exec("UPDATE dc_systems SET status = 'withdrawn' WHERE id = 2");
    });

    await expect(review(wrapper, "approve")).resolves.toEqual({ kind: "stale" });
    expect(
      rows("SELECT id, status FROM dc_systems ORDER BY id"),
    ).toEqual([
      { id: 1, status: "pending_review" },
      { id: 2, status: "withdrawn" },
    ]);
    // EBATT-717 reviewer M1: the stale approve writes no product.
    expect(count("SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems'")).toBe(0);
  });

  it("R11: deleting every row of the third check chunk still aborts (A1 outer clause)", async () => {
    seedManyPending(120);

    const wrapper = interposed(d1, () => {
      db.exec("DELETE FROM dc_systems WHERE id BETWEEN 99 AND 120");
    });

    await expect(review(wrapper, "approve")).resolves.toEqual({ kind: "stale" });
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'published'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'pending_review'")).toBe(98);
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE id BETWEEN 1 AND 98")).toBe(98);
    // EBATT-717 reviewer M1: the stale approve writes no product for the surviving rows.
    expect(count("SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems'")).toBe(0);
  });
});

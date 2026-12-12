/**
 * Real-SQLite tests for the publisher D1 read/write (EBATT-671 Sprint 3,
 * amendment A6, plan S1–S10): the A1 guards, the superseded_by subselect and
 * its FK, and the unique (publisher_org_id, system_code, version) index only
 * show their real behaviour in a real engine. The adapter is BOTH transactional
 * (BEGIN/COMMIT/ROLLBACK, like the 0090 migration test) and change-reporting
 * (per-statement meta.changes, like the invitation-accept test) — neither
 * existing adapter has both.
 *
 * Proves: first publication, write/diff round-trip agreement, pending rewrite,
 * versioning + supersede, withdrawal, guard atomicity for a member, a suspended
 * C1 grant and a suspended org, state-guard atomicity, the unique index,
 * cross-org isolation, and a 500-row batch. Does NOT prove D1's own
 * rollback-on-constraint (Sprint 5's probe) or the production batch cap.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { ratingBasisAlters } from "../../../__tests__/products/sqlite-harness";
import { diffPublisherRows } from "../publisher-diff";
import {
  applyPublisherDiff,
  loadPublisherState,
  type PublisherActor,
  type PublisherApplyOutcome,
  type PublisherApplyResult,
} from "../publisher-queries";
import { parsePublisherDcSystemRow, type PublisherDcSystemRow } from "../publisher-rows";

type Row = Record<string, unknown>;

const KERERU = "org_kereru";
const SECOND = "org_second";
const EBATT = "org_ebatt";
const ADMIN: PublisherActor = { orgId: KERERU, userId: "u-admin" };
const MEMBER: PublisherActor = { orgId: KERERU, userId: "u-member" };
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

const BASE_ROW = {
  system_code: "RA-A",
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

function setup(): void {
  db.exec(usersDdl);
  db.exec(organisationsDdl);
  db.exec(membershipsDdl);
  db.exec(capabilityGrantsDdl);
  db.exec(manufacturersDdl);
  for (const alter of manufacturersAlters) db.exec(alter);
  db.exec(read("0063_dc-systems-catalog.sql"));
  db.exec(read("0090_dc-systems-publisher-owned.sql"));
  // EBATT-725: the publisher INSERT names 0105's three basis columns. This suite deliberately does
  // not apply 0092, so only the ALTERs are taken from the rating-basis migration.
  for (const alter of ratingBasisAlters()) db.exec(alter);
  // EBATT-717: the registry statements are appended to every apply batch, and this adapter
  // compiles SQL eagerly, so the products tables must exist before the first write.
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

/** One 21-column published row inserted directly (fixtures, custodian/other-org rows). */
function insertDirectRow(opts: {
  id: number;
  publisherOrg: string;
  systemCode: string | null;
  status?: string;
  version?: number;
  publishedAt?: string | null;
}): void {
  const status = opts.status ?? "published";
  const version = opts.version ?? 1;
  const publishedAt = opts.publishedAt === undefined ? "datetime('now')" : opts.publishedAt === null ? "NULL" : lit(opts.publishedAt);
  db.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
      publisher_org_id, system_code, version, status, published_at)
    VALUES (${opts.id}, 48, 100, 200, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3, 32,
      'Kereru Power', 'New Zealand', '1.342051, 103.942513', 1000, 'AUD', '${VINTAGE}',
      ${lit(opts.publisherOrg)}, ${opts.systemCode === null ? "NULL" : lit(opts.systemCode)},
      ${version}, ${lit(status)}, ${publishedAt});
  `);
}

const applied = (outcome: PublisherApplyOutcome): PublisherApplyResult => {
  expect(outcome.kind).toBe("applied");
  if (outcome.kind !== "applied") throw new Error(`not applied: ${JSON.stringify(outcome)}`);
  return outcome.result;
};

async function apply(
  incoming: readonly PublisherDcSystemRow[],
  options: { actor?: PublisherActor; publish?: boolean; scope?: "range" | "rows"; vintage?: string } = {},
): Promise<PublisherApplyOutcome> {
  const vintage = options.vintage ?? VINTAGE;
  const state = await loadPublisherState(d1, KERERU);
  const diff = diffPublisherRows(incoming, state, { scope: options.scope ?? "range", dataVintage: vintage });
  return applyPublisherDiff(d1, options.actor ?? ADMIN, diff, { dataVintage: vintage, publish: options.publish ?? false });
}

const THREE = (): PublisherDcSystemRow[] => [
  parsedRow({ system_code: "RA-A", market_countries: "NZ;AU" }),
  parsedRow({ system_code: "RA-B", battery_capacity_amp_hours: 200 }),
  parsedRow({ system_code: "RA-C", charger_amps: 125 }),
];

const snapshot = (): Row[] =>
  rows("SELECT id, publisher_org_id, system_code, version, status, published_at FROM dc_systems ORDER BY id");

function publishKereruRows(): void {
  db.exec(
    `UPDATE dc_systems SET status = 'published', published_at = datetime('now') ` +
      `WHERE publisher_org_id = '${KERERU}' AND system_code IS NOT NULL`,
  );
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  setup();
  d1 = adapter(db);
});

afterEach(() => {
  db.close();
});

describe("applyPublisherDiff on real SQLite (A6, S1–S10)", () => {
  it("S1: first publication writes three pending rows with every derived column", async () => {
    const result = applied(await apply(THREE()));
    expect(result).toMatchObject({ inserted: 3, rewritten: 0, superseded: 0, withdrawn: 0, writtenStatus: "pending_review", complete: true });
    const stored = rows(
      "SELECT system_code, publisher_org_id, status, version, published_at, review_status, data_vintage, " +
        "price_minor, market_countries, manufacturer_id FROM dc_systems WHERE publisher_org_id = 'org_kereru' ORDER BY system_code",
    );
    const manufacturer = Number(rows("SELECT id FROM manufacturers WHERE name = 'Kereru Power'")[0]?.id);
    expect(stored).toHaveLength(3);
    for (const row of stored) {
      expect(row).toMatchObject({
        publisher_org_id: KERERU,
        status: "pending_review",
        version: 1,
        published_at: null,
        review_status: "unreviewed",
        data_vintage: VINTAGE,
        price_minor: 100_000,
        manufacturer_id: manufacturer,
      });
    }
    expect(stored.find((row) => row.system_code === "RA-A")?.market_countries).toBe('["AU","NZ"]');
    expect(stored.find((row) => row.system_code === "RA-B")?.market_countries).toBeNull();

    // EBATT-717: the pending rows' products exist and are org_private owned by the publisher.
    const products = rows("SELECT model_number, visibility, owner_org_id FROM products WHERE spec_table = 'dc_systems' ORDER BY model_number");
    expect(products).toHaveLength(3);
    expect(products.map((row) => row.model_number)).toEqual(["RA-A", "RA-B", "RA-C"]);
    for (const product of products) {
      expect(product).toMatchObject({ visibility: "org_private", owner_org_id: KERERU });
    }
  });

  it("S2: the write and the diff's equality rule agree on a round trip", async () => {
    applied(await apply(THREE()));
    const state = await loadPublisherState(d1, KERERU);
    const diff = diffPublisherRows(THREE(), state, { scope: "range", dataVintage: VINTAGE });
    expect(diff.new).toHaveLength(0);
    expect(diff.changed).toHaveLength(0);
    expect(diff.withdrawn).toHaveLength(0);
    expect(diff.unchanged.sort()).toEqual(["RA-A", "RA-B", "RA-C"]);
  });

  it("S3: a changed pending row is rewritten in place at the same id and version", async () => {
    applied(await apply([parsedRow({ system_code: "RA-A" })]));
    const before = rows("SELECT id, version FROM dc_systems WHERE system_code = 'RA-A'")[0];
    const result = applied(await apply([parsedRow({ system_code: "RA-A", battery_capacity_amp_hours: 250 })], { scope: "rows" }));
    expect(result).toMatchObject({ inserted: 0, rewritten: 1, complete: true });
    expect(rows("SELECT id, version, battery_capacity_amp_hours, status FROM dc_systems WHERE system_code = 'RA-A'")).toEqual([
      { id: before.id, version: 1, battery_capacity_amp_hours: 250, status: "pending_review" },
    ]);
  });

  it("S4: a changed published row becomes v2 and supersedes v1 through the subselect and FK", async () => {
    applied(await apply(THREE()));
    publishKereruRows();
    const result = applied(
      await apply(
        [
          parsedRow({ system_code: "RA-A", battery_capacity_amp_hours: 250 }),
          parsedRow({ system_code: "RA-B" }),
          parsedRow({ system_code: "RA-C", charger_amps: 125 }),
        ],
        { publish: true },
      ),
    );
    expect(result).toMatchObject({ inserted: 1, superseded: 1, complete: true });
    const versions = rows("SELECT id, version, status, published_at, superseded_by FROM dc_systems WHERE system_code = 'RA-A' ORDER BY version");
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({ version: 1, status: "superseded" });
    expect(versions[1]).toMatchObject({ version: 2, status: "published", superseded_by: null });
    expect(versions[0].superseded_by).toBe(versions[1].id);
    expect(versions[1].published_at).not.toBeNull();
    const state = await loadPublisherState(d1, KERERU);
    expect(state.live.filter((row) => row.system_code === "RA-A")).toHaveLength(1);
    expect(state.maxVersionByCode.get("RA-A")).toBe(2);

    // EBATT-717: the superseded version's product turns org_private in the same batch.
    const products = rows(
      "SELECT model_number, visibility, owner_org_id FROM products WHERE spec_table = 'dc_systems' AND model_number = 'RA-A' ORDER BY spec_id",
    );
    expect(products).toHaveLength(2);
    expect(products[0]).toMatchObject({ visibility: "org_private", owner_org_id: KERERU });
    expect(products[1]).toMatchObject({ visibility: "public", owner_org_id: null });
  });

  it("S5: a range upload without a live code withdraws it but keeps the row", async () => {
    applied(await apply(THREE()));
    const result = applied(
      await apply([parsedRow({ system_code: "RA-A", market_countries: "NZ;AU" }), parsedRow({ system_code: "RA-B" })]),
    );
    expect(result).toMatchObject({ withdrawn: 1, complete: true });
    expect(rows("SELECT status FROM dc_systems WHERE system_code = 'RA-C'")).toEqual([{ status: "withdrawn" }]);
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE system_code = 'RA-C'")).toBe(1);
    expect(
      rows("SELECT visibility, owner_org_id FROM products WHERE spec_table = 'dc_systems' AND model_number = 'RA-C'"),
    ).toEqual([{ visibility: "org_private", owner_org_id: KERERU }]);
  });

  it("S6a: a member's guarded write is refused and the table is unchanged", async () => {
    applied(await apply([parsedRow({ system_code: "RA-A" })]));
    const before = snapshot();
    const outcome = await apply([parsedRow({ system_code: "RA-D" })], { actor: MEMBER });
    expect(outcome).toEqual({ kind: "forbidden" });
    expect(snapshot()).toEqual(before);
  });

  it("S6b: a suspended C1 grant refuses the write and nothing changes", async () => {
    applied(await apply([parsedRow({ system_code: "RA-A" })]));
    db.exec(`UPDATE capability_grants SET status = 'suspended' WHERE org_id = '${KERERU}' AND capability = 'C1'`);
    const before = snapshot();
    expect(await apply([parsedRow({ system_code: "RA-D" })])).toEqual({ kind: "forbidden" });
    expect(snapshot()).toEqual(before);
  });

  it("S6c: a suspended org refuses the write and nothing changes", async () => {
    applied(await apply([parsedRow({ system_code: "RA-A" })]));
    db.exec(`UPDATE organisations SET status = 'suspended' WHERE id = '${KERERU}'`);
    const before = snapshot();
    expect(await apply([parsedRow({ system_code: "RA-D" })])).toEqual({ kind: "forbidden" });
    expect(snapshot()).toEqual(before);
  });

  it("S7: a concurrently withdrawn row aborts the whole batch, so the new row is not inserted", async () => {
    applied(await apply([parsedRow({ system_code: "RA-A" }), parsedRow({ system_code: "RA-B" })]));
    publishKereruRows();
    const state = await loadPublisherState(d1, KERERU);
    const diff = diffPublisherRows(
      [
        parsedRow({ system_code: "RA-A" }),
        parsedRow({ system_code: "RA-B", battery_capacity_amp_hours: 250 }),
        parsedRow({ system_code: "RA-D" }),
      ],
      state,
      { scope: "range", dataVintage: VINTAGE },
    );
    db.exec(`UPDATE dc_systems SET status = 'withdrawn' WHERE system_code = 'RA-B'`);
    const outcome = await applyPublisherDiff(d1, ADMIN, diff, { dataVintage: VINTAGE, publish: true });
    expect(outcome).toEqual({ kind: "conflict", reason: "state" });
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE system_code = 'RA-D'")).toBe(0);
  });

  it("S8: a repeated new-row insert hits the unique index and rolls back", async () => {
    const row = parsedRow({ system_code: "RA-U" });
    const diff = { new: [{ systemCode: "RA-U", version: 1, row }], changed: [], unchanged: [], withdrawn: [] };
    applied(await applyPublisherDiff(d1, ADMIN, diff, { dataVintage: VINTAGE, publish: false }));
    const outcome = await applyPublisherDiff(d1, ADMIN, diff, { dataVintage: VINTAGE, publish: false });
    expect(outcome).toEqual({ kind: "conflict", reason: "unique" });
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE system_code = 'RA-U'")).toBe(1);
  });

  it("S9: a range upload touches only the acting org's rows", async () => {
    insertDirectRow({ id: 90_001, publisherOrg: SECOND, systemCode: "RA-1" });
    insertDirectRow({ id: 90_002, publisherOrg: EBATT, systemCode: null });
    applied(await apply([parsedRow({ system_code: "RA-A" }), parsedRow({ system_code: "RA-1" })]));
    const secondBefore = rows(`SELECT * FROM dc_systems WHERE publisher_org_id = '${SECOND}' ORDER BY id`);
    const custodianBefore = rows(`SELECT * FROM dc_systems WHERE publisher_org_id = '${EBATT}' ORDER BY id`);
    applied(await apply([parsedRow({ system_code: "RA-A" })]));
    expect(rows(`SELECT status FROM dc_systems WHERE publisher_org_id = '${KERERU}' AND system_code = 'RA-1'`)).toEqual([
      { status: "withdrawn" },
    ]);
    expect(rows(`SELECT * FROM dc_systems WHERE publisher_org_id = '${SECOND}' ORDER BY id`)).toEqual(secondBefore);
    expect(rows(`SELECT * FROM dc_systems WHERE publisher_org_id = '${EBATT}' ORDER BY id`)).toEqual(custodianBefore);
  });

  it("S10: a 500-row first publication succeeds in one batch", async () => {
    const incoming = Array.from({ length: 500 }, (_, i) => parsedRow({ system_code: `RA-S${i}` }));
    const result = applied(await apply(incoming));
    expect(result).toMatchObject({ inserted: 500, complete: true });
    expect(count("SELECT COUNT(*) AS n FROM dc_systems WHERE publisher_org_id = 'org_kereru'")).toBe(500);
  });
});

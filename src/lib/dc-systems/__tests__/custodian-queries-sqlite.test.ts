/**
 * EBATT-717 Sprint 3 (spec §5 cases 8–17 plus A5's two assertions): the guarded custodian applier on
 * real SQLite. Never a mock — the A1 guard's NULL-into-NOT-NULL abort, the 0092 row_version trigger,
 * the 0090 version unique index and 0103's product review guards only show their real behaviour in an
 * engine, and the shared harness's adapter rolls a failed batch back exactly like D1's transaction.
 *
 * Harness (plan S4): `createRegistryDb()` (users/organisations/manufacturers/registry tables, FK on)
 * + `applyDcSystemsSchema` (0063 + 0090 + 0092 + 0105's four rating-basis ALTERs). The memberships
 * table is not part of the harness, so the suite adds 0086's DDL; `users.role` defaults to 'user',
 * so the operator is seeded explicitly.
 * 0103's product guards are read by suffix (never by number) and installed on the harness schema.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { applyDcSystemsSchema, createRegistryDb } from "../../../__tests__/products/sqlite-harness";
import { dcSystemCsvRowObject } from "../csv-import";
import { diffCustodianRows, type CustodianDiff, type CustodianRow } from "../custodian-diff";
import { applyCustodianDiff } from "../custodian-queries";
import { loadCustodianState } from "../custodian-read";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const EBATT = "org_ebatt";
const KERERU = "org_kereru";
const OPERATOR = "u-op";
const PLAIN_USER = "u-user";
const ADMIN_NO_MEMBERSHIP = "u-admin";

/** One DDL block from a migration, found by marker (never by line number). */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((text) => source.indexOf(text, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

const reviewFiles = readdirSync(dir).filter((file) => file.endsWith("_battery-review-status.sql"));
if (reviewFiles.length !== 1) throw new Error(`expected one *_battery-review-status.sql migration, found ${reviewFiles.length}`);
const reviewSql = read(reviewFiles[0]);

/** 0103's product review guard, from its CREATE TRIGGER through the first END;. */
function productGuard(name: string): string {
  const start = reviewSql.indexOf(`CREATE TRIGGER ${name}`);
  if (start < 0) throw new Error(`CREATE TRIGGER ${name} not found in ${reviewFiles[0]}`);
  const end = reviewSql.indexOf("\nEND;", start);
  if (end < 0) throw new Error(`END; for ${name} not found`);
  return reviewSql.slice(start, end + "\nEND;".length);
}
const PRODUCT_GUARDS = [
  productGuard("products_review_status_insert_guard"),
  productGuard("products_review_status_update_guard"),
];

/** The 21 CSV columns, schema-valid; the fixtures insert exactly these values. */
const CSV_BASE: Omit<z.infer<typeof dcSystemCsvRowObject>, "system_code"> = {
  battery_voltage: 48,
  charger_amps: 100,
  battery_capacity_amp_hours: 200,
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
};

/** One parsed custodian file row (plan S5's shape). */
function fileRow(overrides: Partial<z.infer<typeof dcSystemCsvRowObject>> & { system_code: string }): CustodianRow {
  const { system_code, ...rest } = overrides;
  return { ...dcSystemCsvRowObject.parse({ ...CSV_BASE, ...rest }), system_code };
}

interface RowOptions {
  id?: number;
  code: string | null;
  org?: string;
  status?: string;
  version?: number;
  totalPrice?: number;
  vendor?: string;
  reviewStatus?: string;
  dataVintage?: string;
}

/** A dc_systems fixture row written with db.exec, so it never pollutes `issued`. */
function insertRow(options: RowOptions): void {
  const columns = options.id === undefined ? "" : "id, ";
  const values = options.id === undefined ? "" : `${options.id}, `;
  db.exec(`INSERT INTO dc_systems (${columns}battery_voltage, charger_amps, battery_capacity_amp_hours,
    charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
    charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
    battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
    charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
    country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage,
    publisher_org_id, manufacturer_id, system_code, version, status, published_at)
  VALUES (${values}${CSV_BASE.battery_voltage}, ${CSV_BASE.charger_amps}, ${CSV_BASE.battery_capacity_amp_hours},
    ${CSV_BASE.charger_enclosure_height_mm}, ${CSV_BASE.charger_enclosure_width_mm}, ${CSV_BASE.charger_enclosure_depth_mm},
    ${lit(CSV_BASE.charger_enclosure_description)}, ${CSV_BASE.battery_enclosure_height_mm}, ${CSV_BASE.battery_enclosure_width_mm},
    ${CSV_BASE.battery_enclosure_depth_mm}, ${lit(CSV_BASE.battery_enclosure_description)}, ${CSV_BASE.charger_input_supply},
    ${CSV_BASE.charger_input_mcb_poles_count}, ${CSV_BASE.charger_input_mcb_poles_rating},
    ${lit(options.vendor ?? CSV_BASE.vendor_description)}, ${lit(CSV_BASE.country_of_origin)},
    ${lit(CSV_BASE.origin_lat_lng)}, ${options.totalPrice ?? CSV_BASE.total_price}, ${lit(CSV_BASE.currency_type)},
    ${lit(options.reviewStatus ?? CSV_BASE.review_status)}, ${lit(options.dataVintage ?? CSV_BASE.data_vintage)},
    ${lit(options.org ?? EBATT)}, (SELECT m.id FROM manufacturers m WHERE m.name = ${lit(options.vendor ?? CSV_BASE.vendor_description)}),
    ${options.code === null ? "NULL" : lit(options.code)}, ${options.version ?? 1},
    ${lit(options.status ?? "published")}, datetime('now'))`);
}

/** 2,183 unchanged live rows in chunked multi-row INSERTs (case 16). */
function insertBulkRows(count: number): string[] {
  const codes: string[] = [];
  const CHUNK = 100;
  for (let start = 0; start < count; start += CHUNK) {
    const tuples: string[] = [];
    for (let i = start; i < Math.min(start + CHUNK, count); i++) {
      const code = `BULK-${String(i + 1).padStart(4, "0")}`;
      codes.push(code);
      tuples.push(`(${i + 1}, ${CSV_BASE.battery_voltage}, ${CSV_BASE.charger_amps}, ${CSV_BASE.battery_capacity_amp_hours},
        ${CSV_BASE.charger_enclosure_height_mm}, ${CSV_BASE.charger_enclosure_width_mm}, ${CSV_BASE.charger_enclosure_depth_mm},
        ${lit(CSV_BASE.charger_enclosure_description)}, ${CSV_BASE.battery_enclosure_height_mm}, ${CSV_BASE.battery_enclosure_width_mm},
        ${CSV_BASE.battery_enclosure_depth_mm}, ${lit(CSV_BASE.battery_enclosure_description)}, ${CSV_BASE.charger_input_supply},
        ${CSV_BASE.charger_input_mcb_poles_count}, ${CSV_BASE.charger_input_mcb_poles_rating},
        ${lit(CSV_BASE.vendor_description)}, ${lit(CSV_BASE.country_of_origin)}, ${lit(CSV_BASE.origin_lat_lng)},
        ${CSV_BASE.total_price}, ${lit(CSV_BASE.currency_type)}, ${lit(CSV_BASE.review_status)},
        ${lit(CSV_BASE.data_vintage)}, ${lit(EBATT)}, ${lit(code)}, 1, 'published', datetime('now'))`);
    }
    db.exec(`INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage,
      publisher_org_id, system_code, version, status, published_at) VALUES ${tuples.join(", ")}`);
  }
  return codes;
}

let db: SqliteDb;
let d1: D1Database;
let issued: string[];

const rows = (query: string): Row[] => db.prepare(query).all().map((row) => ({ ...row }));
const rowById = (id: number): Row | undefined => rows(`SELECT * FROM dc_systems WHERE id = ${id}`)[0];
const productsOf = (id: number): Row[] =>
  rows(`SELECT * FROM products WHERE spec_table = 'dc_systems' AND spec_id = ${lit(String(id))} ORDER BY id`);
const maxId = (): number => Number(rows("SELECT MAX(id) AS n FROM dc_systems")[0]?.n ?? 0);

function setupSchema(): void {
  ({ db, d1, issued } = createRegistryDb());
  applyDcSystemsSchema(db);
  db.exec(extractDdl("0086_organisations-memberships.sql", "CREATE TABLE memberships ("));
  for (const guard of PRODUCT_GUARDS) db.exec(guard);
}

function seedIdentity(): void {
  db.exec(`
    INSERT INTO users (id, email, email_domain, domain_type, role) VALUES
      ('${OPERATOR}', 'op@example.test', 'example.test', 'business', 'admin'),
      ('${ADMIN_NO_MEMBERSHIP}', 'admin@example.test', 'example.test', 'business', 'admin'),
      ('${PLAIN_USER}', 'user@example.test', 'example.test', 'business', 'user');
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      ('${OPERATOR}', '${EBATT}', 'owner', 'all', 1, 'backfill');
  `);
}

async function buildDiff(incoming: CustodianRow[]): Promise<CustodianDiff> {
  return diffCustodianRows(incoming, await loadCustodianState(d1));
}

function snapshot(): { dcSystems: Row[]; products: Row[] } {
  return {
    dcSystems: rows("SELECT * FROM dc_systems ORDER BY id"),
    products: rows("SELECT * FROM products ORDER BY id"),
  };
}

beforeEach(() => {
  setupSchema();
  seedIdentity();
});

afterEach(() => {
  db.close();
});

describe("applyCustodianDiff on real SQLite (cases 8–17, A5)", () => {
  it("case 8: an empty diff issues no batch and returns zeros with complete: true", async () => {
    const outcome = await applyCustodianDiff(d1, OPERATOR, {
      new: [], changed: [], unchanged: [], withdrawn: [], vintageByCode: new Map(),
    });

    expect(outcome).toEqual({ kind: "applied", result: { inserted: 0, superseded: 0, withdrawn: 0, complete: true } });
    expect(issued).toEqual([]);
  });

  it("case 9 + A5(b): three new rows are published unreviewed v1 with brands from vendor_description", async () => {
    insertRow({ id: 500, code: "PB-SEED", org: KERERU });
    const before = maxId();
    const eatonId = Number(rows("SELECT id FROM manufacturers WHERE name = 'Eaton'")[0].id);

    const incoming = [
      fileRow({ system_code: "NEW-A1", vendor_description: "Eaton", total_price: 1000 }),
      fileRow({ system_code: "NEW-A2", vendor_description: "No Such Vendor", total_price: 42.5 }),
      fileRow({ system_code: "NEW-A3", vendor_description: "Eaton", total_price: 7 }),
    ];
    const outcome = await applyCustodianDiff(d1, OPERATOR, await buildDiff(incoming));

    expect(outcome.kind).toBe("applied");
    if (outcome.kind !== "applied") return;
    expect(outcome.result).toEqual({ inserted: 3, superseded: 0, withdrawn: 0, complete: true });

    const inserted = rows(`SELECT * FROM dc_systems WHERE publisher_org_id = '${EBATT}' ORDER BY id`);
    expect(inserted).toHaveLength(3);
    for (const row of inserted) {
      expect(row.status).toBe("published");
      expect(row.review_status).toBe("unreviewed");
      expect(row.version).toBe(1);
      expect(Number(row.id)).toBeGreaterThan(before);
      expect(row.published_at).not.toBeNull();
    }
    const byCode = new Map(inserted.map((row) => [row.system_code, row]));
    expect(byCode.get("NEW-A1")?.manufacturer_id).toBe(eatonId);
    expect(byCode.get("NEW-A2")?.manufacturer_id).toBeNull();
    expect(byCode.get("NEW-A1")?.price_minor).toBe(100_000);
    expect(byCode.get("NEW-A2")?.price_minor).toBe(4250);

    // A5(b): the product's brand is the manufacturer named by vendor_description; unknown → NULL.
    const a1Products = productsOf(Number(byCode.get("NEW-A1")?.id));
    expect(a1Products).toHaveLength(1);
    expect(a1Products[0].visibility).toBe("public");
    expect(a1Products[0].owner_org_id).toBeNull();
    expect(a1Products[0].model_number).toBe("NEW-A1");
    expect(a1Products[0].brand_id).toBe(`brd_${eatonId}`);
    const a2Products = productsOf(Number(byCode.get("NEW-A2")?.id));
    expect(a2Products[0].brand_id).toBeNull();
    expect(a2Products[0].visibility).toBe("public");
    expect(byCode.get("NEW-A3")?.manufacturer_id).toBe(eatonId);
  });

  it("case 10: a changed row is a new version and its old version is superseded, products in step", async () => {
    insertRow({ id: 10, code: "C-10", totalPrice: 1000 });
    const outgoing = rowById(10) as Row;
    const diff = await buildDiff([fileRow({ system_code: "C-10", total_price: 2000 })]);
    expect(diff.changed).toHaveLength(1);

    const outcome = await applyCustodianDiff(d1, OPERATOR, diff);

    expect(outcome).toEqual({ kind: "applied", result: { inserted: 1, superseded: 1, withdrawn: 0, complete: true } });
    const oldRow = rowById(10) as Row;
    const newRow = rows(`SELECT * FROM dc_systems WHERE publisher_org_id = '${EBATT}' AND system_code = 'C-10' AND version = 2`)[0];
    expect(newRow).toBeDefined();
    expect(Number(newRow.id)).toBeGreaterThan(10);
    expect(oldRow.status).toBe("superseded");
    expect(oldRow.superseded_by).toBe(Number(newRow.id));
    expect(oldRow.total_price).toBe(outgoing.total_price);
    expect(oldRow.data_vintage).toBe(outgoing.data_vintage);
    expect(Number(oldRow.row_version)).toBe(Number(outgoing.row_version) + 1);
    expect(newRow.status).toBe("published");
    expect(newRow.total_price).toBe(2000);
    expect(newRow.review_status).toBe("unreviewed");

    const oldProducts = productsOf(10);
    const newProducts = productsOf(Number(newRow.id));
    expect(oldProducts).toHaveLength(1);
    expect(oldProducts[0].visibility).toBe("org_private");
    expect(oldProducts[0].owner_org_id).toBe(EBATT);
    expect(newProducts).toHaveLength(1);
    expect(newProducts[0].visibility).toBe("public");
    expect(newProducts[0].owner_org_id).toBeNull();
    expect(newProducts[0].brand_id).toBe(oldProducts[0].brand_id);
  });

  it("case 11: an absent live row is withdrawn and a later id-less insert still gets a higher id", async () => {
    insertRow({ code: "C-11" });
    const withdrawnId = Number(rows("SELECT id FROM dc_systems WHERE system_code = 'C-11'")[0].id);
    const before = rowById(withdrawnId) as Row;

    const outcome = await applyCustodianDiff(d1, OPERATOR, await buildDiff([]));

    expect(outcome).toEqual({ kind: "applied", result: { inserted: 0, superseded: 0, withdrawn: 1, complete: true } });
    const after = rowById(withdrawnId) as Row;
    expect(after.status).toBe("withdrawn");
    expect(after.total_price).toBe(before.total_price);
    expect(after.battery_voltage).toBe(before.battery_voltage);
    expect(Number(after.row_version)).toBe(Number(before.row_version) + 1);
    expect(productsOf(withdrawnId)[0].visibility).toBe("org_private");

    insertRow({ code: "C-11-LATER" });
    const laterId = Number(rows("SELECT id FROM dc_systems WHERE system_code = 'C-11-LATER'")[0].id);
    expect(laterId).toBeGreaterThan(withdrawnId);
  });

  it("case 12: no statement in the batch is a DELETE, while inserts and supersede UPDATEs are issued", async () => {
    insertRow({ id: 20, code: "C-20", totalPrice: 1000 });
    insertRow({ id: 21, code: "C-GONE" });
    const diff = await buildDiff([
      fileRow({ system_code: "C-20", total_price: 5000 }),
      fileRow({ system_code: "C-NEW" }),
    ]);

    const outcome = await applyCustodianDiff(d1, OPERATOR, diff);

    expect(outcome).toEqual({ kind: "applied", result: { inserted: 2, superseded: 1, withdrawn: 1, complete: true } });
    expect(issued.some((sql) => /\bDELETE\b/i.test(sql))).toBe(false);
    expect(issued.filter((sql) => sql.includes("INSERT INTO dc_systems ("))).toHaveLength(1);
    expect(issued.some((sql) => sql.includes("UPDATE dc_systems SET"))).toBe(true);
  });

  it("case 13: a non-operator is forbidden and nothing is written; role alone is not operator staff", async () => {
    const incoming = [fileRow({ system_code: "C-13" })];
    const diff = await buildDiff(incoming);
    const before = snapshot();

    const plain = await applyCustodianDiff(d1, PLAIN_USER, diff);
    expect(plain).toEqual({ kind: "forbidden" });
    expect(snapshot()).toEqual(before);

    const roleOnly = await applyCustodianDiff(d1, ADMIN_NO_MEMBERSHIP, diff);
    expect(roleOnly).toEqual({ kind: "forbidden" });
    expect(snapshot()).toEqual(before);
  });

  it("case 14: a row superseded between load and apply is a conflict and the whole batch rolls back", async () => {
    insertRow({ id: 30, code: "C-30", totalPrice: 1000 });
    const diff = await buildDiff([fileRow({ system_code: "C-30", total_price: 2000 })]);
    db.exec("UPDATE dc_systems SET status = 'superseded' WHERE id = 30");

    const outcome = await applyCustodianDiff(d1, OPERATOR, diff);

    expect(outcome).toEqual({ kind: "conflict" });
    expect(rows("SELECT * FROM dc_systems WHERE system_code = 'C-30' AND version = 2")).toEqual([]);
    expect(rowById(30)?.status).toBe("superseded");
    expect(productsOf(30)).toEqual([]);
  });

  it("case 15: a duplicate (org, code, version) is a conflict and nothing is written", async () => {
    insertRow({ id: 40, code: "C-40", totalPrice: 1000 });
    const diff = await buildDiff([fileRow({ system_code: "C-40", total_price: 2000 })]);
    insertRow({ id: 41, code: "C-40", version: 2 });

    const outcome = await applyCustodianDiff(d1, OPERATOR, diff);

    expect(outcome).toEqual({ kind: "conflict" });
    expect(rowById(40)?.status).toBe("published");
    expect(rows("SELECT * FROM dc_systems WHERE system_code = 'C-40' AND version = 2")).toHaveLength(1);
    expect(productsOf(40)).toEqual([]);
  });

  it("case 16: 2,186 incoming rows with 3 new prepare one INSERT and two registry statements", async () => {
    const codes = insertBulkRows(2183);
    const incoming = [
      ...codes.map((code) => fileRow({ system_code: code })),
      fileRow({ system_code: "NEW-16-A", vendor_description: "Eaton" }),
      fileRow({ system_code: "NEW-16-B", vendor_description: "Eaton" }),
      fileRow({ system_code: "NEW-16-C", vendor_description: "Eaton" }),
    ];
    const diff = await buildDiff(incoming);
    expect(diff.unchanged).toHaveLength(2183);
    expect(diff.new).toHaveLength(3);

    issued.length = 0; // ignore the two load statements; count only what the applier prepares
    const outcome = await applyCustodianDiff(d1, OPERATOR, diff);

    expect(outcome).toEqual({ kind: "applied", result: { inserted: 3, superseded: 0, withdrawn: 0, complete: true } });
    expect(issued.filter((sql) => sql.includes("INSERT INTO dc_systems ("))).toHaveLength(1);
    expect(issued.filter((sql) => sql.includes("INSERT INTO brands"))).toHaveLength(1);
    expect(issued.filter((sql) => sql.includes("INSERT INTO products"))).toHaveLength(1);
    expect(issued.some((sql) => sql.includes("UPDATE dc_systems SET"))).toBe(false);
  });

  it("case 17: 0103's product guards are installed and reject a mismatched product review_status", () => {
    const triggers = rows("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").map((row) => row.name);
    expect(triggers).toContain("products_review_status_insert_guard");
    expect(triggers).toContain("products_review_status_update_guard");

    insertRow({ id: 50, code: "C-50", reviewStatus: "unreviewed" });
    expect(() =>
      db.exec(`INSERT INTO products (id, model_number, category, name, spec_table, spec_id, visibility, trust_tier, review_status)
        VALUES ('prd_bad', 'C-50', 'standard_system', 'bad', 'dc_systems', '50', 'public', 'T1', 'verified')`),
    ).toThrow(/a product review_status must equal its source row/);
  });

  it("case 19 (EBATT-725): seven new rows insert in three statements, each within the 100-bind cap, basis NULL", async () => {
    const incoming = Array.from({ length: 7 }, (_, i) => fileRow({ system_code: `NEW-B${i + 1}` }));
    issued.length = 0; // ignore the two load statements; count only what the applier prepares

    const outcome = await applyCustodianDiff(d1, OPERATOR, await buildDiff(incoming));

    expect(outcome).toEqual({ kind: "applied", result: { inserted: 7, superseded: 0, withdrawn: 0, complete: true } });
    const inserts = issued.filter((sql) => sql.includes("INSERT INTO dc_systems ("));
    expect(inserts).toHaveLength(3);
    // ROWS_PER_INSERT is 3, so the seven rows are chunked 3 + 3 + 1: 3 + 3 × 26 = 81 binds at most.
    const highest = inserts.map((sql) => Math.max(...[...sql.matchAll(/\?(\d+)/g)].map((match) => Number(match[1]))));
    expect(highest).toEqual([81, 81, 29]);
    for (const max of highest) expect(max).toBeLessThanOrEqual(100);

    const stored = rows(`SELECT * FROM dc_systems WHERE publisher_org_id = '${EBATT}' AND system_code LIKE 'NEW-B%' ORDER BY system_code`);
    expect(stored).toHaveLength(7);
    for (const row of stored) {
      expect(row.capacity_rate_hours).toBeNull();
      expect(row.end_cell_voltage).toBeNull();
      expect(row.capacity_ref_temp_c).toBeNull();
      expect(row.review_status).toBe("unreviewed");
      expect(row.status).toBe("published");
    }
  });

  it("case 18 + A5(a): kereru rows are untouched by an apply and gain no product", async () => {
    insertRow({ id: 60, code: "PB-3", org: KERERU, status: "published", version: 1 });
    const before = rowById(60) as Row;

    const outcome = await applyCustodianDiff(d1, OPERATOR, await buildDiff([fileRow({ system_code: "C-18" })]));

    expect(outcome.kind).toBe("applied");
    expect(rowById(60)).toEqual(before);
    expect(productsOf(60)).toEqual([]);
    const ebattProducts = rows(`SELECT * FROM products WHERE spec_table = 'dc_systems'`);
    expect(ebattProducts).toHaveLength(1);
  });
});

/**
 * EBATT-687 Sprint 2 (spec §4.2/§4.3, plan §12.4, §12.6, §12.7): the product registry read module.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock, and the
 * parents come from their own migrations: the registry DDL is the slice of migration 0097 before
 * its backfill marker, and `organisations`, `manufacturers` and `batteries` are built from 0086,
 * 0003 alias 0069 and 0003 alias 0043/0066. An adapter exposes the three D1 methods the read
 * module calls (`first`, `all`, `bind`) so the real SQL — including the A2 correlated
 * `deactivated_at` subquery — is what the tests execute.
 *
 * Proves: anon, org-scoped and org-less visibility; A2 (a deactivated battery's product is hidden);
 * category filter and paging; detail lookups; `toProductView` vocabulary narrowing; `productViewer`;
 * `getProductIdForSpec`; and that `listProducts.total` is the SQL count while unmappable rows are
 * dropped with `product_unmappable`. Since EBATT-717 a `dc_systems` product follows the one
 * visibility rule — public only while its row is `published`, `org_private` owned by the publisher
 * otherwise — while anonymous reads stay limited to `ANON_READABLE_SPEC_TABLES`.
 *
 * Does NOT prove: production row counts or runtime behaviour — the §8.A probe proves the route path
 * (EBATT-717 Sprint 6, plan §6.8).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { AuthContext } from "@/lib/api/auth-middleware";
import type { TenantConfig } from "@/lib/api/tenant";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { toProductView, type ProductRow, type ProductViewer } from "@/lib/products/types";
import {
  findMatchingProduct, getProductById, getProductIdForSpec, listProducts, productViewer, visibleProductClause,
} from "@/lib/products/queries";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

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

function firstMatch(file: string, pattern: RegExp): string {
  const match = read(file).match(pattern);
  if (!match?.[0]) throw new Error(`${pattern} not found in ${file}`);
  return match[0];
}

/** 0038a's real `users` table: `organisations.personal_user_id` references it. */
const USERS_DDL = extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
  "users_new",
  "users",
);
/** 0086's real `organisations` table and the operator and customer seed rows. */
const ORGANISATIONS_DDL = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE organisations (");
const ORGANISATIONS_SEED = firstMatch(
  "0086_organisations-memberships.sql",
  /INSERT INTO organisations \(id, slug, kind, name\) VALUES[\s\S]*?;/,
);
/** 0003's real `manufacturers` (STRICT) + 0069 vendor_type + 0086 org_id. */
const MANUFACTURERS_DDL = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const MANUFACTURERS_ALTERS = [
  firstMatch("0069_manufacturer-vendor-type.sql", /ALTER TABLE manufacturers[\s\S]+?;/),
  ...(read("0086_organisations-memberships.sql").match(/ALTER TABLE manufacturers[^;]+;/g) ?? []),
];
/** 0003's real `batteries` (STRICT) + 0043 tenant_id + 0066 atlas/deactivated columns. */
const BATTERIES_DDL = extractDdl("0003_battery-tables.sql", "CREATE TABLE batteries (");
const BATTERIES_ALTERS = [
  ...(read("0043_battery-tenant-scoping.sql").match(/ALTER TABLE batteries[^;]+;/g) ?? []),
  ...(read("0066_atlas-promotion-foundation.sql").match(/ALTER TABLE batteries[^;]+;/g) ?? []),
];

/** Migration 0097's DDL slice: the three tables and four indexes, no backfill (plan §12.6 step 4). */
const registryFiles = readdirSync(dir).filter((f) => /^\d{4}_product-registry\.sql$/.test(f));
if (registryFiles.length !== 1) {
  throw new Error(`expected one product-registry migration, found ${registryFiles.length}`);
}
const registrySql = read(registryFiles[0]);
const REGISTRY_DDL_START = registrySql.indexOf("CREATE TABLE brands (");
const REGISTRY_BACKFILL_START = registrySql.indexOf("-- BEGIN product-registry-backfill");
if (REGISTRY_DDL_START < 0 || REGISTRY_BACKFILL_START <= REGISTRY_DDL_START) {
  throw new Error("migration 0097 DDL slice markers not found");
}
const REGISTRY_DDL = registrySql.slice(REGISTRY_DDL_START, REGISTRY_BACKFILL_START);

/** Migration 0099's DDL slice (everything before its backfill): products.status, offers, two indexes. */
const offersFiles = readdirSync(dir).filter((f) => /^\d{4}_offers\.sql$/.test(f));
if (offersFiles.length !== 1) {
  throw new Error(`expected one offers migration, found ${offersFiles.length}`);
}
const offersSql = read(offersFiles[0]);
const OFFERS_BACKFILL_START = offersSql.indexOf("-- BEGIN offers-backfill");
if (OFFERS_BACKFILL_START < 0) throw new Error("migration 0099 backfill marker not found");
const OFFERS_DDL = offersSql.slice(0, OFFERS_BACKFILL_START);

const ANON: ProductViewer = { authenticated: false, orgId: null };
const PB: ProductViewer = { authenticated: true, orgId: "org_kereru" };
const NO_ORG: ProductViewer = { authenticated: true, orgId: null };
const EB: ProductViewer = { authenticated: true, orgId: "org_ebatt" };

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (value === undefined ? null : value));

/** Minimal D1 adapter: `.prepare().bind().first()` and `.all()`, served by node:sqlite. */
function sqliteAdapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      first: async <T,>() => (widened.all(...args)[0] ?? null) as T | null,
      all: async <T,>() => ({ results: widened.all(...args) as T, success: true, meta: {} }),
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

let db: SqliteDb;
let d1: D1Database;

/** Every fixture product; only the columns this sprint's reads use are named. */
const PRODUCT_FIXTURES: readonly (readonly [string, string | null, string, string, string | null, string | null, string, string | null, string])[] = [
  // id, brand_id, category, name, spec_table, spec_id, visibility, owner_org_id, trust_tier
  ["prd_pc_pub_a", "brd_6870000", "rectifier_module", "Alpha rect", "power_components", "pc-pub-a", "public", null, "T1"],
  ["prd_pc_pub_b", null, "rectifier_module", "Beta rect", "power_components", "pc-pub-b", "public", null, "T1"],
  ["prd_pc_org_pb", null, "rectifier_module", "Kereru Power rect", "power_components", "pc-org-pb", "org_private", "org_kereru", "T1"],
  ["prd_pc_org_x", null, "rectifier_module", "Other rect", "power_components", "pc-org-x", "org_private", "org_x", "T1"],
  ["prd_pc_null_owner", null, "rectifier_module", "Orphan rect", "power_components", "pc-null", "org_private", null, "T1"],
  ["prd_cab_pub", null, "cabinet", "Gamma cabinet", "cabinets", "cab-1", "public", null, "T1"],
  ["prd_bat_pub", null, "battery", "Delta battery", "batteries", "9001", "public", null, "T1"],
  ["prd_bat_dead", null, "battery", "Dead battery", "batteries", "9002", "public", null, "T1"],
  ["prd_dcs_pub", null, "standard_system", "Epsilon system", "dc_systems", "1", "public", null, "T1"],
  ["prd_pending", null, "controller", "Pending product", null, null, "public", null, "T2"],
  ["prd_bad_cat", null, "not_a_category", "Bad category", "mystery_table", null, "public", null, "T1"],
  ["prd_bad_tier", null, "lvd", "Bad tier", "mystery_table", null, "public", null, "T4"],
];

function fixtureSql(): string {
  const values = PRODUCT_FIXTURES.map(([id, brand, category, name, specTable, specId, visibility, owner, tier]) => {
    const q = (v: string | null): string => (v === null ? "NULL" : `'${v}'`);
    return `(${q(id)}, ${q(brand)}, ${q(category)}, ${q(name)}, ${q(specTable)}, ${q(specId)}, ${q(visibility)}, ${q(owner)}, ${q(tier)})`;
  });
  return (
    "INSERT INTO products (id, brand_id, category, name, spec_table, spec_id, visibility, owner_org_id, trust_tier) VALUES " +
    values.join(",\n")
  );
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(USERS_DDL);
  db.exec(ORGANISATIONS_DDL);
  db.exec(ORGANISATIONS_SEED);
  db.exec("INSERT INTO organisations (id, slug, kind, name) VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power');");
  db.exec("INSERT INTO organisations (id, slug, kind, name) VALUES ('org_x', 'org-x', 'business', 'Org X');");
  db.exec(MANUFACTURERS_DDL);
  for (const alter of MANUFACTURERS_ALTERS) db.exec(alter);
  db.exec("INSERT INTO manufacturers (id, name) VALUES (6870000, 'Fixture Manufacturer');");
  db.exec(BATTERIES_DDL);
  for (const alter of BATTERIES_ALTERS) db.exec(alter);
  db.exec(`INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage,
      cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id, deactivated_at) VALUES
    (9001, 6870000, 'Delta battery', 'VRLA', 12, 6, 100, 330, 171, 220, 'ebatt', NULL),
    (9002, 6870000, 'Dead battery', 'VRLA', 12, 6, 100, 330, 171, 220, 'ebatt', 1700000000);`);
  db.exec(REGISTRY_DDL);
  db.exec(OFFERS_DDL);
  db.exec(`INSERT INTO brands (id, name, manufacturer_id) VALUES
    ('brd_6870000', 'Fixture Manufacturer', 6870000),
    ('brd_fixture', 'Second Brand', NULL);`);
  db.exec(fixtureSql());
  db.exec(`INSERT INTO products (id, brand_id, category, name, spec_table, spec_id, visibility,
      owner_org_id, trust_tier, status) VALUES
    ('prd_pend_pb', NULL, 'inverter', 'Kereru Power pending', NULL, NULL, 'org_private', 'org_kereru', 'T0', 'pending'),
    ('prd_pend_public_forged', NULL, 'inverter', 'Forged pending', NULL, NULL, 'public', NULL, 'T0', 'pending');`);
  d1 = sqliteAdapter(db);
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

const ids = async (viewer: ProductViewer, filter: { category?: "rectifier_module"; limit: number; offset: number } = { limit: 100, offset: 0 }): Promise<string[]> =>
  (await listProducts(d1, viewer, filter)).products.map((product) => product.id);

describe("EBATT-687 product registry reads", () => {
  it("case 1: an anonymous caller sees only public power_components and cabinets", async () => {
    const { products, total } = await listProducts(d1, ANON, { limit: 100, offset: 0 });
    expect(products.map((p) => p.id)).toEqual(["prd_cab_pub", "prd_pc_pub_a", "prd_pc_pub_b"]);
    expect(total).toBe(3);
    const seen = JSON.stringify(products);
    for (const hidden of ["prd_bat_pub", "prd_dcs_pub", "prd_pending", "prd_pc_org_pb"]) {
      expect(seen).not.toContain(hidden);
    }
  });

  it("case 2: org_kereru sees public plus its own private products; two rows drop as unmappable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { products, total } = await listProducts(d1, PB, { limit: 100, offset: 0 });
    expect(total).toBe(10);
    expect(products).toHaveLength(8);
    expect(products.map((p) => p.id).sort()).toEqual([
      "prd_bat_pub", "prd_cab_pub", "prd_dcs_pub", "prd_pc_org_pb", "prd_pc_pub_a", "prd_pc_pub_b", "prd_pend_pb",
      "prd_pending",
    ]);
    expect(warn).toHaveBeenCalledTimes(2);
    const events = warn.mock.calls.map(([arg]) => JSON.parse(String(arg)).event);
    expect(events).toEqual(["product_unmappable", "product_unmappable"]);
    const seen = JSON.stringify(products);
    for (const hidden of ["prd_pc_org_x", "prd_pc_null_owner", "prd_bat_dead"]) {
      expect(seen).not.toContain(hidden);
    }
  });

  it("case 3: an authenticated caller without an org sees public only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { products, total } = await listProducts(d1, NO_ORG, { limit: 100, offset: 0 });
    expect(total).toBe(8);
    expect(products).toHaveLength(6);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(products.map((p) => p.id).sort()).toEqual([
      "prd_bat_pub", "prd_cab_pub", "prd_dcs_pub", "prd_pc_pub_a", "prd_pc_pub_b", "prd_pending",
    ]);
    expect(products.every((p) => p.visibility === "public")).toBe(true);
  });

  it("case 4 (EBATT-717): a dc_systems product follows the one visibility rule", async () => {
    expect(await ids(ANON)).not.toContain("prd_dcs_pub");
    expect(await getProductById(d1, ANON, "prd_dcs_pub")).toBeNull();
    for (const viewer of [PB, NO_ORG]) {
      expect(await ids(viewer)).toContain("prd_dcs_pub");
      expect((await getProductById(d1, viewer, "prd_dcs_pub"))?.id).toBe("prd_dcs_pub");
    }
    const pbClause = visibleProductClause(PB);
    const sqlRows = db
      .prepare(`SELECT spec_table FROM products p WHERE ${pbClause.where.replace(/\?/g, "'org_kereru'")}`)
      .all() as Row[];
    expect(sqlRows.some((row) => row.spec_table === "dc_systems")).toBe(true);
  });

  it("case 5 (A2): a deactivated battery's product is hidden from signed-in viewers", async () => {
    for (const viewer of [PB, NO_ORG]) {
      const listed = await ids(viewer);
      expect(listed).not.toContain("prd_bat_dead");
      expect(listed).toContain("prd_bat_pub");
      expect(await getProductById(d1, viewer, "prd_bat_dead")).toBeNull();
    }
  });

  it("case 6: category filter, paging and ordering", async () => {
    const firstPage = await listProducts(d1, PB, { category: "rectifier_module", limit: 100, offset: 0 });
    expect(firstPage.total).toBe(3);
    expect(firstPage.products.map((p) => p.id)).toEqual(["prd_pc_pub_a", "prd_pc_pub_b", "prd_pc_org_pb"]);

    const secondPage = await listProducts(d1, PB, { category: "rectifier_module", limit: 2, offset: 1 });
    expect(secondPage.total).toBe(3);
    expect(secondPage.products.map((p) => p.id)).toEqual(["prd_pc_pub_b", "prd_pc_org_pb"]);

    expect((await listProducts(d1, PB, { limit: 100, offset: 0 })).total).toBe(10);
  });

  it("case 7: detail lookups agree with the list rule", async () => {
    const publicComponent = await getProductById(d1, ANON, "prd_pc_pub_a");
    expect(publicComponent?.id).toBe("prd_pc_pub_a");
    expect(publicComponent?.brand_name).toBe("Fixture Manufacturer");
    expect(publicComponent?.category).toBe("rectifier_module");

    expect((await getProductById(d1, PB, "prd_pc_org_pb"))?.id).toBe("prd_pc_org_pb");
    expect(await getProductById(d1, PB, "prd_pc_org_x")).toBeNull();
    expect(await getProductById(d1, PB, "prd_nope")).toBeNull();
    expect(await getProductById(d1, ANON, "prd_bat_pub")).toBeNull();
    expect(await getProductById(d1, PB, "prd_bat_dead")).toBeNull();

    const pending = await getProductById(d1, PB, "prd_pending");
    expect(pending?.id).toBe("prd_pending");
    expect(pending?.spec_table).toBeNull();
    expect(pending?.spec_id).toBeNull();
  });

  it("P1: a pending product is visible to its owner and the operator only", async () => {
    const viewers: [string, ProductViewer][] = [["ANON", ANON], ["NO_ORG", NO_ORG], ["other org", { authenticated: true, orgId: "org_x" }]];
    for (const [label, viewer] of viewers) {
      expect(await ids(viewer), label).not.toContain("prd_pend_pb");
      expect(await getProductById(d1, viewer, "prd_pend_pb"), label).toBeNull();
    }
    expect(await ids(PB)).toContain("prd_pend_pb");
    expect(await ids(EB)).toContain("prd_pend_pb");
    expect((await getProductById(d1, PB, "prd_pend_pb"))?.status).toBe("pending");
    expect((await getProductById(d1, EB, "prd_pend_pb"))?.id).toBe("prd_pend_pb");
  });

  it("P2: the ACTIVE term alone hides a forged public pending row", async () => {
    for (const [label, viewer] of [["ANON", ANON], ["NO_ORG", NO_ORG], ["kereru", PB]] as [string, ProductViewer][]) {
      expect(await ids(viewer), label).not.toContain("prd_pend_public_forged");
      expect(await getProductById(d1, viewer, "prd_pend_public_forged"), label).toBeNull();
    }
    expect(await ids(EB)).toContain("prd_pend_public_forged");
    expect((await getProductById(d1, EB, "prd_pend_public_forged"))?.visibility).toBe("public");
  });

  it("case 8: the clause keeps its bind order and the battery exclusion (P3)", () => {
    expect(visibleProductClause(ANON)).toEqual({
      where: expect.stringContaining("p.spec_table IN (?, ?)"),
      binds: ["power_components", "cabinets"],
    });
    expect(visibleProductClause(NO_ORG).binds).toEqual([]);
    expect(visibleProductClause(PB).binds).toEqual(["org_kereru"]);

    for (const viewer of [ANON, NO_ORG, PB]) {
      const { where } = visibleProductClause(viewer);
      expect(where).not.toContain("p.spec_table IS NOT 'dc_systems'");
      expect(where).toContain("b.deactivated_at IS NOT NULL");
    }

    expect(visibleProductClause(ANON).where).toContain("p.status = 'active'");
    expect(visibleProductClause(NO_ORG).where).toContain("p.status = 'active'");
    expect(visibleProductClause(EB).where).toContain("OR p.status = 'pending'");
    expect(visibleProductClause(PB).where).not.toContain("OR p.status = 'pending'");
    expect(visibleProductClause(EB).binds).toEqual(["org_ebatt"]);
  });

  it("case 9: toProductView narrows the vocabularies and rejects unknown values (P4)", () => {
    const row: ProductRow = {
      id: "prd_row", brand_id: null, brand_name: null, model_number: null,
      category: "battery", name: "Row", spec_table: "batteries", spec_id: "1",
      visibility: "public", owner_org_id: null, trust_tier: "T1",
      review_status: null, data_vintage: null, source_citation: null, status: "active",
    };
    expect(toProductView(row)).toEqual(row);
    expect(toProductView(row)?.status).toBe("active");
    expect(toProductView({ ...row, category: "not_a_category" })).toBeNull();
    expect(toProductView({ ...row, visibility: "secret" })).toBeNull();
    expect(toProductView({ ...row, trust_tier: "T4" })).toBeNull();
    expect(toProductView({ ...row, status: "archived" })).toBeNull();
    expect(toProductView({ ...row, spec_table: "mystery_table" })).toBeNull();
    expect(toProductView({ ...row, spec_table: null })?.spec_table).toBeNull();
  });

  it("case 10: productViewer maps an allow-anon result to the acting org", () => {
    const tenant: TenantConfig = {
      id: "ebatt", name: "eBatt", domain: "ebatt.ai", displayName: "eBatt.ai",
      fromEmail: "no-reply@ebatt.ai", replyToEmail: "support@ebatt.ai",
      corsOrigin: "https://ebatt.ai", cookieDomain: ".ebatt.ai",
      stripeProductPrefix: "ebatt", sourceSite: "ebatt",
    };
    const base: AuthContext = {
      authMethod: "session", userId: "usr_1", email: "user@example.test", tenantId: "ebatt",
      role: "user", rateLimitTier: "free",
    };
    const actor: ActorContext = {
      org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
      membershipRole: "member", projectAccess: "own", canSeeCost: false, capabilities: [], isOperatorStaff: false,
    };
    const anon = {
      success: true as const,
      anon: true as const,
      context: { authMethod: "anon" as const, tenantId: "ebatt", anonId: "anon-1" },
      tenant,
    };
    expect(productViewer(anon)).toEqual({ authenticated: false, orgId: null });
    expect(productViewer({ success: true as const, anon: false as const, context: { ...base, actor }, tenant })).toEqual({
      authenticated: true, orgId: "org_kereru",
    });
    expect(productViewer({ success: true as const, anon: false as const, context: base, tenant })).toEqual({
      authenticated: true, orgId: null,
    });
  });

  it("case 11: getProductIdForSpec answers only for a registered spec row", async () => {
    expect(await getProductIdForSpec(d1, "batteries", "9001")).toBe("prd_bat_pub");
    expect(await getProductIdForSpec(d1, "batteries", "9999")).toBeNull();
  });
});

/**
 * EBATT-689 Sprint 3: search-before-create's read half (SPEC S-6, plan §4.3 M1–M4).
 * The fixtures live in this describe only — inserted in beforeEach, deleted in afterEach — so the
 * exact totals asserted by cases 2, 3 and 6 above do not move (plan §13.2 D-21). They set
 * `model_number_norm` explicitly because the query compares the stored column, and the pending and
 * battery rows carry a NULL spec pointer (S-1; 0097's UNIQUE(spec_table, spec_id)).
 */
describe("findMatchingProduct (Sprint 3, M1–M4)", () => {
  beforeEach(() => {
    db.exec("INSERT INTO brands (id, name, manufacturer_id) VALUES ('brd_eltek', 'Eltek', NULL);");
    db.exec(`INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name,
        spec_table, spec_id, visibility, owner_org_id, trust_tier, status) VALUES
      ('prd_match_public', 'brd_eltek', '241122.125', '241122125', 'rectifier_module', 'Eltek public',
        'power_components', 'pc-match-public', 'public', NULL, 'T1', 'active'),
      ('prd_aaa_pb_same', 'brd_eltek', '241122.125', '241122125', 'rectifier_module', 'PB same key',
        'power_components', 'pc-match-pb', 'org_private', 'org_kereru', 'T1', 'active'),
      ('prd_match_pb_priv', 'brd_eltek', 'PB-1', 'pb1', 'rectifier_module', 'PB private',
        'power_components', 'pc-pb-priv', 'org_private', 'org_kereru', 'T1', 'active'),
      ('prd_match_x_priv', 'brd_eltek', 'X-1', 'x1', 'rectifier_module', 'Org X private',
        'power_components', 'pc-x-priv', 'org_private', 'org_x', 'T1', 'active'),
      ('prd_match_pb_pend', 'brd_eltek', 'PEND-1', 'pend1', 'rectifier_module', 'PB pending',
        NULL, NULL, 'org_private', 'org_kereru', 'T0', 'pending'),
      ('prd_match_bat', 'brd_eltek', 'CAT-1', 'cat1', 'battery', 'Match battery',
        NULL, NULL, 'public', NULL, 'T1', 'active'),
      ('prd_match_nullbrand', NULL, 'NULLBRAND-1', 'nullbrand1', 'rectifier_module', 'No brand',
        'power_components', 'pc-nobrand', 'public', NULL, 'T1', 'active');`);
  });

  afterEach(() => {
    db.exec("DELETE FROM products WHERE id LIKE 'prd_match_%' OR id = 'prd_aaa_pb_same';");
    db.exec("DELETE FROM brands WHERE id = 'brd_eltek';");
  });

  it("M1: brand and model normalise on both sides of the comparison", async () => {
    const match = await findMatchingProduct(d1, PB, {
      brand: " eltek ", modelNumber: "241122 125", category: "rectifier_module",
    });
    expect(match?.id).toBe("prd_match_public");
    expect(match?.status).toBe("active");
  });

  it("M2: visibility decides the candidate set and a public row wins", async () => {
    expect((await findMatchingProduct(d1, PB, { brand: "Eltek", modelNumber: "X-1", category: "rectifier_module" }))).toBeNull();
    expect((await findMatchingProduct(d1, PB, { brand: "Eltek", modelNumber: "PB-1", category: "rectifier_module" }))?.id)
      .toBe("prd_match_pb_priv");
    const pending = await findMatchingProduct(d1, PB, { brand: "Eltek", modelNumber: "PEND-1", category: "rectifier_module" });
    expect(pending?.id).toBe("prd_match_pb_pend");
    expect(pending?.status).toBe("pending");
    expect((await findMatchingProduct(d1, PB, { brand: "Eltek", modelNumber: "241122.125", category: "rectifier_module" }))?.id)
      .toBe("prd_match_public");
  });

  it("M3: the category is part of the key", async () => {
    expect((await findMatchingProduct(d1, PB, { brand: "Eltek", modelNumber: "CAT-1", category: "rectifier_module" }))).toBeNull();
    expect((await findMatchingProduct(d1, PB, { brand: "Eltek", modelNumber: "CAT-1", category: "battery" }))?.id)
      .toBe("prd_match_bat");
  });

  it("M4: a product with no brand never matches", async () => {
    expect((await findMatchingProduct(d1, PB, { brand: "Eltek", modelNumber: "NULLBRAND-1", category: "rectifier_module" }))).toBeNull();
  });
});

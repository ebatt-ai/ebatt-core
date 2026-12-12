/**
 * EBATT-689 (MT-P2-S3) Sprint 1: migration 0099 adds `products.status`, creates `offers`, and
 * backfills one offer per non-deleted `vendor_listings` row onto a matched registry product or a
 * pending product (ADR-046 decisions 3 and 6; ADR-052 decision 1; SPEC §4.1 and §5 Sprint 1).
 *
 * Real SQLite (Node `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the two
 * foreign keys, the `ON CONFLICT DO NOTHING` replay, the `ROUND` money rule and the deterministic
 * pending ids only show their real behaviour in a real engine.
 *
 * The parent tables come from `createRegistryDb()` (0097's DDL). `createRegistryDb()` does not build
 * `dc_systems`, which 0097's backfill block reads, so this test applies the real 0063 DDL and all of
 * 0090 before replaying `REGISTRY_BLOCK` — the same precondition as `0098-org-overlays.test.ts`
 * (0090 seeds manufacturer Eaton with id 1, so the fixture manufacturers start at 6890001).
 * `vendor_listings` is created from 0040's own `CREATE TABLE` block.
 *
 * Proves: O1 additive only; O2 the status column and the 21 offered columns in §4.1 order with no
 * REAL; O3 parity; O4 the S-4 status mapping; O5 the A5 money rule; O6 a public match; O7 the
 * org-private candidate rule; O8 S-7 de-duplication; O9 the pending row shape; O10 an org-less
 * vendor; O11 the pending brand; O12 an idempotent replay; O13 normaliser text parity; O13b the two
 * MATCH copies are identical; O14 referential integrity.
 *
 * Does NOT prove: production state. The operator supplies the census counts (SPEC §9; operator
 * amendment A7): `vendor_listings` 4 rows, `products` 2,361, `batteries` 100,
 * `battery_documents` 0. Remote D1 is not readable from this dispatch and post-apply parity is the
 * operator's confirmation.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalisedSql } from "@/lib/products/registry-writer";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createRegistryDb, REGISTRY_BLOCK } from "../products/sqlite-harness";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

const MIGRATION = "0099_offers.sql";
const sql = read(MIGRATION);
/** Comment-stripped, whitespace-collapsed SQL for the additive-only assertion (O1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

const BACKFILL_BEGIN = "-- BEGIN offers-backfill";
const BACKFILL_END = "-- END offers-backfill";
const BLOCK_START = sql.indexOf(BACKFILL_BEGIN);
const BLOCK_END = sql.indexOf(BACKFILL_END) + BACKFILL_END.length;
/** Only the BEGIN/END block: the ALTER at the top would duplicate the column on replay (O12). */
const BACKFILL = BLOCK_START < 0 ? "" : sql.slice(BLOCK_START, BLOCK_END);

/** §4.1's column order. */
const OFFER_COLUMNS = [
  "id",
  "org_id",
  "product_id",
  "own_sku",
  "price_minor",
  "currency",
  "price_basis",
  "moq",
  "valid_from",
  "valid_until",
  "stock_qty",
  "stock_as_of",
  "lead_time_days",
  "territories_json",
  "visibility",
  "status",
  "source",
  "source_listing_id",
  "created_by_user_id",
  "created_at",
  "updated_at",
];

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

/** 0097's block reads dc_systems; `createRegistryDb()` has no such table (0098 test precedent, D-1). */
const DC_SYSTEMS_DDL = extractDdl("0063_dc-systems-catalog.sql", "CREATE TABLE dc_systems (");
const DC_SYSTEMS_PUBLISHER = read("0090_dc-systems-publisher-owned.sql");
const VENDOR_LISTINGS_DDL = extractDdl("0040_vendor-listings.sql", "CREATE TABLE vendor_listings (");

interface Listing {
  id: string;
  manufacturerId: number;
  category: string;
  productName: string;
  brand: string | null;
  model: string | null;
  price: number | null;
  currency?: string;
  priceType?: string;
  moq?: number;
  leadTimeDays?: number | null;
  country?: string | null;
  region?: string | null;
  status?: string;
  available?: number;
  listedAt?: number;
  updatedAt?: number;
  expiresAt?: number | null;
  deletedAt?: number | null;
}

const LIT = (value: string | null): string => (value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`);
const NUM = (value: number | null | undefined): string => (value === null || value === undefined ? "NULL" : String(value));

function listingSql(listing: Listing): string {
  return `INSERT INTO vendor_listings (id, manufacturer_id, category, product_name, brand, model,
      specifications_json, price_amount, price_currency, price_type, moq, lead_time_days, country_code,
      region_code, status, available, listed_at, updated_at, expires_at, deleted_at)
    VALUES (${LIT(listing.id)}, ${listing.manufacturerId}, ${LIT(listing.category)}, ${LIT(listing.productName)},
      ${LIT(listing.brand)}, ${LIT(listing.model)}, '{}', ${NUM(listing.price)},
      ${LIT(listing.currency ?? "AUD")}, ${LIT(listing.priceType ?? "unit")}, ${NUM(listing.moq ?? 1)},
      ${NUM(listing.leadTimeDays ?? null)}, ${LIT(listing.country ?? null)}, ${LIT(listing.region ?? null)},
      ${LIT(listing.status ?? "active")}, ${NUM(listing.available ?? 1)}, ${NUM(listing.listedAt ?? 1763000000)},
      ${NUM(listing.updatedAt ?? 1763000000)}, ${NUM(listing.expiresAt ?? null)}, ${NUM(listing.deletedAt ?? null)});`;
}

/**
 * Manufacturer ids from 6890001 (0090 seeds Eaton with id 1 on an empty table).
 * 6890001 Eltek (org-less, public battery M100), 6890002 Kereru Power (private battery PRIV1),
 * 6890003 org-less vendor for S-5, 6890004 a different org (org_ebatt) for the S-6 candidate rule.
 */
const LISTINGS: Listing[] = [
  // O6: matches the public battery product.
  { id: "vl_pub", manufacturerId: 6890001, category: "battery", productName: "Eltek M100", brand: "Eltek Fixture", model: "M100", price: 1234.56, moq: 2, leadTimeDays: 5, country: "AU", region: "NSW" },
  // O6/O11: a brand that only differs by case and spacing reuses the existing brand and matches.
  { id: "vl_pub_reuse", manufacturerId: 6890001, category: "battery", productName: "Eltek M100 (reseller)", brand: " eltek fixture ", model: " M100 ", price: 500, expiresAt: 1763000000 },
  // O7: matches the Kereru Power-private battery product.
  { id: "vl_priv", manufacturerId: 6890002, category: "battery", productName: "Kereru Power PRIV1", brand: "Kereru Power Fixture", model: "PRIV1", price: 900 },
  // O7: same brand/model from another org never matches the private product.
  { id: "vl_priv_other", manufacturerId: 6890004, category: "battery", productName: "Kereru Power PRIV1 (other org)", brand: "Kereru Power Fixture", model: "PRIV1", price: 905 },
  // O8: two Kereru Power listings of one unknown model share one pending product.
  { id: "vl_dedup_1", manufacturerId: 6890002, category: "inverter", productName: "Dedup inverter", brand: "Dedup Brand", model: "DEDUP-1", price: 700 },
  { id: "vl_dedup_2", manufacturerId: 6890002, category: "inverter", productName: "Dedup inverter", brand: "Dedup Brand", model: "DEDUP-1", price: 710 },
  // O8: the same key from another org gets its own pending product.
  { id: "vl_dedup_3", manufacturerId: 6890004, category: "inverter", productName: "Dedup inverter", brand: "Dedup Brand", model: "DEDUP-1", price: 720 },
  // O8: a NULL model gets its own pending product.
  { id: "vl_null_model", manufacturerId: 6890002, category: "inverter", productName: "Dedup inverter (no model)", brand: "Dedup Brand", model: null, price: 730 },
  // O4: the four S-4 status mappings.
  { id: "vl_status_pending", manufacturerId: 6890001, category: "battery", productName: "Status pending", brand: "Status Brand", model: "S-PEND", price: 100, status: "pending" },
  { id: "vl_status_rejected", manufacturerId: 6890001, category: "battery", productName: "Status rejected", brand: "Status Brand", model: "S-REJ", price: 101, status: "rejected" },
  { id: "vl_status_active", manufacturerId: 6890001, category: "battery", productName: "Status active", brand: "Status Brand", model: "S-ACT", price: 102, status: "active", available: 1 },
  { id: "vl_status_unavail", manufacturerId: 6890001, category: "battery", productName: "Status withdrawn", brand: "Status Brand", model: "S-UNAV", price: 103, status: "active", available: 0 },
  // O5: the A5 money cases.
  { id: "vl_money_12345", manufacturerId: 6890001, category: "battery", productName: "Money 12.345", brand: "Money Brand", model: "M-12345", price: 12.345 },
  { id: "vl_money_9999", manufacturerId: 6890001, category: "battery", productName: "Money 99.99", brand: "Money Brand", model: "M-9999", price: 99.99, currency: "USD", priceType: "per_kwh" },
  { id: "vl_money_1005", manufacturerId: 6890001, category: "battery", productName: "Money 1.005", brand: "Money Brand", model: "M-1005", price: 1.005 },
  { id: "vl_money_null", manufacturerId: 6890001, category: "battery", productName: "Money none", brand: "Money Brand", model: "M-NULL", price: null },
  // O10: an org-less vendor (S-5).
  { id: "vl_orgless", manufacturerId: 6890003, category: "battery", productName: "Orgless battery", brand: "Orgless Brand", model: "ORG-1", price: 800 },
  // O3: a soft-deleted listing gets no offer.
  { id: "vl_deleted", manufacturerId: 6890001, category: "battery", productName: "Deleted battery", brand: "Deleted Brand", model: "DEL-1", price: 810, deletedAt: 1763000100 },
];

let db: SqliteDb;

const rows = (query: string): Row[] => db.prepare(query).all().map((row) => ({ ...row }));
const count = (query: string): number => Number(rows(query)[0]?.n);
const one = (query: string): Row => rows(query)[0] ?? {};

function seedFixtures(): void {
  db.exec(`INSERT INTO manufacturers (id, name, org_id) VALUES
    (6890001, 'Eltek Fixture', NULL),
    (6890002, 'Kereru Power Fixture', 'org_kereru'),
    (6890003, 'Orgless Fixture', NULL),
    (6890004, 'Other Org Fixture', 'org_ebatt');`);
  db.exec(`INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count,
      nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id) VALUES
    (6890001, 6890001, 'M100', 'LiFePO4', 48, 16, 100, 442, 400, 133, 'ebatt'),
    (6890002, 6890002, 'PRIV1', 'LiFePO4', 48, 16, 100, 442, 400, 133, 'kereru');`);
  db.exec(VENDOR_LISTINGS_DDL);
  for (const listing of LISTINGS) db.exec(listingSql(listing));
}

beforeEach(() => {
  const created = createRegistryDb({ includeOffersDdl: false });
  db = created.db;
  db.exec(DC_SYSTEMS_DDL);
  db.exec(DC_SYSTEMS_PUBLISHER);
  seedFixtures();
  // 0097's backfill: brands and the public/private battery products the listings match (or do not).
  db.exec(REGISTRY_BLOCK);
  // The migration under test.
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("migration 0099: offers and the listing backfill (EBATT-689)", () => {
  it("should be additive only: one column, one table, two indexes and INSERTs (O1)", () => {
    expect(MIGRATION).toMatch(/^\d{4}_offers\.sql$/);
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/\bCHECK\s*\(/i);
    expect(flat).not.toMatch(/\bREAL\b/i);
    expect(flat).not.toMatch(/\bUPDATE\b/i);
    expect(flat).not.toMatch(/\bDELETE\b/i);
    expect(flat).not.toMatch(/\bSTRICT\b/i);
    expect(flat).not.toMatch(/CREATE TRIGGER/i);

    const statements = flat.split(";").map((s) => s.trim()).filter(Boolean);
    expect(statements.filter((s) => s.startsWith("ALTER TABLE products ADD COLUMN"))).toHaveLength(1);
    expect(statements.filter((s) => s.startsWith("CREATE TABLE "))).toHaveLength(1);
    expect(flat).toContain("CREATE TABLE offers (");
    expect(statements.filter((s) => s.startsWith("CREATE INDEX "))).toHaveLength(2);
    for (const statement of statements) {
      expect(statement).toMatch(/^(ALTER TABLE products ADD COLUMN|CREATE TABLE |CREATE INDEX |INSERT INTO )/);
    }
  });

  it("defaults every existing product to active and declares the 21 offer columns (O2)", () => {
    expect(count("SELECT COUNT(*) AS n FROM products WHERE id NOT LIKE 'prd_vl_%'")).toBeGreaterThan(0);
    expect(count("SELECT COUNT(*) AS n FROM products WHERE id NOT LIKE 'prd_vl_%' AND status <> 'active'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM products WHERE id LIKE 'prd_vl_%' AND status <> 'pending'")).toBe(0);

    const info = rows("PRAGMA table_info(offers)");
    expect(info.map((row) => String(row.name))).toEqual(OFFER_COLUMNS);
    for (const column of info) expect(String(column.type)).not.toBe("REAL");
  });

  it("backs every non-deleted listing with exactly one offer (O3)", () => {
    const listings = count("SELECT COUNT(*) AS n FROM vendor_listings WHERE deleted_at IS NULL");
    expect(listings).toBe(LISTINGS.filter((l) => l.deletedAt === null || l.deletedAt === undefined).length);
    expect(count("SELECT COUNT(*) AS n FROM offers WHERE source = 'vendor_listing'")).toBe(listings);
    expect(count("SELECT COUNT(*) AS n FROM offers WHERE source_listing_id = 'vl_deleted'")).toBe(0);

    const matched = count(`SELECT COUNT(*) AS n FROM offers o JOIN products p ON p.id = o.product_id
      WHERE o.source = 'vendor_listing' AND p.status = 'active'`);
    const pendingBacked = count(`SELECT COUNT(*) AS n FROM offers o JOIN products p ON p.id = o.product_id
      WHERE o.source = 'vendor_listing' AND p.status = 'pending'`);
    expect(matched).toBe(3);
    expect(pendingBacked).toBe(14);
    expect(matched + pendingBacked).toBe(listings);
  });

  it("maps listing status to offer status per S-4 (O4)", () => {
    const statusOf = (listing: string): unknown => one(`SELECT status FROM offers WHERE source_listing_id = '${listing}'`).status;
    expect(statusOf("vl_status_pending")).toBe("pending");
    expect(statusOf("vl_status_rejected")).toBe("rejected");
    expect(statusOf("vl_status_active")).toBe("active");
    expect(statusOf("vl_status_unavail")).toBe("withdrawn");
  });

  it("stores money in integer minor units per the A5 rule (O5)", () => {
    const money = (listing: string): Row =>
      one(`SELECT price_minor, currency, price_basis FROM offers WHERE source_listing_id = '${listing}'`);
    expect(money("vl_money_12345")).toEqual({ price_minor: 1235, currency: "AUD", price_basis: "unit" });
    expect(money("vl_money_9999")).toEqual({ price_minor: 9999, currency: "USD", price_basis: "per_kwh" });
    expect(money("vl_money_1005")).toEqual({ price_minor: 100, currency: "AUD", price_basis: "unit" });
    expect(money("vl_money_null").price_minor).toBeNull();
    for (const row of rows("SELECT price_minor FROM offers")) {
      if (row.price_minor !== null) expect(Number.isInteger(Number(row.price_minor))).toBe(true);
    }
  });

  it("attaches a battery listing to the public registry product without creating one (O6)", () => {
    expect(one("SELECT product_id FROM offers WHERE source_listing_id = 'vl_pub'").product_id).toBe("prd_bat_6890001");
    expect(one("SELECT product_id FROM offers WHERE source_listing_id = 'vl_pub_reuse'").product_id).toBe("prd_bat_6890001");
    expect(count("SELECT COUNT(*) AS n FROM products WHERE model_number = 'M100'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM products WHERE id LIKE 'prd_vl_%' AND model_number = 'M100'")).toBe(0);
  });

  it("matches an org-private product only for its own org (O7)", () => {
    expect(one("SELECT product_id FROM offers WHERE source_listing_id = 'vl_priv'").product_id).toBe("prd_bat_6890002");
    const other = one("SELECT product_id FROM offers WHERE source_listing_id = 'vl_priv_other'");
    expect(other.product_id).toBe("prd_vl_vl_priv_other");
    expect(one("SELECT owner_org_id FROM products WHERE id = 'prd_vl_vl_priv_other'").owner_org_id).toBe("org_ebatt");
  });

  it("de-duplicates an unmatched group onto one pending product per org (O8)", () => {
    expect(one("SELECT product_id FROM offers WHERE source_listing_id = 'vl_dedup_1'").product_id).toBe("prd_vl_vl_dedup_1");
    expect(one("SELECT product_id FROM offers WHERE source_listing_id = 'vl_dedup_2'").product_id).toBe("prd_vl_vl_dedup_1");
    expect(one("SELECT product_id FROM offers WHERE source_listing_id = 'vl_dedup_3'").product_id).toBe("prd_vl_vl_dedup_3");
    expect(one("SELECT product_id FROM offers WHERE source_listing_id = 'vl_null_model'").product_id).toBe("prd_vl_vl_null_model");

    expect(
      count(`SELECT COUNT(*) AS n FROM products WHERE status = 'pending' AND model_number = 'DEDUP-1'
        AND owner_org_id = 'org_kereru'`),
    ).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM products WHERE id LIKE 'prd_vl_vl_dedup%'")).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM products WHERE id = 'prd_vl_vl_null_model'")).toBe(1);
  });

  it("creates the pending product shape S-1/S-3/S-9 requires (O9)", () => {
    const product = one("SELECT * FROM products WHERE id = 'prd_vl_vl_dedup_1'");
    expect(product).toMatchObject({
      category: "inverter",
      visibility: "org_private",
      owner_org_id: "org_kereru",
      trust_tier: "T0",
      status: "pending",
      spec_table: null,
      spec_id: null,
      review_status: null,
      data_vintage: null,
      source_citation: null,
      brand_id: "brd_n_dedupbrand",
    });
  });

  it("keeps an org-less vendor's offer and pending product org-less (O10)", () => {
    expect(one("SELECT org_id FROM offers WHERE source_listing_id = 'vl_orgless'").org_id).toBeNull();
    expect(one("SELECT owner_org_id FROM products WHERE id = 'prd_vl_vl_orgless'").owner_org_id).toBeNull();
  });

  it("creates a pending brand once and reuses an existing brand of the same normalised name (O11)", () => {
    expect(one("SELECT id, status FROM brands WHERE id = 'brd_n_dedupbrand'")).toEqual({
      id: "brd_n_dedupbrand",
      status: "pending",
    });
    // ' eltek fixture ' and 'Eltek Fixture' share a normalised name: one brand, no pending duplicate.
    expect(count(`SELECT COUNT(*) AS n FROM brands WHERE ${normalisedSql("name")} = 'eltekfixture'`)).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM brands WHERE id = 'brd_n_eltekfixture'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM brands WHERE id = 'brd_n_statusbrand'")).toBe(1);
  });

  it("replays the BEGIN/END block without changing a row count (O12)", () => {
    expect(BACKFILL.length).toBeGreaterThan(0);
    const snapshot = (): Record<string, number> => ({
      offers: count("SELECT COUNT(*) AS n FROM offers"),
      products: count("SELECT COUNT(*) AS n FROM products"),
      brands: count("SELECT COUNT(*) AS n FROM brands"),
    });
    const before = snapshot();
    db.exec(BACKFILL);
    expect(snapshot()).toEqual(before);
  });

  it("writes every normaliser expansion out in full (O13)", () => {
    expect(BACKFILL).not.toBe("");
    for (const column of ["vl.brand", "vl.model", "br.name", "v2.brand", "v2.model"]) {
      expect(BACKFILL).toContain(normalisedSql(column));
    }
    // No shorthand function and no comment stand-in for the expansion.
    expect(BACKFILL).not.toMatch(/\bN\(/);
  });

  it("writes the two MATCH copies identically (O13b)", () => {
    const collapsed = BACKFILL.replace(/--[^\n]*/g, " ").replace(/\s+/g, " ").trim();
    const copies = collapsed.match(
      /\(SELECT p\.id FROM products p JOIN brands br ON br\.id = p\.brand_id[\s\S]*?ORDER BY p\.visibility = 'public' DESC, p\.id LIMIT 1\)/g,
    ) ?? [];
    expect(copies).toHaveLength(2);
    expect(copies[1]).toBe(copies[0]);
  });

  it("leaves foreign keys consistent (O14)", () => {
    expect(rows("PRAGMA foreign_key_check")).toEqual([]);
  });

  it("keeps territories, valid_until and the created/updated stamps exact (O15, reviewer LOW-1)", () => {
    const pub = one("SELECT territories_json, valid_until, created_at, updated_at FROM offers WHERE id = 'ofr_vl_vl_pub'");
    expect(pub.territories_json).toBe('[{"country":"AU","region":"NSW"}]');
    expect(pub.valid_until).toBeNull();
    expect(pub.created_at).toBe("2025-11-13 02:13:20");   // datetime(1763000000,'unixepoch')
    expect(pub.updated_at).toBe("2025-11-13 02:13:20");   // the A1 byte-equality source
    expect(one("SELECT valid_until FROM offers WHERE id = 'ofr_vl_vl_pub_reuse'").valid_until)
      .toBe("2025-11-13T02:13:20Z");                      // strftime form, NOT datetime's space form
  });
});

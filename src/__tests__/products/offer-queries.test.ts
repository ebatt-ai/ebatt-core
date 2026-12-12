/**
 * EBATT-689 Sprint 2 (SPEC §5 Sprint 2, plan §12.3/§12.4): offer reads on real SQLite.
 *
 * Built from `createRegistryDb()` (which now applies migration 0099's DDL slice) plus 0040's real
 * `vendor_listings` table. No mocks: the A1 listing re-check and the A2 validity window only show
 * their real behaviour against a real engine.
 *
 * Proves: Q1/Q8 (what another org sees, including the A1 listing and A2 validity terms), Q2 (the
 * owner sees everything it owns), Q3 (S-11 on_request price), Q4 (stock with its date), Q5 (an
 * invisible product hides its offers), Q6 (territory round-trip and a malformed value), Q7
 * (`getOwnOffer` org scoping), Q11/Q12 (EBATT-805: raw values plus OD-6 labels, and an
 * out-of-vocabulary incoterm dropping the offer).
 *
 * Does NOT prove runtime behaviour: Sprint 2 adds no route; RA-689d ships in Sprint 5.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProductViewer } from "@/lib/products/types";
import { getOwnOffer, listOffersForProduct } from "@/lib/products/offer-queries";
import { createRegistryDb } from "./sqlite-harness";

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

const VENDOR_LISTINGS_DDL = extractDdl("0040_vendor-listings.sql", "CREATE TABLE vendor_listings (");

const OTHER: ProductViewer = { authenticated: true, orgId: "org_other" };
const PB: ProductViewer = { authenticated: true, orgId: "org_kereru" };

const L = (value: string | null): string => (value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`);

interface OfferFixture {
  id: string; orgId: string | null; productId: string; price?: number | null;
  visibility?: string; status?: string; source?: string; sourceListingId?: string | null;
  validFrom?: string | null; validUntil?: string | null;
  stockQty?: number | null; stockAsOf?: string | null; territories?: string | null;
  /** EBATT-805: omitted means a legacy row (the columns are NULL). */
  incoterm?: string | null; originCountry?: string | null;
  /** Raw SQL expression so the A1 test can store datetime(...) exactly as the backfill does. */
  updatedAt?: string;
}

function offerSql(o: OfferFixture): string {
  return `INSERT INTO offers (id, org_id, product_id, price_minor, currency, price_basis, moq,
      valid_from, valid_until, stock_qty, stock_as_of, territories_json, visibility, status, source,
      incoterm, origin_country, source_listing_id, updated_at) VALUES
    (${L(o.id)}, ${L(o.orgId)}, ${L(o.productId)}, ${o.price === undefined || o.price === null ? "NULL" : o.price},
      'AUD', 'unit', 1, ${L(o.validFrom ?? null)}, ${L(o.validUntil ?? null)},
      ${o.stockQty === undefined || o.stockQty === null ? "NULL" : o.stockQty}, ${L(o.stockAsOf ?? null)},
      ${L(o.territories ?? null)}, ${L(o.visibility ?? "public")}, ${L(o.status ?? "active")},
      ${L(o.source ?? "manual")}, ${L(o.incoterm ?? null)}, ${L(o.originCountry ?? null)},
      ${L(o.sourceListingId ?? null)}, ${o.updatedAt ?? "datetime('now')"});`;
}

/** datetime(1763000000,'unixepoch') — the same form migration 0099's backfill writes. */
const BACKFILL_STAMP = "datetime(1763000000,'unixepoch')";

interface Listing {
  id: string; status?: string; available?: number; updatedAt: number; deletedAt?: number | null;
}

const LISTINGS: Listing[] = [
  { id: "vl_ok", updatedAt: 1763000000 },
  { id: "vl_rejected", status: "rejected", updatedAt: 1763000000 },
  { id: "vl_unavailable", available: 0, updatedAt: 1763000000 },
  { id: "vl_deleted", updatedAt: 1763000000, deletedAt: 1763000000 },
  { id: "vl_repriced", updatedAt: 1763000100 },
];

const OFFERS: OfferFixture[] = [
  { id: "ofr_own_pending", orgId: "org_kereru", productId: "prd_pub", price: 100, status: "pending" },
  { id: "ofr_own_rejected", orgId: "org_kereru", productId: "prd_pub", price: 101, status: "rejected" },
  { id: "ofr_own_withdrawn", orgId: "org_kereru", productId: "prd_pub", price: 102, status: "withdrawn" },
  {
    id: "ofr_pub", orgId: "org_kereru", productId: "prd_pub", price: 123450,
    territories: '[{"country":"AU","region":"NSW"}]', incoterm: "CIF", originCountry: "CN",
  },
  { id: "ofr_onreq", orgId: "org_kereru", productId: "prd_pub", price: 900, visibility: "on_request", territories: "{oops" },
  { id: "ofr_pricelist", orgId: "org_kereru", productId: "prd_pub", price: 5000, visibility: "price_list" },
  { id: "ofr_expired", orgId: "org_kereru", productId: "prd_pub", price: 200, validUntil: "2020-01-01T00:00:00Z" },
  { id: "ofr_future", orgId: "org_kereru", productId: "prd_pub", price: 300, validFrom: "2099-01-01T00:00:00Z" },
  { id: "ofr_orgless", orgId: null, productId: "prd_pub", price: 400 },
  {
    id: "ofr_stock_dated", orgId: "org_kereru", productId: "prd_pub", price: 600,
    stockQty: 12, stockAsOf: "2026-11-13T00:00:00Z",
  },
  { id: "ofr_stock_undated", orgId: "org_kereru", productId: "prd_pub", price: 700, stockQty: 7 },
  { id: "ofr_priv", orgId: "org_kereru", productId: "prd_priv", price: 800 },
  // Sprint 3, D-22: a valid-JSON non-array territory and a stored status outside OFFER_STATUSES.
  { id: "ofr_terr_object", orgId: "org_kereru", productId: "prd_terr", price: 650, territories: '{"country":"AU"}' },
  { id: "ofr_bad_status", orgId: "org_kereru", productId: "prd_terr", price: 651, status: "archived" },
  { id: "ofr_vl_ok", orgId: "org_kereru", productId: "prd_pub", source: "vendor_listing", sourceListingId: "vl_ok", updatedAt: BACKFILL_STAMP },
  { id: "ofr_vl_rejected", orgId: "org_kereru", productId: "prd_pub", source: "vendor_listing", sourceListingId: "vl_rejected", updatedAt: BACKFILL_STAMP },
  { id: "ofr_vl_unavailable", orgId: "org_kereru", productId: "prd_pub", source: "vendor_listing", sourceListingId: "vl_unavailable", updatedAt: BACKFILL_STAMP },
  { id: "ofr_vl_deleted", orgId: "org_kereru", productId: "prd_pub", source: "vendor_listing", sourceListingId: "vl_deleted", updatedAt: BACKFILL_STAMP },
  { id: "ofr_vl_repriced", orgId: "org_kereru", productId: "prd_pub", source: "vendor_listing", sourceListingId: "vl_repriced", updatedAt: BACKFILL_STAMP },
];

let db: SqliteDb;
let d1: D1Database;

function seed(): void {
  db.exec(`INSERT INTO organisations (id, slug, kind, name) VALUES ('org_other', 'org-other', 'business', 'Org Other');`);
  db.exec("INSERT INTO manufacturers (id, name) VALUES (6900001, 'Fixture Vendor');");
  db.exec(VENDOR_LISTINGS_DDL);
  for (const listing of LISTINGS) {
    db.exec(`INSERT INTO vendor_listings (id, manufacturer_id, category, product_name, brand, model,
        specifications_json, price_amount, price_currency, price_type, moq, status, available,
        listed_at, updated_at, deleted_at) VALUES
      (${L(listing.id)}, 6900001, 'battery', 'Fixture listing', 'Fixture', 'FIX-1', '{}', 10, 'AUD',
        'unit', 1, ${L(listing.status ?? "active")}, ${listing.available ?? 1}, 1763000000,
        ${listing.updatedAt}, ${listing.deletedAt ?? "NULL"});`);
  }
  db.exec(`INSERT INTO products (id, category, name, visibility, owner_org_id, trust_tier) VALUES
    ('prd_pub', 'inverter', 'Public inverter', 'public', NULL, 'T1'),
    ('prd_priv', 'inverter', 'Private inverter', 'org_private', 'org_kereru', 'T1'),
    ('prd_terr', 'inverter', 'Territory product', 'public', NULL, 'T1');`);
  for (const offer of OFFERS) db.exec(offerSql(offer));
}

beforeEach(() => {
  const created = createRegistryDb();
  db = created.db;
  d1 = created.d1;
  seed();
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

const idsFor = async (viewer: ProductViewer, productId = "prd_pub"): Promise<string[]> => {
  const result = await listOffersForProduct(d1, viewer, productId);
  return (result?.offers ?? []).map((offer) => offer.id).sort();
};

describe("EBATT-689 offer reads (S-4, S-5, S-11, A1, A2)", () => {
  it("Q1: another org sees only active, in-validity public/on_request offers of an identified org", async () => {
    expect(await idsFor(OTHER)).toEqual(["ofr_onreq", "ofr_pub", "ofr_stock_dated", "ofr_stock_undated", "ofr_vl_ok"]);

    // A1: a listing rejected, unavailable, soft-deleted or repriced after the backfill is not served.
    for (const hidden of ["ofr_vl_rejected", "ofr_vl_unavailable", "ofr_vl_deleted", "ofr_vl_repriced"]) {
      expect(await idsFor(OTHER)).not.toContain(hidden);
    }
    // S-4/S-5/S-11: non-active, price_list, org-less and expired/future offers stay private.
    for (const hidden of ["ofr_own_pending", "ofr_own_rejected", "ofr_own_withdrawn", "ofr_pricelist", "ofr_expired", "ofr_orgless"]) {
      expect(await idsFor(OTHER)).not.toContain(hidden);
    }
  });

  it("Q2: the owning org sees every one of its offers in any status", async () => {
    const own = await idsFor(PB);
    for (const offer of OFFERS.filter((o) => o.orgId === "org_kereru" && o.productId === "prd_pub")) {
      expect(own, offer.id).toContain(offer.id);
    }
    expect(own).not.toContain("ofr_orgless");
    expect(own).toHaveLength(15);
  });

  it("Q3: another org's on_request price is withheld; the owner sees it", async () => {
    const other = await listOffersForProduct(d1, OTHER, "prd_pub");
    const own = await listOffersForProduct(d1, PB, "prd_pub");
    expect(other?.offers.find((o) => o.id === "ofr_onreq")?.price_minor).toBeNull();
    expect(own?.offers.find((o) => o.id === "ofr_onreq")?.price_minor).toBe(900);
  });

  it("Q4: stock_qty is served only with its stock_as_of date", async () => {
    const offers = (await listOffersForProduct(d1, OTHER, "prd_pub"))?.offers ?? [];
    expect(offers.find((o) => o.id === "ofr_stock_dated")).toMatchObject({
      stock_qty: 12, stock_as_of: "2026-11-13T00:00:00Z",
    });
    expect(offers.find((o) => o.id === "ofr_stock_undated")).toMatchObject({ stock_qty: null, stock_as_of: null });
  });

  it("Q5: a product invisible to the viewer is null even when it has offers", async () => {
    expect(await listOffersForProduct(d1, OTHER, "prd_priv")).toBeNull();
    expect(await listOffersForProduct(d1, PB, "prd_priv")).not.toBeNull();
    expect(await listOffersForProduct(d1, OTHER, "prd_nope")).toBeNull();
  });

  it("Q6: territories round-trip and a malformed stored value is served as null", async () => {
    const offers = (await listOffersForProduct(d1, OTHER, "prd_pub"))?.offers ?? [];
    expect(offers.find((o) => o.id === "ofr_pub")?.territories).toEqual([{ country: "AU", region: "NSW" }]);
    expect(offers.find((o) => o.id === "ofr_onreq")?.territories).toBeNull();
  });

  it("Q7: getOwnOffer is scoped to the caller's org", async () => {
    expect(await getOwnOffer(d1, "org_other", "ofr_pub")).toBeNull();
    expect((await getOwnOffer(d1, "org_kereru", "ofr_pub"))?.id).toBe("ofr_pub");
  });

  it("Q8 (A2): a not-yet-valid offer is invisible to another org and visible to its owner", async () => {
    expect(await idsFor(OTHER)).not.toContain("ofr_future");
    expect(await idsFor(PB)).toContain("ofr_future");
  });

  it("Q9 (LOW-1): a valid-JSON, non-array territories value is served as null", async () => {
    const result = await listOffersForProduct(d1, OTHER, "prd_terr");
    expect(result?.offers.map((offer) => offer.id)).toEqual(["ofr_terr_object"]);
    expect(result?.offers[0].territories).toBeNull();
  });

  it("Q10 (LOW-1): a stored status outside OFFER_STATUSES is dropped and warned as offer_unmappable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await listOffersForProduct(d1, PB, "prd_terr");
    expect(result?.offers.map((offer) => offer.id)).toEqual(["ofr_terr_object"]);
    expect(warn).toHaveBeenCalledTimes(1);
    const event = JSON.parse(String(warn.mock.calls[0][0]));
    expect(event).toEqual({ event: "offer_unmappable", id: "ofr_bad_status" });
  });

  it("Q11 (EBATT-805): a stated term is served raw with its label; NULL columns get the OD-6 labels", async () => {
    const offers = (await listOffersForProduct(d1, OTHER, "prd_pub"))?.offers ?? [];
    const stated = offers.find((offer) => offer.id === "ofr_pub");
    expect(stated).toMatchObject({
      incoterm: "CIF", origin_country: "CN", incoterm_label: "CIF", origin_country_label: "CN",
    });
    const legacy = offers.find((offer) => offer.id === "ofr_stock_dated");
    expect(legacy).toMatchObject({
      incoterm: null, origin_country: null, incoterm_label: "FOB (assumed)", origin_country_label: "unknown",
    });
  });

  it("Q12 (EBATT-805): a stored out-of-vocabulary incoterm drops the offer and warns once", async () => {
    db.exec(offerSql({ id: "ofr_bad_incoterm", orgId: "org_kereru", productId: "prd_pub", price: 1234, incoterm: "XYZ" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await listOffersForProduct(d1, PB, "prd_pub");
    expect(result?.offers.map((offer) => offer.id)).not.toContain("ofr_bad_incoterm");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toEqual({ event: "offer_unmappable", id: "ofr_bad_incoterm" });
  });
});

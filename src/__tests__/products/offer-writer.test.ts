/**
 * EBATT-689 Sprint 4 (plan §14: D-28 … D-35): the offer writer on real SQLite.
 *
 * Built from `createRegistryDb()` plus the two 0086 DDLs the harness does not create (D-29). No
 * mocks: search-before-create, the A6 in-statement actor guard and the batch atomicity only show
 * their real behaviour against a real engine.
 *
 * Proves: W1 by-id reuse, W2 invisible id, W3 brand-path match, W4/W5 pending brand+product,
 * W6 repeat reuse, W7 pending visibility, W8 batch rollback, W9 stored-shape read-back, W10 the
 * A6 denial writing nothing, W11/W12 (EBATT-805) the stored incoterm/origin and the OD-6 labels.
 *
 * Does NOT prove runtime behaviour: Sprint 4 adds no route; RA-689a/RA-689c ship in Sprint 5.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProductViewer } from "@/lib/products/types";
import { getOwnOffer } from "@/lib/products/offer-queries";
import { createOffer, type OfferCaller } from "@/lib/products/offer-writer";
import { getProductById, listProducts } from "@/lib/products/queries";
import type { OfferInput } from "@/lib/products/schemas";
import { createRegistryDb } from "./sqlite-harness";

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

/** D-29: the harness creates neither table, so 0086's own DDL is applied here. */
const MEMBERSHIPS_DDL = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE memberships (");
const GRANTS_DDL = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE capability_grants (");

const OWNER: OfferCaller = { orgId: "org_kereru", userId: "u-owner" };
const MEMBER: OfferCaller = { orgId: "org_kereru", userId: "u-member" };

const ANON: ProductViewer = { authenticated: false, orgId: null };
const NO_ORG: ProductViewer = { authenticated: true, orgId: null };
const ORG_X: ProductViewer = { authenticated: true, orgId: "org_x" };
const KERERU: ProductViewer = { authenticated: true, orgId: "org_kereru" };
const OPERATOR: ProductViewer = { authenticated: true, orgId: "org_ebatt" };

let db: SqliteDb;
let d1: D1Database;
let issued: string[];

const rows = (query: string): Row[] => db.prepare(query).all().map((row) => ({ ...row }));
const count = (query: string): number => Number(rows(query)[0]?.n);
const one = (query: string): Row => rows(query)[0] ?? {};

const brands = (): number => count("SELECT COUNT(*) AS n FROM brands");
const products = (): number => count("SELECT COUNT(*) AS n FROM products");
const offers = (): number => count("SELECT COUNT(*) AS n FROM offers");

/** D-34: `OfferInput` is zod's output type, so the defaults are supplied explicitly. */
function input(over: Partial<OfferInput> = {}): OfferInput {
  return {
    product: { id: "prd_pub_eltek" },
    ownSku: null,
    priceMinor: 123450,
    currency: "AUD",
    priceBasis: "unit",
    moq: 1,
    validFrom: null,
    validUntil: null,
    stockQty: 12,
    stockAsOf: "2026-11-13T00:00:00Z",
    leadTimeDays: 7,
    territories: [{ country: "AU", region: "NSW" }],
    visibility: "public",
    incoterm: "FOB",
    originCountry: "CN",
    ...over,
  };
}

const brandProduct = (brand: string, modelNumber: string): Partial<OfferInput> => ({
  product: { brand, modelNumber, category: "rectifier_module", name: "Pending fixture" },
});

beforeEach(() => {
  const created = createRegistryDb();
  db = created.db;
  d1 = created.d1;
  issued = created.issued;
  db.exec(MEMBERSHIPS_DDL);
  db.exec(GRANTS_DDL);
  db.exec(`INSERT INTO organisations (id, slug, kind, name) VALUES ('org_x', 'x', 'business', 'Org X');`);
  db.exec(`INSERT INTO users (id, email, email_domain, domain_type) VALUES
    ('u-owner', 'owner@example.test', 'example.test', 'business'),
    ('u-member', 'member@example.test', 'example.test', 'business');`);
  db.exec(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
    ('u-owner', 'org_kereru', 'owner', 'all', 1, 'backfill'),
    ('u-member', 'org_kereru', 'member', 'own', 0, 'backfill');`);
  db.exec(`INSERT INTO capability_grants (org_id, capability, status, granted_by) VALUES
    ('org_kereru', 'C2', 'active', 'test');`);
  db.exec(`INSERT INTO brands (id, name) VALUES ('brd_eltek', 'Eltek'), ('brd_other', 'Other Co');`);
  db.exec(`INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table,
      spec_id, visibility, owner_org_id, trust_tier, status) VALUES
    ('prd_pub_eltek', 'brd_eltek', '241122.125', '241122125', 'rectifier_module', 'Eltek public',
      'power_components', 'pc-w1', 'public', NULL, 'T1', 'active'),
    ('prd_x_private', 'brd_other', 'X-1', 'x1', 'rectifier_module', 'Org X private',
      'power_components', 'pc-w2', 'org_private', 'org_x', 'T1', 'active');`);
});

describe("createOffer", () => {
  it("W1 reuses a visible public product by id and writes only the offer", async () => {
    const created = await createOffer(d1, OWNER, input());
    expect(created).not.toBeNull();
    expect(created?.productCreated).toBe(false);
    expect(created?.product.id).toBe("prd_pub_eltek");
    expect(created?.product.status).toBe("active");
    expect(created?.offer.org_name).toBe("Kereru Power");
    expect(offers()).toBe(1);
    expect(issued.some((sql) => /INSERT INTO (products|brands)/i.test(sql))).toBe(false);
  });

  it("W2 refuses an id the caller's org cannot see", async () => {
    const before = { brands: brands(), products: products(), offers: offers() };
    const created = await createOffer(d1, OWNER, input({ product: { id: "prd_x_private" } }));
    expect(created).toBeNull();
    expect({ brands: brands(), products: products(), offers: offers() }).toEqual(before);
    expect(issued.some((sql) => /INSERT INTO offers/i.test(sql))).toBe(false);
  });

  it("W3 matches a normalised brand and model to the public product", async () => {
    const beforeProducts = products();
    const created = await createOffer(
      d1, OWNER,
      input({ product: { brand: " eltek ", modelNumber: "241122 125", category: "rectifier_module", name: "Eltek public" } }),
    );
    expect(created?.productCreated).toBe(false);
    expect(created?.product.id).toBe("prd_pub_eltek");
    expect(products()).toBe(beforeProducts);
  });

  it("W4 creates a pending product on an existing brand", async () => {
    const beforeBrands = brands();
    const created = await createOffer(d1, OWNER, input(brandProduct("Eltek", "NEW-1")));
    expect(created?.productCreated).toBe(true);
    expect(created?.product.status).toBe("pending");
    const row = one(`SELECT * FROM products WHERE id = '${created?.product.id}'`);
    expect(row.brand_id).toBe("brd_eltek");
    expect(row.model_number_norm).toBe("new1");
    expect(row.visibility).toBe("org_private");
    expect(row.owner_org_id).toBe("org_kereru");
    expect(row.trust_tier).toBe("T0");
    expect(row.status).toBe("pending");
    expect(row.spec_table).toBeNull();
    expect(row.spec_id).toBeNull();
    expect(row.review_status).toBeNull();
    expect(row.data_vintage).toBeNull();
    expect(brands()).toBe(beforeBrands);
  });

  it("W5 creates one pending brand per normalised name and reuses it", async () => {
    const beforeBrands = brands();
    const first = await createOffer(d1, OWNER, input(brandProduct("RA689 Fixture Brand", "RA-1")));
    const second = await createOffer(d1, OWNER, input(brandProduct("RA689 Fixture Brand", "RA-2")));
    expect(first?.productCreated).toBe(true);
    expect(second?.productCreated).toBe(true);
    expect(second?.product.id).not.toBe(first?.product.id);
    const brand = one("SELECT * FROM brands WHERE id = 'brd_n_ra689fixturebrand'");
    expect(brand.name).toBe("RA689 Fixture Brand");
    expect(brand.status).toBe("pending");
    expect(brands()).toBe(beforeBrands + 1);
    const secondRow = one(`SELECT brand_id FROM products WHERE id = '${second?.product.id}'`);
    expect(secondRow.brand_id).toBe("brd_n_ra689fixturebrand");
  });

  it("W6 reuses the product of a repeated brand+model call", async () => {
    const first = await createOffer(d1, OWNER, input(brandProduct("RA689 Fixture Brand", "RA-1")));
    const repeat = await createOffer(d1, OWNER, input(brandProduct("RA689 Fixture Brand", "RA-1")));
    expect(first?.productCreated).toBe(true);
    expect(repeat?.productCreated).toBe(false);
    expect(repeat?.product.id).toBe(first?.product.id);
    expect(offers()).toBe(2);
  });

  it("W7 keeps the pending product private to its owner and the operator", async () => {
    const created = await createOffer(d1, OWNER, input(brandProduct("RA689 Fixture Brand", "RA-1")));
    const pendingId = created?.product.id ?? "";
    const ids = async (viewer: ProductViewer): Promise<string[]> =>
      (await listProducts(d1, viewer, { limit: 100, offset: 0 })).products.map((p) => p.id);
    expect(await ids(ANON)).not.toContain(pendingId);
    expect(await ids(NO_ORG)).not.toContain(pendingId);
    expect(await ids(ORG_X)).not.toContain(pendingId);
    expect(await ids(KERERU)).toContain(pendingId);
    expect(await ids(OPERATOR)).toContain(pendingId);
    expect(await getProductById(d1, ORG_X, pendingId)).toBeNull();
  });

  it("W8 rolls the pending brand and product back when the offer insert fails", async () => {
    db.exec("CREATE TRIGGER fail_offer BEFORE INSERT ON offers BEGIN SELECT RAISE(ABORT, 'forced offer failure'); END;");
    const before = { brands: brands(), products: products(), offers: offers() };
    await expect(createOffer(d1, OWNER, input(brandProduct("RA689 Fixture Brand", "RA-1")))).rejects.toThrow();
    expect({ brands: brands(), products: products(), offers: offers() }).toEqual(before);
    expect(count("SELECT COUNT(*) AS n FROM brands WHERE id = 'brd_n_ra689fixturebrand'")).toBe(0);
    db.exec("DROP TRIGGER fail_offer;");
  });

  it("W9 reads the stored row back as the success signal", async () => {
    const created = await createOffer(d1, OWNER, input({ ownSku: "PB-241122" }));
    expect(created?.offer).toEqual(await getOwnOffer(d1, "org_kereru", created?.offer.id ?? ""));
    const row = one(`SELECT * FROM offers WHERE id = '${created?.offer.id}'`);
    expect(row.price_minor).toBe(123450);
    expect(typeof row.price_minor).toBe("number");
    expect(row.stock_as_of).toBe("2026-11-13T00:00:00Z");
    expect(row.territories_json).toBe('[{"country":"AU","region":"NSW"}]');
    expect(row.own_sku).toBe("PB-241122");
    expect(row.lead_time_days).toBe(7);
  });

  it("W11 (EBATT-805) stores the stated incoterm and origin and serves their OD-6 labels", async () => {
    const created = await createOffer(d1, OWNER, input({ incoterm: "CIF", originCountry: "AU" }));
    expect(created?.offer.incoterm).toBe("CIF");
    expect(created?.offer.origin_country).toBe("AU");
    expect(created?.offer.incoterm_label).toBe("CIF");
    expect(created?.offer.origin_country_label).toBe("AU");
    const row = one(`SELECT incoterm, origin_country FROM offers WHERE id = '${created?.offer.id}'`);
    expect(row.incoterm).toBe("CIF");
    expect(row.origin_country).toBe("AU");
    const served = await getOwnOffer(d1, "org_kereru", created?.offer.id ?? "");
    expect(served?.incoterm).toBe("CIF");
    expect(served?.incoterm_label).toBe("CIF");
  });

  it("W12 (EBATT-805) serves a legacy row with NULL columns as the OD-6 labels", async () => {
    db.exec(`INSERT INTO offers (id, org_id, product_id, currency) VALUES
      ('ofr_legacy_805', 'org_kereru', 'prd_pub_eltek', 'AUD');`);
    const offer = await getOwnOffer(d1, "org_kereru", "ofr_legacy_805");
    expect(offer).not.toBeNull();
    expect(offer?.incoterm).toBeNull();
    expect(offer?.incoterm_label).toBe("FOB (assumed)");
    expect(offer?.origin_country).toBeNull();
    expect(offer?.origin_country_label).toBe("unknown");
  });

  it("W10 writes nothing when the A6 guard denies the caller", async () => {
    const before = { brands: brands(), products: products(), offers: offers() };
    await expect(createOffer(d1, MEMBER, input())).rejects.toThrow(/not readable after insert/);
    expect(offers()).toBe(before.offers);
    await expect(createOffer(d1, MEMBER, input(brandProduct("RA689 Fixture Brand", "RA-1"))))
      .rejects.toThrow(/not readable after insert/);
    expect({ brands: brands(), products: products(), offers: offers() }).toEqual(before);

    db.exec("UPDATE capability_grants SET status = 'suspended' WHERE org_id = 'org_kereru' AND capability = 'C2';");
    await expect(createOffer(d1, OWNER, input())).rejects.toThrow(/not readable after insert/);
    expect(offers()).toBe(before.offers);
    db.exec("UPDATE capability_grants SET status = 'active' WHERE org_id = 'org_kereru' AND capability = 'C2';");
  });
});

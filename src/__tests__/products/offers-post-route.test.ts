/**
 * EBATT-689 Sprint 5 (SPEC T1–T6, plan §15.5 T1–T7): the POST /api/v1/offers route.
 *
 * The real handler runs over a real-SQLite D1 (createRegistryDb) and the real offer writer; only
 * `authenticateRequest` is mocked, so the 401 gate, the pure C2/owner-admin guard, the body
 * validation and createOffer's A6 in-statement re-check are the production code paths. The two
 * 0086 DDLs are applied here because the harness creates neither table (plan §15.2 D-37), and the
 * actor rows (owner membership + active C2 grant) are real, or every "successful" write silently
 * no-ops and createOffer throws (a false red).
 *
 * Proves: T1 anonymous 401; T2 guard precedes the body parse; T3/T3b validation (including the
 * EBATT-805 required terms); T4 an invisible id is 404; T5/T5b/T5c the 201 write path (reuse by id,
 * search-before-create, pending create); T6 the envelope; T7 the A6 denial fails closed at the route
 * (500, no row).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { TenantConfig } from "@/lib/api/tenant";
import type { AuthContext } from "@/lib/api/auth-middleware";
import type { ActorContext } from "@/lib/orgs/actor-context";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { POST } from "@/app/api/v1/offers/route";
import { createRegistryDb } from "./sqlite-harness";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;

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

/** D-37: the harness creates neither table, so 0086's own DDL is applied here. */
const MEMBERSHIPS_DDL = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE memberships (");
const GRANTS_DDL = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE capability_grants (");

const CF_KEY = Symbol.for("__cloudflare-context__");
const originalCf = (globalThis as Record<symbol, unknown>)[CF_KEY];

const TENANT: TenantConfig = {
  id: "ebatt", name: "eBatt", domain: "ebatt.ai", displayName: "eBatt.ai",
  fromEmail: "no-reply@ebatt.ai", replyToEmail: "support@ebatt.ai",
  corsOrigin: "https://ebatt.ai", cookieDomain: ".ebatt.ai",
  stripeProductPrefix: "ebatt", sourceSite: "ebatt",
};
const BASE_AUTH: AuthContext = {
  authMethod: "session", userId: "u-owner", email: "owner@example.test", tenantId: "ebatt",
  role: "user", rateLimitTier: "free",
};
const actor = (
  orgId: string | null,
  orgName: string | null,
  membershipRole: ActorContext["membershipRole"],
  capabilities: ActorContext["capabilities"],
): ActorContext => ({
  org: orgId ? { id: orgId, slug: orgId.replace(/_/g, "-"), kind: "business", name: orgName ?? orgId } : null,
  membershipRole,
  projectAccess: membershipRole ? "all" : null,
  canSeeCost: false,
  capabilities,
  isOperatorStaff: false,
});
const PB_OWNER = { success: true as const, context: { ...BASE_AUTH, actor: actor("org_kereru", "Kereru Power", "owner", ["C2"]) }, tenant: TENANT };
const PB_MEMBER = { success: true as const, context: { ...BASE_AUTH, actor: actor("org_kereru", "Kereru Power", "member", ["C2"]) }, tenant: TENANT };
const ORG_X_NO_CAP = { success: true as const, context: { ...BASE_AUTH, actor: actor("org_x", "Org X", "owner", []) }, tenant: TENANT };
const NO_ORG = { success: true as const, context: { ...BASE_AUTH, actor: actor(null, null, null, []) }, tenant: TENANT };
const ANON = { success: false as const, error: "Authentication required", status: 401 as const };

let db: SqliteDb;
let d1: D1Database;
let issued: string[];

const rows = (query: string): Row[] => db.prepare(query).all().map((row) => ({ ...row }));
const count = (query: string): number => Number(rows(query)[0]?.n);
const offers = (): number => count("SELECT COUNT(*) AS n FROM offers");

function req(body: unknown, raw?: string): NextRequest {
  return new NextRequest("http://localhost/api/v1/offers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ?? JSON.stringify(body),
  });
}
const json = async (res: Response): Promise<any> => res.json();

const ELTEK_BODY = {
  product: { id: "prd_post_pub" },
  priceMinor: 123450,
  currency: "AUD",
  stockQty: 12,
  stockAsOf: "2026-11-13T00:00:00Z",
  incoterm: "FOB",
  originCountry: "CN",
};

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
    ('u-owner', 'org_kereru', 'owner', 'all', 0, 'backfill'),
    ('u-member', 'org_kereru', 'member', 'own', 0, 'backfill');`);
  db.exec(`INSERT INTO capability_grants (org_id, capability, status, granted_by) VALUES
    ('org_kereru', 'C2', 'active', 'test');`);
  db.exec(`INSERT INTO brands (id, name) VALUES ('brd_eltek', 'Eltek');`);
  db.exec(`INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table,
      spec_id, visibility, owner_org_id, trust_tier, status) VALUES
    ('prd_post_pub', 'brd_eltek', '241122.125', '241122125', 'rectifier_module', 'Post public',
      'power_components', 'pc-1', 'public', NULL, 'T1', 'active'),
    ('prd_post_priv', 'brd_eltek', 'X-1', 'x1', 'rectifier_module', 'Org X private',
      'power_components', 'pc-2', 'org_private', 'org_x', 'T1', 'active');`);
  (globalThis as Record<symbol, unknown>)[CF_KEY] = { env: { DB: d1 } };
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  (globalThis as Record<symbol, unknown>)[CF_KEY] = originalCf;
  db.close();
});

describe("POST /api/v1/offers (T1–T7)", () => {
  it("T1: anonymous is a 401 and writes nothing", async () => {
    mockAuth.mockResolvedValue(ANON);
    const before = offers();
    const res = await POST(req(ELTEK_BODY));
    const body = await json(res);
    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authentication_error");
    expect(offers()).toBe(before);
  });

  it("T2: no C2, a member role and no acting org are 403 before the body is parsed", async () => {
    const cases = [
      { auth: ORG_X_NO_CAP, message: /C2/ },
      { auth: PB_MEMBER, message: /owner or admin/ },
      { auth: NO_ORG, message: /no acting organisation/i },
    ];
    for (const { auth, message } of cases) {
      mockAuth.mockResolvedValue(auth);
      const res = await POST(req(null, "{"));
      const body = await json(res);
      expect(res.status).toBe(403);
      expect(body.error.type).toBe("authorization_error");
      expect(body.error.message).toMatch(message);
    }
    expect(offers()).toBe(0);
  });

  it("T3: an unparseable body, an out-of-vocabulary currency and stockQty without stockAsOf are 400", async () => {
    mockAuth.mockResolvedValue(PB_OWNER);
    const malformed = await POST(req(null, "{"));
    expect(malformed.status).toBe(400);
    expect((await json(malformed)).error.type).toBe("validation_error");

    const badCurrency = await POST(req({ product: { id: "prd_post_pub" }, currency: "XYZ", incoterm: "FOB", originCountry: "CN" }));
    expect(badCurrency.status).toBe(400);
    const badCurrencyBody = await json(badCurrency);
    expect(badCurrencyBody.error.type).toBe("validation_error");
    expect(badCurrencyBody.error.details.issues.length).toBeGreaterThan(0);
    expect(badCurrencyBody.error.details.issues[0]).toHaveProperty("path");

    const stockNoDate = await POST(req({
      product: { id: "prd_post_pub" }, currency: "AUD", stockQty: 3, incoterm: "FOB", originCountry: "CN",
    }));
    expect(stockNoDate.status).toBe(400);
    const stockBody = await json(stockNoDate);
    expect(stockBody.error.type).toBe("validation_error");
    expect(stockBody.error.details.issues.some((i: { path: string }) => i.path === "stockAsOf")).toBe(true);
    expect(offers()).toBe(0);
  });

  it("T3b (EBATT-805): a missing incoterm, a lower-case origin and an unknown term are 400 with no row", async () => {
    mockAuth.mockResolvedValue(PB_OWNER);
    const { incoterm: _term, ...noIncoterm } = ELTEK_BODY;
    for (const body of [noIncoterm, { ...ELTEK_BODY, originCountry: "cn" }, { ...ELTEK_BODY, incoterm: "XYZ" }]) {
      const res = await POST(req(body));
      const payload = await json(res);
      expect(res.status).toBe(400);
      expect(payload.error.type).toBe("validation_error");
    }
    expect(offers()).toBe(0);
  });

  it("T4: another org's private product id is a 404 and writes nothing", async () => {
    mockAuth.mockResolvedValue(PB_OWNER);
    const res = await POST(req({ product: { id: "prd_post_priv" }, currency: "AUD", incoterm: "FOB", originCountry: "CN" }));
    const body = await json(res);
    expect(res.status).toBe(404);
    expect(body.success).toBe(false);
    expect(body.error.message).toBe("Product not found");
    expect(offers()).toBe(0);
  });

  it("T5: 201 with the stored offer when a visible product id is reused", async () => {
    mockAuth.mockResolvedValue(PB_OWNER);
    const res = await POST(req(ELTEK_BODY));
    const body = await json(res);
    expect(res.status).toBe(201);
    expect(body.metadata.standard).toBe("EBATT-689");
    expect(body.result.productCreated).toBe(false);
    expect(body.result.product.id).toBe("prd_post_pub");
    expect(body.result.offer.org_id).toBe("org_kereru");
    expect(body.result.offer.status).toBe("active");
    expect(body.result.offer.source).toBe("manual");
    expect(body.result.offer.price_minor).toBe(123450);
    expect(Number.isInteger(body.result.offer.price_minor)).toBe(true);
    expect(body.result.offer.stock_qty).toBe(12);
    expect(body.result.offer.stock_as_of).toBe("2026-11-13T00:00:00Z");
    expect(body.result.offer.incoterm).toBe("FOB");
    expect(body.result.offer.origin_country).toBe("CN");
    expect(body.result.offer.incoterm_label).toBe("FOB");
    expect(body.result.offer.origin_country_label).toBe("CN");
    expect(offers()).toBe(1);
    expect(issued.some((sql) => /INSERT INTO (products|brands)/i.test(sql))).toBe(false);
    const stored = rows(`SELECT * FROM offers WHERE id = '${body.result.offer.id}'`)[0] ?? {};
    expect(body.result.offer).toEqual(
      expect.objectContaining({
        id: stored.id, org_id: stored.org_id, product_id: stored.product_id,
        own_sku: stored.own_sku, price_minor: stored.price_minor, currency: stored.currency,
        price_basis: stored.price_basis, moq: stored.moq, lead_time_days: stored.lead_time_days,
        stock_qty: stored.stock_qty, stock_as_of: stored.stock_as_of, visibility: stored.visibility,
        status: stored.status, source: stored.source,
        incoterm: stored.incoterm, origin_country: stored.origin_country,
      }),
    );
  });

  it("T5b: search-before-create reuses the product on normalised brand and model", async () => {
    mockAuth.mockResolvedValue(PB_OWNER);
    const res = await POST(req({
      product: { brand: " eltek ", modelNumber: "241122 125", category: "rectifier_module", name: "x" },
      currency: "AUD", incoterm: "FOB", originCountry: "CN",
    }));
    const body = await json(res);
    expect(res.status).toBe(201);
    expect(body.result.productCreated).toBe(false);
    expect(body.result.product.id).toBe("prd_post_pub");
    expect(count("SELECT COUNT(*) AS n FROM products")).toBe(2);
  });

  it("T5c: an unmatched brand/model creates a pending brand and an org_private T0 product", async () => {
    mockAuth.mockResolvedValue(PB_OWNER);
    const res = await POST(req({
      product: { brand: "Route Fixture Brand", modelNumber: "RT-UNKNOWN-1", category: "inverter", name: "Route unknown" },
      currency: "AUD", incoterm: "FOB", originCountry: "CN",
    }));
    const body = await json(res);
    expect(res.status).toBe(201);
    expect(body.result.productCreated).toBe(true);
    expect(body.result.product.status).toBe("pending");
    const product = rows(`SELECT * FROM products WHERE id = '${body.result.product.id}'`)[0] ?? {};
    expect(product.visibility).toBe("org_private");
    expect(product.owner_org_id).toBe("org_kereru");
    expect(product.trust_tier).toBe("T0");
    expect(product.spec_table).toBeNull();
    expect(product.status).toBe("pending");
    expect(count("SELECT COUNT(*) AS n FROM brands WHERE id = 'brd_n_routefixturebrand'")).toBe(1);
  });

  it("T6: the success envelope is the shipped shape, not problem+json", async () => {
    mockAuth.mockResolvedValue(PB_OWNER);
    const res = await POST(req(ELTEK_BODY));
    const body = await json(res);
    expect(body.success).toBe(true);
    expect(typeof body.result).toBe("object");
    expect(body.metadata.standard).toBe("EBATT-689");
    expect(typeof body.metadata.requestId).toBe("string");
    expect(body.metadata.requestId.length).toBeGreaterThan(0);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("content-type")).not.toContain("application/problem+json");
  });

  it("T7: a demoted caller fails closed at the route (500) and writes nothing", async () => {
    mockAuth.mockResolvedValue(PB_OWNER);
    db.exec(`DELETE FROM memberships WHERE user_id = 'u-owner' AND org_id = 'org_kereru';`);
    const res = await POST(req(ELTEK_BODY));
    const body = await json(res);
    expect(res.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("internal_error");
    expect(offers()).toBe(0);
  });
});

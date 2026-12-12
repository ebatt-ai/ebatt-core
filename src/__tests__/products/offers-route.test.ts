/**
 * EBATT-689 Sprint 3 (SPEC §5 Sprint 3 R1–R2, plan §4.2/§13.4): the product offers read route.
 *
 * The real handler runs over a real-SQLite D1 (createRegistryDb) and the real offer read module;
 * only `authenticateRequest` is mocked, so the 401 gate, the id parse and the org-scoped query are
 * the production code paths. 0040's `vendor_listings` table is created before seeding because
 * PRODUCT_OFFERS_SQL names it in its listing re-check and SQLite resolves tables at prepare time
 * (plan §13.2 D-20).
 *
 * Proves: R1 (401 before the query; 400 bad id; 404 absent/invisible; 200 with the offers a
 * non-member may see) and R2 (no REAL price is ever returned).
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
import { GET } from "@/app/api/v1/products/[id]/offers/route";
import { createRegistryDb } from "./sqlite-harness";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;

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

const CF_KEY = Symbol.for("__cloudflare-context__");
const originalCf = (globalThis as Record<symbol, unknown>)[CF_KEY];

const TENANT: TenantConfig = {
  id: "ebatt", name: "eBatt", domain: "ebatt.ai", displayName: "eBatt.ai",
  fromEmail: "no-reply@ebatt.ai", replyToEmail: "support@ebatt.ai",
  corsOrigin: "https://ebatt.ai", cookieDomain: ".ebatt.ai",
  stripeProductPrefix: "ebatt", sourceSite: "ebatt",
};
const BASE_AUTH: AuthContext = {
  authMethod: "session", userId: "usr_1", email: "user@example.test", tenantId: "ebatt",
  role: "user", rateLimitTier: "free",
};
const actorFor = (id: string, name: string): ActorContext => ({
  org: { id, slug: id.replace(/_/g, "-"), kind: "business", name },
  membershipRole: "member", projectAccess: "own", canSeeCost: false, capabilities: [], isOperatorStaff: false,
});
const SESSION_X = { success: true as const, context: { ...BASE_AUTH, actor: actorFor("org_x", "Org X") }, tenant: TENANT };
const SESSION_PB = {
  success: true as const,
  context: { ...BASE_AUTH, actor: actorFor("org_kereru", "Kereru Power") },
  tenant: TENANT,
};
const ANON = { success: false as const, error: "Authentication required", status: 401 as const };

let db: SqliteDb;
let d1: D1Database;

function offersReq(id: string): NextRequest {
  return new NextRequest(`http://localhost/api/v1/products/${encodeURIComponent(id)}/offers`);
}
const offersParams = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });
const body = async (res: Response): Promise<any> => res.json();

beforeEach(() => {
  const created = createRegistryDb();
  db = created.db;
  d1 = created.d1;
  db.exec(VENDOR_LISTINGS_DDL);
  db.exec(`INSERT INTO products (id, category, name, visibility, owner_org_id, trust_tier, status) VALUES
    ('prd_offers_public', 'inverter', 'Public product', 'public', NULL, 'T1', 'active'),
    ('prd_offers_private', 'inverter', 'PB private product', 'org_private', 'org_kereru', 'T1', 'active');`);
  db.exec(`INSERT INTO offers (id, org_id, product_id, price_minor, currency, price_basis, moq,
      stock_qty, stock_as_of, visibility, status, source, incoterm, origin_country) VALUES
    ('ofr_route_public', 'org_kereru', 'prd_offers_public', 123450, 'AUD', 'unit', 1, 12,
      '2026-11-13T00:00:00Z', 'public', 'active', 'manual', 'CIF', 'CN'),
    ('ofr_route_onreq', 'org_kereru', 'prd_offers_public', 900, 'AUD', 'unit', 1, NULL, NULL,
      'on_request', 'active', 'manual', NULL, NULL),
    ('ofr_route_pending', 'org_kereru', 'prd_offers_public', 100, 'AUD', 'unit', 1, NULL, NULL,
      'public', 'pending', 'manual', NULL, NULL);`);
  (globalThis as Record<symbol, unknown>)[CF_KEY] = { env: { DB: d1 } };
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  (globalThis as Record<symbol, unknown>)[CF_KEY] = originalCf;
  db.close();
});

describe("GET /api/v1/products/:id/offers (R1, R2)", () => {
  it("R1: anonymous is a 401 with no offers, before any query", async () => {
    mockAuth.mockResolvedValue(ANON);
    const res = await GET(offersReq("prd_offers_public"), offersParams("prd_offers_public"));
    const json = await body(res);
    expect(res.status).toBe(401);
    expect(json.success).toBe(false);
    expect(json.error.type).toBe("authentication_error");
    expect(JSON.stringify(json)).not.toContain("ofr_route_public");
  });

  it("R1: a malformed id is a 400 after auth, with no query", async () => {
    mockAuth.mockResolvedValue(SESSION_X);
    const res = await GET(offersReq("bad id!"), offersParams("bad id!"));
    const json = await body(res);
    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(json.error.type).toBe("validation_error");
    expect(json.error.message).toBe("Invalid product ID");
  });

  it("R1: another org's private product is a 404 JSON envelope, and an absent id is too", async () => {
    mockAuth.mockResolvedValue(SESSION_X);
    for (const id of ["prd_offers_private", "prd_nope"]) {
      const res = await GET(offersReq(id), offersParams(id));
      const json = await body(res);
      expect(res.status, id).toBe(404);
      expect(json.success, id).toBe(false);
      expect(json.error.type, id).toBe("validation_error");
      expect(json.error.message, id).toBe("Product not found");
      expect(JSON.stringify(json)).not.toContain("ofr_route_");
    }
  });

  it("R1: a visible product returns the offers a non-member may see", async () => {
    mockAuth.mockResolvedValue(SESSION_X);
    const res = await GET(offersReq("prd_offers_public"), offersParams("prd_offers_public"));
    const json = await body(res);
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.metadata.standard).toBe("EBATT-689");
    expect(json.result.product.id).toBe("prd_offers_public");
    expect(json.result.offers.map((offer: { id: string }) => offer.id)).toEqual([
      "ofr_route_onreq", "ofr_route_public",
    ]);
    const onRequest = json.result.offers.find((offer: { id: string }) => offer.id === "ofr_route_onreq");
    const publicOffer = json.result.offers.find((offer: { id: string }) => offer.id === "ofr_route_public");
    expect(onRequest.price_minor).toBeNull();
    expect(publicOffer.price_minor).toBe(123450);
    expect(publicOffer.stock_qty).toBe(12);
    expect(publicOffer.stock_as_of).toBe("2026-11-13T00:00:00Z");
    expect(publicOffer.org_name).toBe("Kereru Power");
    expect(publicOffer).toMatchObject({
      incoterm: "CIF", origin_country: "CN", incoterm_label: "CIF", origin_country_label: "CN",
    });
    expect(onRequest).toMatchObject({
      incoterm: null, origin_country: null, incoterm_label: "FOB (assumed)", origin_country_label: "unknown",
    });
  });

  it("R1: the viewer is the acting org, so the owner sees its own pending offer", async () => {
    mockAuth.mockResolvedValue(SESSION_PB);
    const res = await GET(offersReq("prd_offers_public"), offersParams("prd_offers_public"));
    const json = await body(res);
    expect(res.status).toBe(200);
    expect(json.result.offers.map((offer: { id: string }) => offer.id)).toEqual([
      "ofr_route_onreq", "ofr_route_pending", "ofr_route_public",
    ]);
    expect(mockAuth).toHaveBeenCalledTimes(1);
  });

  it("R2: no returned price is a REAL; every price_minor is an integer or null", async () => {
    mockAuth.mockResolvedValue(SESSION_X);
    const res = await GET(offersReq("prd_offers_public"), offersParams("prd_offers_public"));
    const json = await body(res);
    for (const offer of json.result.offers as { id: string; price_minor: unknown }[]) {
      expect(offer.price_minor === null || Number.isInteger(offer.price_minor), offer.id).toBe(true);
    }
  });
});

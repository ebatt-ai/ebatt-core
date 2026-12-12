/**
 * EBATT-687 Sprint 3 (spec §4.6, plan §13.6–§13.7): the two product read routes.
 *
 * Real `next/server`, real `NextRequest` and the real response envelope. Auth, the two query
 * functions and the spec loader are mocked; `productViewer` stays real (that is what makes R4/R8
 * meaningful). The CF context symbol is set in `beforeEach` and restored in `afterEach`. No
 * `node:sqlite` here: the loader's SQL is proven on real SQLite in spec-loader.test.ts (S1–S8).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProductView } from "@/lib/products/types";
import type { TenantConfig } from "@/lib/api/tenant";
import type { AuthContext } from "@/lib/api/auth-middleware";
import type { ActorContext } from "@/lib/orgs/actor-context";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequestAllowAnon: vi.fn() }));
vi.mock("@/lib/products/queries", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("@/lib/products/queries");
  return { ...actual, listProducts: vi.fn(), getProductById: vi.fn() };
});
vi.mock("@/lib/products/spec-loader", () => ({ loadTypedSpec: vi.fn() }));

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { listProducts, getProductById } from "@/lib/products/queries";
import { loadTypedSpec } from "@/lib/products/spec-loader";
import { GET as listGET } from "@/app/api/v1/products/route";
import { GET as detailGET } from "@/app/api/v1/products/[id]/route";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockList = listProducts as ReturnType<typeof vi.fn>;
const mockGetOne = getProductById as ReturnType<typeof vi.fn>;
const mockLoad = loadTypedSpec as ReturnType<typeof vi.fn>;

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
const ACTOR: ActorContext = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member", projectAccess: "own", canSeeCost: false, capabilities: [], isOperatorStaff: false,
};
const ANON = { success: true as const, anon: true as const, context: { authMethod: "anon" as const, tenantId: "ebatt", anonId: "anon-1" }, tenant: TENANT };
const WITH_ORG = { success: true as const, anon: false as const, context: { ...BASE_AUTH, actor: ACTOR }, tenant: TENANT };
const NO_ORG = { success: true as const, anon: false as const, context: BASE_AUTH, tenant: TENANT };

const PRODUCT: ProductView = {
  id: "prd_pc_fixture", brand_id: null, brand_name: null, model_number: "PC-1",
  category: "rectifier_module", name: "Fixture Component", spec_table: "power_components",
  spec_id: "pc-fixture", visibility: "public", owner_org_id: null, trust_tier: "T1",
  review_status: null, data_vintage: "2026-01", source_citation: "fixture", status: "active",
};
const SPEC = { id: "pc-fixture", model_number: "PC-1", manufacturer_name: "Fixture Manufacturer" };

const listReq = (query = ""): NextRequest => new NextRequest(`http://localhost/api/v1/products${query}`);
const detailReq = (id: string): NextRequest => new NextRequest(`http://localhost/api/v1/products/${id}`);
const detailParams = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

const body = async (res: Response): Promise<any> => res.json();

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as Record<symbol, unknown>)[CF_KEY] = { env: { DB: {} } };
  mockAuth.mockResolvedValue(ANON);
  mockList.mockResolvedValue({ products: [PRODUCT], total: 1 });
  mockGetOne.mockResolvedValue(PRODUCT);
  mockLoad.mockResolvedValue(SPEC);
});

afterEach(() => {
  vi.restoreAllMocks();
  (globalThis as Record<symbol, unknown>)[CF_KEY] = originalCf;
});

describe("GET /api/v1/products", () => {
  it("R1: anonymous list returns the real envelope and the parsed filter", async () => {
    const res = await listGET(listReq("?category=rectifier_module"));
    const json = await body(res);
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.result).toEqual({ products: [PRODUCT], total: 1, limit: 100, offset: 0 });
    expect(json.metadata.standard).toBe("EBATT-687");
    expect(mockList).toHaveBeenCalledWith(expect.anything(), { authenticated: false, orgId: null }, {
      category: "rectifier_module", limit: 100, offset: 0,
    });
  });

  it("R2: no query string uses the defaults", async () => {
    const res = await listGET(listReq());
    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith(expect.anything(), { authenticated: false, orgId: null }, {
      category: undefined, limit: 100, offset: 0,
    });
  });

  it("R3: invalid query parameters are 400 with details and no query", async () => {
    for (const query of ["?category=not_a_category", "?limit=0", "?limit=201", "?limit=abc"]) {
      const res = await listGET(listReq(query));
      const json = await body(res);
      expect(res.status).toBe(400);
      expect(json.error.type).toBe("validation_error");
      expect(json.error.details.issues.length).toBeGreaterThan(0);
    }
    expect(mockList).not.toHaveBeenCalled();
  });

  it("R4: an invalid API key is a 401, never an anonymous read", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Invalid API key", status: 401 });
    const res = await listGET(listReq("?category=rectifier_module"));
    const json = await body(res);
    expect(res.status).toBe(401);
    expect(json.error.type).toBe("authentication_error");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("R5: the acting org comes from the auth result", async () => {
    mockAuth.mockResolvedValue(WITH_ORG);
    await listGET(listReq());
    expect(mockList).toHaveBeenLastCalledWith(expect.anything(), { authenticated: true, orgId: "org_kereru" }, expect.anything());

    mockAuth.mockResolvedValue(NO_ORG);
    await listGET(listReq());
    expect(mockList).toHaveBeenLastCalledWith(expect.anything(), { authenticated: true, orgId: null }, expect.anything());
  });
});

describe("GET /api/v1/products/:id", () => {
  it("R6: returns the product and its typed spec as the real envelope", async () => {
    const res = await detailGET(detailReq(PRODUCT.id), detailParams(PRODUCT.id));
    const json = await body(res);
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.result).toEqual({ product: PRODUCT, spec: SPEC });
    expect(json.metadata.standard).toBe("EBATT-687");
  });

  it("R7: an absent or invisible product is a 404 and the loader never runs", async () => {
    mockGetOne.mockResolvedValue(null);
    const res = await detailGET(detailReq("prd_missing"), detailParams("prd_missing"));
    const json = await body(res);
    expect(res.status).toBe(404);
    expect(json.error.type).toBe("validation_error");
    expect(json.error.message).toBe("Product not found");
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("R8: a malformed or over-long id is a 400 with no query", async () => {
    for (const id of ["prd/bad", "a".repeat(201)]) {
      const res = await detailGET(detailReq(id), detailParams(id));
      const json = await body(res);
      expect(res.status).toBe(400);
      expect(json.error.type).toBe("validation_error");
      expect(json.error.message).toBe("Invalid product ID");
    }
    expect(mockGetOne).not.toHaveBeenCalled();
  });

  it("R9: a deleted typed row is 200 with spec: null", async () => {
    mockLoad.mockResolvedValue(null);
    const res = await detailGET(detailReq(PRODUCT.id), detailParams(PRODUCT.id));
    const json = await body(res);
    expect(res.status).toBe(200);
    expect(json.result).toEqual({ product: PRODUCT, spec: null });
  });

  it("R10: the detail route passes the same viewer shape as the list route", async () => {
    mockAuth.mockResolvedValue(WITH_ORG);
    await detailGET(detailReq(PRODUCT.id), detailParams(PRODUCT.id));
    expect(mockGetOne).toHaveBeenCalledWith(expect.anything(), { authenticated: true, orgId: "org_kereru" }, PRODUCT.id);
  });
});

describe("shared route behaviour", () => {
  it("R11: a missing DB is a 503 on both routes before auth or query", async () => {
    (globalThis as Record<symbol, unknown>)[CF_KEY] = { env: {} };
    const listRes = await listGET(listReq());
    const detailRes = await detailGET(detailReq(PRODUCT.id), detailParams(PRODUCT.id));
    for (const res of [listRes, detailRes]) {
      expect(res.status).toBe(503);
      const json = await body(res);
      expect(json.error.type).toBe("internal_error");
    }
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockList).not.toHaveBeenCalled();
    expect(mockGetOne).not.toHaveBeenCalled();
  });

  it("R12: a thrown query error is a 500 with the route's event name", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mockList.mockRejectedValue(new Error("boom"));
    const listRes = await listGET(listReq());
    expect(listRes.status).toBe(500);
    expect((await body(listRes)).error.type).toBe("internal_error");
    expect(JSON.parse(String(error.mock.calls[0][0])).event).toBe("products_list_error");

    error.mockClear();
    mockGetOne.mockRejectedValue(new Error("boom"));
    const detailRes = await detailGET(detailReq(PRODUCT.id), detailParams(PRODUCT.id));
    expect(detailRes.status).toBe(500);
    expect((await body(detailRes)).error.type).toBe("internal_error");
    expect(JSON.parse(String(error.mock.calls[0][0])).event).toBe("product_detail_error");
  });

  it("R13: responses are no-store and neither route reads the Host", async () => {
    const listRes = await listGET(listReq());
    const detailRes = await detailGET(detailReq(PRODUCT.id), detailParams(PRODUCT.id));
    for (const res of [listRes, detailRes]) {
      expect(res.headers.get("Cache-Control")).toContain("no-store");
    }
    for (const file of ["src/app/api/v1/products/route.ts", "src/app/api/v1/products/[id]/route.ts"]) {
      const source = readFileSync(join(process.cwd(), file), "utf-8");
      expect(source).not.toMatch(/\bresolveTenant\s*\(/);
      expect(source).not.toMatch(/headers\.get\(\s*["']host["']\s*\)/i);
    }
  });
});

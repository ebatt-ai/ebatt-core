/**
 * EBATT-316 Sprint 2 — tests for
 * GET/PUT /api/v1/admin/atlas/products/[productId]/curation.
 *
 * Mocks auth + the EBATT-315 curation query layer, but exercises the REAL
 * deriveReadiness (promotion-readiness.ts, Sprint 1) so readiness assertions are
 * meaningful. Covers the full chain matrix (503/401/403/400/404), the PUT happy
 * path, and a GET on an uncurated product. Case 4 pins Zod-before-404 ordering.
 * Harness convention copied from src/__tests__/atlas/decision-route.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

/** The neutral ActorContext shape built in src/__tests__/authorization.test.ts:20-28. */
const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetAtlasProduct = vi.fn();
const mockGetCuration = vi.fn();
const mockUpsertCuration = vi.fn();
const mockGetProductDischargeRates = vi.fn();
vi.mock("@/lib/atlas/curation-queries", () => ({
  getAtlasProduct: (...args: unknown[]) => mockGetAtlasProduct(...args),
  getCuration: (...args: unknown[]) => mockGetCuration(...args),
  upsertCuration: (...args: unknown[]) => mockUpsertCuration(...args),
  getProductDischargeRates: (...args: unknown[]) =>
    mockGetProductDischargeRates(...args),
}));

const mockDb = {};
const PRODUCT_ID = "prod-abc123";

function authSuccess(role: string, userId = "admin-7") {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: "admin@example.com",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      actor: OPERATOR_ACTOR,
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function atlasProduct(overrides: Record<string, unknown> = {}) {
  return {
    chemistry: "vrla",
    model_number: "OPzS-200",
    voltage_nominal: null,
    capacity_ah: null,
    ...overrides,
  };
}

/** A CurationRow that makes deriveReadiness report specs_complete + confirmed. */
function fullCuration() {
  return {
    atlas_product_id: PRODUCT_ID,
    cell_count: 6,
    length_mm: 200,
    width_mm: 100,
    height_mm: 150,
    corrected_nominal_voltage: 12,
    corrected_capacity_ah: 100,
    chemistry_mapped: "VRLA",
    chemistry_confirmed: true,
    updated_by: "admin-7",
    updated_at: "2026-07-16T00:00:00Z",
  };
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

async function callCuration(
  method: "GET" | "PUT",
  productId: string,
  body?: unknown,
): Promise<Response> {
  const mod = await import(
    "@/app/api/v1/admin/atlas/products/[productId]/curation/route"
  );
  const req = new NextRequest(
    `https://ebatt.ai/api/v1/admin/atlas/products/${productId}/curation`,
    {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    },
  );
  const handler = method === "GET" ? mod.GET : mod.PUT;
  return handler(req, { params: Promise.resolve({ productId }) });
}

describe("GET/PUT /api/v1/admin/atlas/products/[productId]/curation", () => {
  it("should 503 when the cloudflare-context env has no DB", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];
    const res = await callCuration("GET", PRODUCT_ID);
    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("should 401 for an unauthenticated caller", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      status: 401,
      error: "Authentication required",
    });
    const res = await callCuration("GET", PRODUCT_ID);
    expect(res.status).toBe(401);
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
  });

  it("should 403 for an admin (non-super) role", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const res = await callCuration("GET", PRODUCT_ID);
    expect(res.status).toBe(403);
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
    expect(mockUpsertCuration).not.toHaveBeenCalled();
  });

  it("should 403 for a super_admin outside the operator organisation", async () => {
    const base = authSuccess("super_admin", "admin-7");
    mockAuth.mockResolvedValue({
      ...base,
      context: { ...base.context, actor: { ...OPERATOR_ACTOR, isOperatorStaff: false } },
    });
    const res = await callCuration("GET", PRODUCT_ID);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
    expect(mockUpsertCuration).not.toHaveBeenCalled();
  });

  it("should 400 on a PUT with a float length_mm and not look up the product", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    const res = await callCuration("PUT", PRODUCT_ID, {
      length_mm: 123.5,
      chemistry_confirmed: true,
    });
    expect(res.status).toBe(400);
    // Zod-before-404 ordering: neither the lookup nor the write runs.
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
    expect(mockUpsertCuration).not.toHaveBeenCalled();
  });

  it("should 404 for an unknown product on GET and PUT without writing", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetAtlasProduct.mockResolvedValue(null);

    const getRes = await callCuration("GET", PRODUCT_ID);
    expect(getRes.status).toBe(404);

    const putRes = await callCuration("PUT", PRODUCT_ID, {
      cell_count: 6,
      chemistry_confirmed: true,
    });
    expect(putRes.status).toBe(404);
    expect(mockUpsertCuration).not.toHaveBeenCalled();
  });

  it("should upsert and return readiness with specs_complete + confirmed", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "admin-7"));
    mockGetAtlasProduct.mockResolvedValue(atlasProduct());
    mockGetCuration.mockResolvedValue(fullCuration());
    mockGetProductDischargeRates.mockResolvedValue([]);
    mockUpsertCuration.mockResolvedValue(undefined);

    const body = {
      cell_count: 6,
      length_mm: 200,
      width_mm: 100,
      height_mm: 150,
      corrected_nominal_voltage: 12,
      corrected_capacity_ah: 100,
      chemistry_mapped: "VRLA",
      chemistry_confirmed: true,
    };
    const res = await callCuration("PUT", PRODUCT_ID, body);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.readiness.specs_complete).toBe(true);
    expect(data.result.readiness.chemistry_status).toBe("confirmed");
    expect(data.result.readiness.chemistry_mapped).toBe("VRLA");
    expect(mockUpsertCuration).toHaveBeenCalledWith(
      mockDb,
      PRODUCT_ID,
      expect.objectContaining({ cell_count: 6, chemistry_confirmed: true }),
      "admin-7",
    );
  });

  it("should GET null curation with all six missing_fields for an uncurated product", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetAtlasProduct.mockResolvedValue(atlasProduct());
    mockGetCuration.mockResolvedValue(null);
    mockGetProductDischargeRates.mockResolvedValue([]);

    const res = await callCuration("GET", PRODUCT_ID);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.result.curation).toBeNull();
    expect(data.result.readiness.missing_fields).toEqual([
      "nominal_voltage",
      "nominal_capacity_ah",
      "cell_count",
      "length_mm",
      "width_mm",
      "height_mm",
    ]);
    expect(data.result.readiness.discharge_row_count).toBe(0);
    expect(mockUpsertCuration).not.toHaveBeenCalled();
  });
});

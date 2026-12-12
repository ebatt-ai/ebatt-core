/**
 * EBATT-316 Sprint 3 — tests for
 * GET/PUT /api/v1/admin/atlas/products/[productId]/discharge-rates.
 *
 * Mocks auth + the EBATT-315 curation query layer (getAtlasProduct,
 * getProductDischargeRates, replaceProductDischargeRates). Covers the full chain
 * matrix (503/401/403/400/404), the route-level duplicate-tuple 400 (the one
 * novel piece of this sprint), replace semantics, and deterministic GET order.
 * Harness convention copied from src/__tests__/atlas/curation-route.test.ts.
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
const mockGetProductDischargeRates = vi.fn();
const mockReplaceProductDischargeRates = vi.fn();
const mockGetCuration = vi.fn();
// A vi.mock factory REPLACES the whole module, so every function the route (or
// anything it imports) pulls from here must be listed. getCuration is reached via
// curated-rate-guards.ts (EBATT-408 Sprint 6); omitting it makes the guard call
// undefined and every case past the 404 returns 500 instead of its real status.
vi.mock("@/lib/atlas/curation-queries", () => ({
  getAtlasProduct: (...args: unknown[]) => mockGetAtlasProduct(...args),
  getProductDischargeRates: (...args: unknown[]) =>
    mockGetProductDischargeRates(...args),
  replaceProductDischargeRates: (...args: unknown[]) =>
    mockReplaceProductDischargeRates(...args),
  getCuration: (...args: unknown[]) => mockGetCuration(...args),
}));

const mockDb = {};
const PRODUCT_ID = "prod-abc123";
/** The stock Atlas product these cases look up; "vrla" maps to VRLA [1.60, 2.00]. */
const VRLA_PRODUCT = {
  chemistry: "vrla",
  model_number: "OPzS-200",
  voltage_nominal: null,
  capacity_ah: null,
};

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

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
  // Un-curated by default, so the EBATT-408 chemistry gate falls through to
  // CHEMISTRY_DEFAULT_MAP (the pre-Sprint-6 cases all use a "vrla" product).
  mockGetCuration.mockResolvedValue(null);
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

async function callRoute(
  method: "GET" | "PUT",
  productId: string,
  body?: unknown,
): Promise<Response> {
  const mod = await import(
    "@/app/api/v1/admin/atlas/products/[productId]/discharge-rates/route"
  );
  const req = new NextRequest(
    `https://ebatt.ai/api/v1/admin/atlas/products/${productId}/discharge-rates`,
    {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    },
  );
  const handler = method === "GET" ? mod.GET : mod.PUT;
  return handler(req, { params: Promise.resolve({ productId }) });
}

describe("GET/PUT /api/v1/admin/atlas/products/[productId]/discharge-rates", () => {
  it("should 503 when the cloudflare-context env has no DB", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];
    const res = await callRoute("GET", PRODUCT_ID);
    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("should 401 for an unauthenticated caller without looking up the product", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      status: 401,
      error: "Authentication required",
    });
    const res = await callRoute("GET", PRODUCT_ID);
    expect(res.status).toBe(401);
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
  });

  it("should 403 for an admin (non-super) role on GET and PUT", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));

    const getRes = await callRoute("GET", PRODUCT_ID);
    expect(getRes.status).toBe(403);

    const putRes = await callRoute("PUT", PRODUCT_ID, { rates: [] });
    expect(putRes.status).toBe(403);
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("should 403 for a super_admin outside the operator organisation on PUT without writing", async () => {
    const base = authSuccess("super_admin", "admin-7");
    mockAuth.mockResolvedValue({
      ...base,
      context: { ...base.context, actor: { ...OPERATOR_ACTOR, isOperatorStaff: false } },
    });
    const res = await callRoute("PUT", PRODUCT_ID, {
      rates: [{ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 10 }],
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("should 400 on a PUT with more than 200 rows and not look up the product", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    const rates = Array.from({ length: 201 }, (_, i) => ({
      end_voltage_vpc: 1.75,
      duration_minutes: i + 1,
      amps: 10,
    }));
    const res = await callRoute("PUT", PRODUCT_ID, { rates });
    expect(res.status).toBe(400);
    // Zod-before-404 ordering: neither the lookup nor the write runs.
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("should 400 on a PUT with a non-positive amps and not write", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    const res = await callRoute("PUT", PRODUCT_ID, {
      rates: [{ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 0 }],
    });
    expect(res.status).toBe(400);
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("should 400 on duplicate (end_voltage_vpc, duration_minutes) tuples, amps excluded from the key", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    // Same voltage+duration, DIFFERENT amps → still a composite-PK conflict.
    const res = await callRoute("PUT", PRODUCT_ID, {
      rates: [
        { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 10 },
        { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 20 },
      ],
    });
    // A validation 400, NOT the 500 the composite-PK batch would raise.
    expect(res.status).toBe(400);
    // Guarded before both the 404 lookup and the DB batch.
    expect(mockGetAtlasProduct).not.toHaveBeenCalled();
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("should 404 for an unknown product on GET and PUT without writing", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetAtlasProduct.mockResolvedValue(null);

    const getRes = await callRoute("GET", PRODUCT_ID);
    expect(getRes.status).toBe(404);

    const putRes = await callRoute("PUT", PRODUCT_ID, {
      rates: [{ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 10 }],
    });
    expect(putRes.status).toBe(404);
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("should replace the whole set with exactly the PUT rows and return them", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "admin-7"));
    mockGetAtlasProduct.mockResolvedValue(VRLA_PRODUCT);
    const newRates = [
      { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 10 },
      { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 8 },
    ];
    mockReplaceProductDischargeRates.mockResolvedValue(undefined);
    // Re-read after write returns the persisted (replaced) set.
    mockGetProductDischargeRates.mockResolvedValue(newRates);

    const res = await callRoute("PUT", PRODUCT_ID, { rates: newRates });
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.rates).toEqual(newRates);
    // Replace contract: called with exactly the new set and the caller's userId.
    expect(mockReplaceProductDischargeRates).toHaveBeenCalledWith(
      mockDb,
      PRODUCT_ID,
      newRates,
      "admin-7",
    );
  });

  it("should GET the rows in the query's (end_voltage_vpc, duration_minutes) order without re-sorting", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetAtlasProduct.mockResolvedValue(VRLA_PRODUCT);
    const ordered = [
      { end_voltage_vpc: 1.7, duration_minutes: 30, amps: 20 },
      { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 10 },
      { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 8 },
    ];
    mockGetProductDischargeRates.mockResolvedValue(ordered);

    const res = await callRoute("GET", PRODUCT_ID);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.result.rates).toEqual(ordered);
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("should 500 with the internal_error envelope when the GET re-read rejects", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetAtlasProduct.mockResolvedValue(VRLA_PRODUCT);
    // The re-read rejects — must be caught by the handler try/catch (return await),
    // not escape as a framework 500.
    mockGetProductDischargeRates.mockRejectedValue(new Error("D1 read failed"));

    const res = await callRoute("GET", PRODUCT_ID);
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("internal_error");
  });

  // EBATT-408 Sprint 6 — the two new PUT rejections. The 200-path cases (sentinel
  // admitted, curation override wins, unsupported chemistry skipped) live in
  // src/__tests__/discharge-ingest-guard.test.ts to keep this file under 300.
  it("should 400 a synthetic C/t series naming DR-SYN-001 and not write", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetAtlasProduct.mockResolvedValue(VRLA_PRODUCT);
    // Constant delivered Ah (100) at 4 durations — the C/t fill-in signature.
    const res = await callRoute("PUT", PRODUCT_ID, {
      rates: [
        { end_voltage_vpc: 1.75, duration_minutes: 30, amps: 200 },
        { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
        { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 50 },
        { end_voltage_vpc: 1.75, duration_minutes: 240, amps: 25 },
      ],
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("DR-SYN-001");
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("should 400 the lithium sentinel on a VRLA product, naming the chemistry", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetAtlasProduct.mockResolvedValue(VRLA_PRODUCT);
    // Zod now admits 0 (EBATT-408 §4.2); EODV_POLICY rejects it for VRLA.
    const res = await callRoute("PUT", PRODUCT_ID, {
      rates: [{ end_voltage_vpc: 0, duration_minutes: 60, amps: 10 }],
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("VRLA");
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("should 500 with the internal_error envelope when the PUT re-read rejects", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetAtlasProduct.mockResolvedValue(VRLA_PRODUCT);
    mockReplaceProductDischargeRates.mockResolvedValue(undefined);
    // Write succeeds, then the re-read rejects — the rejection must be caught.
    mockGetProductDischargeRates.mockRejectedValue(new Error("D1 read failed"));

    const res = await callRoute("PUT", PRODUCT_ID, {
      rates: [{ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 10 }],
    });
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("internal_error");
  });
});

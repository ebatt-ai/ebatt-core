/**
 * EBATT-241 Sprint 2 — tests for
 * PUT /api/v1/admin/atlas/manufacturers/[manufacturerId]/tier.
 *
 * Covers the deterministic check order: 401 unauth, 403 non-super_admin,
 * 400 invalid tier (0/5/non-int), 404 unknown-or-non-approved manufacturer,
 * 200 set, 200 clear (tier:null).
 *
 * Auth-mock + cloudflare-context-env convention copied from
 * src/__tests__/admin-routes.test.ts (the role-route test).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock the curation upsert (Sprint 1 query) so we only test the route
const mockSetManufacturerTier = vi.fn();
vi.mock("@/lib/atlas/manufacturer-curation-queries", () => ({
  setManufacturerTier: (...args: unknown[]) => mockSetManufacturerTier(...args),
}));

// Inline approved-existence SELECT — control what env.DB returns
const mockFirst = vi.fn();
const mockBind = vi.fn(() => ({ first: mockFirst }));
const mockPrepare = vi.fn(() => ({ bind: mockBind }));
const mockDb = { prepare: mockPrepare };

/** The neutral ActorContext shape built in src/__tests__/authorization.test.ts:20-28. */
const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};

function authSuccess(role: string, userId = "user-1") {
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

function authFailure(status: 401 | 403 | 429 = 401) {
  return {
    success: false,
    error: status === 401 ? "Authentication required" : "Forbidden",
    status,
  };
}

function approvedManufacturer() {
  return { manufacturer_id: "mfr-1" };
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

async function callSetTier(
  manufacturerId: string,
  body: Record<string, unknown> | string,
): Promise<Response> {
  const { PUT } = await import(
    "@/app/api/v1/admin/atlas/manufacturers/[manufacturerId]/tier/route"
  );
  const req = new NextRequest(
    `https://ebatt.ai/api/v1/admin/atlas/manufacturers/${manufacturerId}/tier`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
  );
  return PUT(req, { params: Promise.resolve({ manufacturerId }) });
}

describe("PUT /api/v1/admin/atlas/manufacturers/[manufacturerId]/tier", () => {
  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callSetTier("mfr-1", { tier: 1 });
    expect(res.status).toBe(401);
    expect(mockSetManufacturerTier).not.toHaveBeenCalled();
  });

  it("should return 403 for admin (not super_admin)", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const res = await callSetTier("mfr-1", { tier: 1 });
    expect(res.status).toBe(403);
    expect(mockSetManufacturerTier).not.toHaveBeenCalled();
  });

  it("should return 400 for out-of-range or non-integer tier", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));

    const tooLow = await callSetTier("mfr-1", { tier: 0 });
    expect(tooLow.status).toBe(400);

    const tooHigh = await callSetTier("mfr-1", { tier: 5 });
    expect(tooHigh.status).toBe(400);

    const nonInt = await callSetTier("mfr-1", { tier: 2.5 });
    expect(nonInt.status).toBe(400);

    // Zod runs before the DB lookup — no upsert, no existence check
    expect(mockSetManufacturerTier).not.toHaveBeenCalled();
    expect(mockFirst).not.toHaveBeenCalled();
  });

  it("should return 404 when manufacturer is unknown or not approved", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockFirst.mockResolvedValue(null);

    const res = await callSetTier("ghost", { tier: 1 });
    expect(res.status).toBe(404);
    expect(mockSetManufacturerTier).not.toHaveBeenCalled();
  });

  it("should return 200 and persist the tier for a super-admin request", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "admin-7"));
    mockFirst.mockResolvedValue(approvedManufacturer());
    mockSetManufacturerTier.mockResolvedValue(undefined);

    const res = await callSetTier("mfr-1", {
      tier: 1,
      rationale: "Founding allowlist",
    });
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.manufacturer_id).toBe("mfr-1");
    expect(data.result.tier).toBe(1);

    expect(mockSetManufacturerTier).toHaveBeenCalledWith(
      mockDb,
      "mfr-1",
      1,
      { setBy: "admin-7", rationale: "Founding allowlist" },
    );
  });

  it("should return 403 for a super_admin outside the operator organisation", async () => {
    const base = authSuccess("super_admin", "admin-7");
    mockAuth.mockResolvedValue({
      ...base,
      context: {
        ...base.context,
        actor: { ...OPERATOR_ACTOR, isOperatorStaff: false },
      },
    });

    const res = await callSetTier("mfr-1", { tier: 1 });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    // Guard runs before any read or write.
    expect(mockFirst).not.toHaveBeenCalled();
    expect(mockSetManufacturerTier).not.toHaveBeenCalled();
  });

  it("should return 200 and clear the tier when tier is null", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "admin-7"));
    mockFirst.mockResolvedValue(approvedManufacturer());
    mockSetManufacturerTier.mockResolvedValue(undefined);

    const res = await callSetTier("mfr-1", { tier: null });
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.result.tier).toBeNull();

    expect(mockSetManufacturerTier).toHaveBeenCalledWith(
      mockDb,
      "mfr-1",
      null,
      { setBy: "admin-7", rationale: null },
    );
  });
});

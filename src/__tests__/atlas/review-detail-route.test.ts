/**
 * EBATT-242 Sprint 2 — tests for
 * GET /api/v1/admin/atlas/review/[manufacturerId] (detail).
 *
 * Covers the deterministic check order: 403 non-super_admin, 404 unknown
 * manufacturerId, and detail-with-certs+flags for Hoppecke.
 *
 * Auth-mock + cloudflare-context-env convention copied from
 * src/__tests__/atlas/set-tier-route.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock the Sprint-1 detail query so we only test the route
const mockGetManufacturerReviewDetail = vi.fn();
vi.mock("@/lib/atlas/review-queries", () => ({
  getManufacturerReviewDetail: (...args: unknown[]) =>
    mockGetManufacturerReviewDetail(...args),
}));

const mockDb = {};

const HOPPECKE_ID = "mfr-26ec54943d0709494703d7cf";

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

function hoppeckeDetail() {
  return {
    manufacturer_id: HOPPECKE_ID,
    name: "Hoppecke",
    country: "DE",
    region: "EU",
    atlas_stage: "under_review",
    source_balance_satisfied: 1,
    manufacturer_tier: null,
    products: [
      {
        product_id: "prod-1",
        model_number: "grid|power VR L",
        chemistry: "lead_acid",
        application_type: "stationary",
        voltage_nominal: 2,
        capacity_ah: 200,
        form_factor: "block",
      },
    ],
    certificates: [
      {
        certificate_id: "cert-1",
        product_id: "prod-1",
        cert_type: "IEC 61427",
        issuer: "<UNKNOWN>",
        issued_date: "1970-01-01",
        expires_date: null,
        third_party_witnessed: 0,
        document_url: "https://example.com/cert.pdf",
      },
    ],
    flags: [
      {
        code: "placeholder_issuer",
        severity: "warn",
        message: 'Certificate cert-1 has a placeholder issuer ("<UNKNOWN>")',
        ref: "cert-1",
      },
    ],
    latest_decision: null,
    created_at: "2026-06-01T00:00:00Z",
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

async function callDetail(manufacturerId: string): Promise<Response> {
  const { GET } = await import(
    "@/app/api/v1/admin/atlas/review/[manufacturerId]/route"
  );
  const req = new NextRequest(
    `https://ebatt.ai/api/v1/admin/atlas/review/${manufacturerId}`,
    { method: "GET" },
  );
  return GET(req, { params: Promise.resolve({ manufacturerId }) });
}

describe("GET /api/v1/admin/atlas/review/[manufacturerId]", () => {
  it("should return 403 for a non-super_admin caller", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const res = await callDetail(HOPPECKE_ID);
    expect(res.status).toBe(403);
    expect(mockGetManufacturerReviewDetail).not.toHaveBeenCalled();
  });

  it("should return 403 for a super_admin outside the operator organisation", async () => {
    const base = authSuccess("super_admin", "admin-7");
    mockAuth.mockResolvedValue({
      ...base,
      context: { ...base.context, actor: { ...OPERATOR_ACTOR, isOperatorStaff: false } },
    });
    const res = await callDetail(HOPPECKE_ID);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockGetManufacturerReviewDetail).not.toHaveBeenCalled();
  });

  it("should return 404 for an unknown manufacturerId", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetManufacturerReviewDetail.mockResolvedValue(null);
    const res = await callDetail("ghost");
    expect(res.status).toBe(404);
  });

  it("should include certificates + flags on detail for Hoppecke", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "admin-7"));
    mockGetManufacturerReviewDetail.mockResolvedValue(hoppeckeDetail());

    const res = await callDetail(HOPPECKE_ID);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.manufacturer_id).toBe(HOPPECKE_ID);
    expect(data.result.certificates).toHaveLength(1);
    expect(data.result.flags[0].code).toBe("placeholder_issuer");

    expect(mockGetManufacturerReviewDetail).toHaveBeenCalledWith(
      mockDb,
      HOPPECKE_ID,
    );
  });
});

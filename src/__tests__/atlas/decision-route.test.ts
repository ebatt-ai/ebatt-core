/**
 * EBATT-242 Sprint 4 — tests for
 * POST /api/v1/admin/atlas/review/[manufacturerId]/decision.
 *
 * Mocks auth, the Sprint-1 review queries, and the promote-client so no live
 * atlas call happens in CI (planner R2). Covers the 5 spec cases:
 *   1. reject recorded, promote NOT called
 *   2. 409 on approve when source_balance=0 and override=false
 *   3. promote called + approve recorded when source_balance=1
 *   4. 403 for a non-super_admin caller
 *   5. 502 (and NO decision row) when promote fails
 *
 * Auth-mock + cloudflare-context-env convention copied from
 * src/__tests__/atlas/review-detail-route.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetManufacturerReviewDetail = vi.fn();
const mockInsertReviewDecision = vi.fn();
vi.mock("@/lib/atlas/review-queries", () => ({
  getManufacturerReviewDetail: (...args: unknown[]) =>
    mockGetManufacturerReviewDetail(...args),
  insertReviewDecision: (...args: unknown[]) =>
    mockInsertReviewDecision(...args),
}));

const mockPromoteManufacturer = vi.fn();
vi.mock("@/lib/atlas/promote-client", () => ({
  promoteManufacturer: (...args: unknown[]) => mockPromoteManufacturer(...args),
}));

/** The neutral ActorContext shape built in src/__tests__/authorization.test.ts:20-28. */
const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};

const mockDb = {};
const HOPPECKE_ID = "mfr-26ec54943d0709494703d7cf";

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

function detail(sourceBalance: number) {
  return {
    manufacturer_id: HOPPECKE_ID,
    name: "Hoppecke",
    country: "DE",
    region: "EU",
    atlas_stage: "under_review",
    source_balance_satisfied: sourceBalance,
    manufacturer_tier: null,
    products: [],
    certificates: [],
    flags: [],
    latest_decision: null,
    created_at: "2026-06-01T00:00:00Z",
  };
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = {
    env: {
      DB: mockDb,
      ATLAS_API_BASE_URL: "https://atlas.ethospower.ai",
      ATLAS_ADMIN_TOKEN: "tok",
    },
  };
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

async function callDecision(
  manufacturerId: string,
  body: unknown,
): Promise<Response> {
  const { POST } = await import(
    "@/app/api/v1/admin/atlas/review/[manufacturerId]/decision/route"
  );
  const req = new NextRequest(
    `https://ebatt.ai/api/v1/admin/atlas/review/${manufacturerId}/decision`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return POST(req, { params: Promise.resolve({ manufacturerId }) });
}

describe("POST /api/v1/admin/atlas/review/[manufacturerId]/decision", () => {
  it("should record a reject decision and not call promote", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "admin-7"));
    mockGetManufacturerReviewDetail.mockResolvedValue(detail(1));
    mockInsertReviewDecision.mockResolvedValue({});

    const res = await callDecision(HOPPECKE_ID, {
      decision: "reject",
      reason: "datasheet is a duplicate",
    });
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.decision).toBe("reject");
    expect(mockPromoteManufacturer).not.toHaveBeenCalled();
    expect(mockInsertReviewDecision).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        manufacturerId: HOPPECKE_ID,
        decision: "reject",
        reason: "datasheet is a duplicate",
        reviewerUserId: "admin-7",
        reviewerEmail: "admin@example.com",
        composite: null,
      }),
    );
  });

  it("should 409 on approve when source_balance=0 and override is false", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetManufacturerReviewDetail.mockResolvedValue(detail(0));

    const res = await callDecision(HOPPECKE_ID, { decision: "approve" });
    expect(res.status).toBe(409);
    expect(mockPromoteManufacturer).not.toHaveBeenCalled();
    expect(mockInsertReviewDecision).not.toHaveBeenCalled();
  });

  it("should call promote and record an approve decision when source_balance=1", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "admin-7"));
    mockGetManufacturerReviewDetail.mockResolvedValue(detail(1));
    mockPromoteManufacturer.mockResolvedValue({
      ok: true,
      flipped: true,
      composite: 42.5,
      errors: [],
    });
    mockInsertReviewDecision.mockResolvedValue({});

    const res = await callDecision(HOPPECKE_ID, { decision: "approve" });
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.decision).toBe("approve");
    expect(data.result.composite).toBe(42.5);
    expect(data.result.pending).toBe(true);
    expect(mockPromoteManufacturer).toHaveBeenCalledWith(
      expect.objectContaining({ ATLAS_API_BASE_URL: "https://atlas.ethospower.ai" }),
      { manufacturerId: HOPPECKE_ID, name: "Hoppecke" },
    );
    expect(mockInsertReviewDecision).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        decision: "approve",
        composite: 42.5,
        reviewerUserId: "admin-7",
      }),
    );
  });

  it("should return 403 for a non-super_admin caller", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const res = await callDecision(HOPPECKE_ID, {
      decision: "reject",
      reason: "no",
    });
    expect(res.status).toBe(403);
    expect(mockGetManufacturerReviewDetail).not.toHaveBeenCalled();
    expect(mockPromoteManufacturer).not.toHaveBeenCalled();
    expect(mockInsertReviewDecision).not.toHaveBeenCalled();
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

    const res = await callDecision(HOPPECKE_ID, {
      decision: "reject",
      reason: "probe",
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    // Guard runs before any read or write.
    expect(mockGetManufacturerReviewDetail).not.toHaveBeenCalled();
    expect(mockInsertReviewDecision).not.toHaveBeenCalled();
    expect(mockPromoteManufacturer).not.toHaveBeenCalled();
  });

  it("should 502 and record no decision when the atlas promote call fails", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockGetManufacturerReviewDetail.mockResolvedValue(detail(1));
    mockPromoteManufacturer.mockResolvedValue({
      ok: false,
      error: "ATLAS not configured",
    });

    const res = await callDecision(HOPPECKE_ID, { decision: "approve" });
    expect(res.status).toBe(502);
    expect(mockInsertReviewDecision).not.toHaveBeenCalled();
  });
});

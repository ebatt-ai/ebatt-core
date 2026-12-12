/**
 * EBATT-242 Sprint 2 — tests for GET /api/v1/admin/atlas/review (list).
 *
 * Covers the deterministic check order: 403 non-super_admin, and the
 * under_review list for a super_admin.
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

// Mock the Sprint-1 list query so we only test the route
const mockListManufacturersForReview = vi.fn();
vi.mock("@/lib/atlas/review-queries", () => ({
  listManufacturersForReview: (...args: unknown[]) =>
    mockListManufacturersForReview(...args),
}));

const mockDb = {};

/** EBATT-657: the neutral operator ActorContext requirePlatformRole admits. */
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

async function callList(query = ""): Promise<Response> {
  const { GET } = await import("@/app/api/v1/admin/atlas/review/route");
  const req = new NextRequest(
    `https://ebatt.ai/api/v1/admin/atlas/review${query}`,
    { method: "GET" },
  );
  return GET(req);
}

describe("GET /api/v1/admin/atlas/review", () => {
  it("should return 403 for a user-role caller", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));
    const res = await callList();
    expect(res.status).toBe(403);
    expect(mockListManufacturersForReview).not.toHaveBeenCalled();
  });

  it("should return the under_review list for a super_admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "admin-7"));
    mockListManufacturersForReview.mockResolvedValue({
      items: [
        {
          manufacturer_id: "mfr-26ec54943d0709494703d7cf",
          name: "Hoppecke",
          country: "DE",
          region: "EU",
          atlas_stage: "under_review",
          source_balance_satisfied: 1,
          product_count: 2,
          certificate_count: 9,
          created_at: "2026-06-01T00:00:00Z",
        },
      ],
      total: 1,
    });

    const res = await callList();
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.total).toBe(1);
    expect(data.result.page).toBe(1);
    expect(data.result.pageSize).toBe(20);
    expect(data.result.items[0].name).toBe("Hoppecke");

    // stage defaults to under_review when omitted from the query string
    expect(mockListManufacturersForReview).toHaveBeenCalledWith(
      mockDb,
      "under_review",
      undefined,
      1,
      20,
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
    const res = await callList();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockListManufacturersForReview).not.toHaveBeenCalled();
  });
});

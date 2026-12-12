/**
 * EBATT-664 Sprint 6: POST /api/v1/quotes/{id}/lines/{n}/confirm.
 *
 * Mocked-auth route convention copied from src/__tests__/quotes/legacy-dispatch-route.test.ts.
 * `confirmQuoteLine` is mocked, so a case proves the guards, the positive-integer `n` validation
 * and the status mapping — not live D1 access or the draft UPDATE (A11). RA-664a–j on a
 * routes-stripped preview are the live proof (Sprint 7).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockConfirm = vi.fn();
vi.mock("@/lib/quotes/quote-view", () => ({
  confirmQuoteLine: (...args: unknown[]) => mockConfirm(...args),
}));

const mockDb = { prepare: vi.fn() };

const ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: false,
};

const QUOTE_ID = "q_11111111-1111-1111-1111-111111111111";

const VIEW = {
  id: QUOTE_ID,
  sellerOrgId: "org_kereru",
  buyerOrgId: "org_u_buyer",
  rfqId: null,
  projectId: null,
  version: 1,
  status: "draft",
  firmness: "firm",
  validUntil: "2030-01-31",
  currency: "AUD",
  marketId: "AU",
  taxName: "GST",
  taxRateBp: 1000,
  taxResolved: true,
  subtotalMinor: 250000,
  taxMinor: 25000,
  totalMinor: 275000,
  importerOfRecord: null,
  discloseSupplier: false,
  fxSnapshot: null,
  issuedAt: null,
  viewer: "seller",
  firmnessReasons: [],
  lines: [],
};

function authSuccess() {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "u_seller",
      email: "seller@kereru.example",
      tenantId: "kereru",
      role: "user",
      rateLimitTier: "free",
      actor: ACTOR,
    },
    tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
  };
}

function authFailure(status: 401 | 403 | 429 = 401) {
  return { success: false, error: "Authentication required", status };
}

async function callConfirm(id: string, n: string): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/lines/[n]/confirm/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/lines/${n}/confirm`, {
    method: "POST",
  });
  return POST(req, { params: Promise.resolve({ id, n }) });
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

describe("POST /api/v1/quotes/[id]/lines/[n]/confirm", () => {
  it("should return 200 with the refreshed quote and pass n as a number", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockConfirm.mockResolvedValue({ ok: true, view: VIEW });

    const res = await callConfirm(QUOTE_ID, "2");
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.quote.id).toBe(QUOTE_ID);
    expect(body.metadata.standard).toBe("EBATT-664");
    expect(mockConfirm).toHaveBeenCalledWith(mockDb, QUOTE_ID, 2, ACTOR);
  });

  it("should answer 400 for a non-positive-integer n before any library call", async () => {
    mockAuth.mockResolvedValue(authSuccess());

    for (const n of ["abc", "0", "-1", "1.5"]) {
      const res = await callConfirm(QUOTE_ID, n);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.type).toBe("validation_error");
      expect(body.error.message).toBe("Invalid line number");
    }
    expect(mockConfirm).not.toHaveBeenCalled();
  });

  it("should answer 404 for quote_not_found", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockConfirm.mockResolvedValue({ ok: false, error: "quote_not_found" });

    const res = await callConfirm(QUOTE_ID, "1");
    expect(res.status).toBe(404);
    expect((await res.json()).error.type).toBe("validation_error");
  });

  it("should answer 404 for line_not_found", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockConfirm.mockResolvedValue({ ok: false, error: "line_not_found" });

    const res = await callConfirm(QUOTE_ID, "9");
    expect(res.status).toBe(404);
    expect((await res.json()).error.type).toBe("validation_error");
  });

  it("should answer 403 for not_seller (RA-664f)", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockConfirm.mockResolvedValue({ ok: false, error: "not_seller" });

    const res = await callConfirm(QUOTE_ID, "1");
    expect(res.status).toBe(403);
    expect((await res.json()).error.type).toBe("authorization_error");
  });

  it("should answer 403 for read_only", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockConfirm.mockResolvedValue({ ok: false, error: "read_only" });

    const res = await callConfirm(QUOTE_ID, "1");
    expect(res.status).toBe(403);
    expect((await res.json()).error.type).toBe("authorization_error");
  });

  it("should answer 409 for not_draft", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockConfirm.mockResolvedValue({ ok: false, error: "not_draft" });

    const res = await callConfirm(QUOTE_ID, "1");
    expect(res.status).toBe(409);
    expect((await res.json()).error.type).toBe("validation_error");
  });

  it("should answer 401 when authentication fails", async () => {
    mockAuth.mockResolvedValue(authFailure(401));

    const res = await callConfirm(QUOTE_ID, "1");
    expect(res.status).toBe(401);
    expect(mockConfirm).not.toHaveBeenCalled();
  });

  it("should answer 503 without a DB binding", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];

    const res = await callConfirm(QUOTE_ID, "1");
    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });
});

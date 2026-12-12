/**
 * EBATT-666 Sprint 2: POST /api/v1/quotes/{id}/issue.
 *
 * Mocked-auth route convention copied from lines-confirm-route.test.ts. `issueQuote` is mocked, so
 * a case proves the guards, the `q_` id check and the status mapping — not live D1 access or the
 * guarded UPDATE (quote-issue.test.ts). A7: `not_seller` answers 404 here, unlike confirm's 403.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockIssue = vi.fn();
vi.mock("@/lib/quotes/quote-issue", () => ({
  issueQuote: (...args: unknown[]) => mockIssue(...args),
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
  status: "issued",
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
  issuedAt: "2026-11-08 00:00:00",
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

async function callIssue(id: string, headers?: Record<string, string>): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/issue/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/issue`, {
    method: "POST",
    headers,
  });
  return POST(req, { params: Promise.resolve({ id }) });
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
  vi.restoreAllMocks();
});

describe("POST /api/v1/quotes/[id]/issue", () => {
  it("should return 200 with the issued quote", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockIssue.mockResolvedValue({ ok: true, view: VIEW });

    const res = await callIssue(QUOTE_ID);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.quote.id).toBe(QUOTE_ID);
    expect(body.result.quote.status).toBe("issued");
    expect(body.metadata.standard).toBe("EBATT-666");
    expect(mockIssue).toHaveBeenCalledWith(mockDb, QUOTE_ID, ACTOR, undefined, {
      tenantId: "kereru",
      userId: "u_seller",
      email: "seller@kereru.example",
      isOperatorOrgMember: false,
      synthetic: false,
    });
  });

  it("should map the synthetic header into the usage context", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockIssue.mockResolvedValue({ ok: true, view: VIEW });

    const res = await callIssue(QUOTE_ID, { "x-ebatt-synthetic": "1" });
    expect(res.status).toBe(200);
    expect(mockIssue).toHaveBeenCalledWith(mockDb, QUOTE_ID, ACTOR, undefined, {
      tenantId: "kereru",
      userId: "u_seller",
      email: "seller@kereru.example",
      isOperatorOrgMember: false,
      synthetic: true,
    });
  });

  it("should answer 404 for a non-q_ id before any library or DB call", async () => {
    mockAuth.mockResolvedValue(authSuccess());

    const res = await callIssue("11111111-1111-1111-1111-111111111111");
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Quote not found");
    expect(mockIssue).not.toHaveBeenCalled();
    expect(mockDb.prepare).not.toHaveBeenCalled();
  });

  it("should answer 404 for quote_not_found and not_seller (A7)", async () => {
    mockAuth.mockResolvedValue(authSuccess());

    for (const error of ["quote_not_found", "not_seller"]) {
      mockIssue.mockResolvedValue({ ok: false, error });
      const res = await callIssue(QUOTE_ID);
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.error.type).toBe("validation_error");
      expect(body.error.message).toBe("Quote not found");
    }
  });

  it("should answer 403 for read_only", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockIssue.mockResolvedValue({ ok: false, error: "read_only" });

    const res = await callIssue(QUOTE_ID);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe("Your role may not issue quotes");
  });

  it("should answer 409 for not_draft", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockIssue.mockResolvedValue({ ok: false, error: "not_draft" });

    const res = await callIssue(QUOTE_ID);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Only a draft quote can be issued");
  });

  it("should answer 409 for not_firm", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockIssue.mockResolvedValue({ ok: false, error: "not_firm" });

    const res = await callIssue(QUOTE_ID);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Only a firm quote can be issued");
  });

  it("should answer 401 when authentication fails", async () => {
    mockAuth.mockResolvedValue(authFailure(401));

    const res = await callIssue(QUOTE_ID);
    expect(res.status).toBe(401);
    expect(mockIssue).not.toHaveBeenCalled();
  });

  it("should answer 503 without a DB binding", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];

    const res = await callIssue(QUOTE_ID);
    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("should answer 500 and log the event when the library throws", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockIssue.mockRejectedValue(new Error("boom"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await callIssue(QUOTE_ID);
    expect(res.status).toBe(500);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(logged).toHaveBeenCalled();
    expect(String(logged.mock.calls[0][0])).toContain("quote_issue_error");
  });
});

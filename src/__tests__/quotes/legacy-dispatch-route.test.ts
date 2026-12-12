/**
 * EBATT-664 Sprint 5: the `q_` dispatch in the legacy GET /api/v1/quotes/{id} route.
 *
 * Mocked-auth route convention copied from src/__tests__/atlas/set-tier-route.test.ts: the route
 * module is dynamically imported after the mocks and a stub `__cloudflare-context__` env is
 * installed. Proves the dispatch and that the bare-UUID path is unchanged; the live D1 read is
 * proved by the Sprint 7 runtime acceptance legs, not here.
 *
 * EBATT-772: the RFQ path also returns `result.workflowId`, the caller's own project_workflows
 * row whose quote_request_id is this RFQ (one `prepare` read); the `q_` path makes no such read.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetView = vi.fn();
vi.mock("@/lib/quotes/quote-view", () => ({
  getQuoteViewForActor: (...args: unknown[]) => mockGetView(...args),
}));

const mockGetQuoteRequestById = vi.fn();
const mockUpdateQuoteRequest = vi.fn();
const mockGetQuoteResponsesByQuoteId = vi.fn();
vi.mock("@/lib/quotes/queries", () => ({
  getQuoteRequestById: (...args: unknown[]) => mockGetQuoteRequestById(...args),
  updateQuoteRequest: (...args: unknown[]) => mockUpdateQuoteRequest(...args),
  getQuoteResponsesByQuoteId: (...args: unknown[]) => mockGetQuoteResponsesByQuoteId(...args),
}));

const mockDb = { prepare: vi.fn() };

/** The `prepare(sql).bind(...).first()` chain the workflow lookup uses (EBATT-772). */
function mockWorkflowRow(row: { id: string } | null): {
  bind: ReturnType<typeof vi.fn>;
  first: ReturnType<typeof vi.fn>;
} {
  const first = vi.fn(async () => row);
  const bind = vi.fn(() => ({ first }));
  mockDb.prepare.mockReturnValue({ bind });
  return { bind, first };
}

const ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: false,
};

const QUOTE_ID = "q_11111111-1111-1111-1111-111111111111";
const RFQ_ID = "22222222-2222-2222-2222-222222222222";

const VIEW = {
  id: QUOTE_ID,
  sellerOrgId: "org_kereru",
  buyerOrgId: "org_u_buyer",
  rfqId: null,
  projectId: null,
  version: 1,
  status: "draft",
  firmness: "indicative",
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
  firmnessReasons: ["line_unconfirmed"],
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

async function callGet(id: string): Promise<Response> {
  const { GET } = await import("@/app/api/v1/quotes/[id]/route");
  const req = new NextRequest(`https://ebatt.ai/api/v1/quotes/${id}`, { method: "GET" });
  return GET(req, { params: Promise.resolve({ id }) });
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

describe("GET /api/v1/quotes/[id] — generic quote dispatch", () => {
  it("should dispatch a q_ id to the quote view with the EBATT-664 standard", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetView.mockResolvedValue(VIEW);

    const res = await callGet(QUOTE_ID);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.quote.id).toBe(QUOTE_ID);
    expect(body.metadata.standard).toBe("EBATT-664");
    expect(mockGetView).toHaveBeenCalledWith(mockDb, QUOTE_ID, ACTOR);
    expect(mockGetQuoteRequestById).not.toHaveBeenCalled();
    expect(mockDb.prepare).not.toHaveBeenCalled();
  });

  it("should answer 404 validation_error when the quote is not visible to the actor", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetView.mockResolvedValue(null);

    const res = await callGet(QUOTE_ID);
    expect(res.status).toBe(404);

    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(mockGetQuoteRequestById).not.toHaveBeenCalled();
  });

  it("should keep a bare RFQ UUID on the EBATT-040 path", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetQuoteRequestById.mockResolvedValue({ id: RFQ_ID, status: "draft" });
    mockWorkflowRow(null);

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.metadata.standard).toBe("EBATT-040");
    expect(body.result.quote.id).toBe(RFQ_ID);
    expect(body.result).toHaveProperty("workflowId");
    expect(body.result.workflowId).toBeNull();
    expect(mockGetQuoteRequestById).toHaveBeenCalledWith(mockDb, RFQ_ID, {
      kind: "org",
      userId: "u_seller",
      orgId: "org_kereru",
      projectAccess: "all",
      role: "member",
    });
    expect(mockGetView).not.toHaveBeenCalled();
  });

  it("should return the caller's own workflow id for an RFQ", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockGetQuoteRequestById.mockResolvedValue({ id: RFQ_ID, status: "draft" });
    const { bind } = mockWorkflowRow({ id: "wf-1" });

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.result.workflowId).toBe("wf-1");
    const sql = String(mockDb.prepare.mock.calls[0]?.[0]);
    expect(sql).toContain("FROM project_workflows");
    expect(sql).toContain("quote_request_id = ?1 AND user_id = ?2");
    expect(bind).toHaveBeenCalledWith(RFQ_ID, "u_seller");
  });

  it("should answer 401 without touching either lookup", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      error: "Authentication required",
      status: 401,
    });

    const res = await callGet(QUOTE_ID);
    expect(res.status).toBe(401);
    expect(mockGetView).not.toHaveBeenCalled();
    expect(mockGetQuoteRequestById).not.toHaveBeenCalled();
  });

  it("should answer 503 when the request has no DB binding", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];

    const res = await callGet(QUOTE_ID);
    expect(res.status).toBe(503);

    const body = await res.json();
    expect(body.error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });
});

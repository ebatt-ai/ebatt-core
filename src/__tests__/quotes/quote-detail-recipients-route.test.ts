/**
 * EBATT-785: GET /api/v1/quotes/[id] returns `result.recipients`, the stored recipients of a
 * non-draft RFQ, and `[]` for a draft.
 *
 * Mock set-up copied from `legacy-dispatch-route.test.ts` (route module imported after the mocks,
 * a stub `__cloudflare-context__` env), plus a module mock of `@/lib/quotes/recipients`. The live
 * read on workerd is RA-785b/d/e (`scripts/verify-ebatt-785-rfq-sent-to.ts`).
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
const mockGetQuoteResponsesByQuoteId = vi.fn();
vi.mock("@/lib/quotes/queries", () => ({
  getQuoteRequestById: (...args: unknown[]) => mockGetQuoteRequestById(...args),
  updateQuoteRequest: vi.fn(),
  getQuoteResponsesByQuoteId: (...args: unknown[]) => mockGetQuoteResponsesByQuoteId(...args),
}));

const mockListRfqRecipients = vi.fn();
vi.mock("@/lib/quotes/recipients", () => ({
  listRfqRecipients: (...args: unknown[]) => mockListRfqRecipients(...args),
}));

const mockDb = { prepare: vi.fn() };

/** The workflow lookup's `prepare(sql).bind(...).first()` chain (EBATT-772); the recipient read is module-mocked. */
function mockWorkflowRow(row: { id: string } | null): void {
  const first = vi.fn(async () => row);
  mockDb.prepare.mockReturnValue({ bind: vi.fn(() => ({ first })) });
}

const ACTOR = {
  org: { id: "org_u_buyer", slug: "buyer", kind: "personal", name: "Buyer" },
  membershipRole: "owner",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: false,
};

const RFQ_ID = "33333333-3333-3333-3333-333333333333";
const GENERIC_ID = "q_44444444-4444-4444-4444-444444444444";

const RECIPIENTS = [
  { kind: "invitation", id: "inv-1", name: "Kereru Power" },
  { kind: "manufacturer", id: "42", name: "Acme Batteries" },
];

function authSuccess(): Record<string, unknown> {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "u_buyer",
      email: "buyer@example.test",
      tenantId: "ebatt",
      role: "user",
      rateLimitTier: "free",
      actor: ACTOR,
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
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
  mockAuth.mockResolvedValue(authSuccess());
  mockGetQuoteResponsesByQuoteId.mockResolvedValue([]);
  mockWorkflowRow({ id: "wf-1" });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("EBATT-785 — GET /api/v1/quotes/[id] result.recipients", () => {
  it("1: should return result.recipients from listRfqRecipients(DB, id) for a submitted RFQ", async () => {
    mockGetQuoteRequestById.mockResolvedValue({ id: RFQ_ID, status: "submitted" });
    mockListRfqRecipients.mockResolvedValue(RECIPIENTS);

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.quote.id).toBe(RFQ_ID);
    expect(body.result.responses).toEqual([]);
    expect(body.result.workflowId).toBe("wf-1");
    expect(body.result.recipients).toEqual(RECIPIENTS);
    expect(mockListRfqRecipients).toHaveBeenCalledTimes(1);
    expect(mockListRfqRecipients).toHaveBeenCalledWith(mockDb, RFQ_ID);
  });

  it("2: should return recipients [] for a draft and never call listRfqRecipients", async () => {
    mockGetQuoteRequestById.mockResolvedValue({ id: RFQ_ID, status: "draft" });

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.result.recipients).toEqual([]);
    expect(mockListRfqRecipients).not.toHaveBeenCalled();
  });

  it("3: should return 404 and never call listRfqRecipients when the scope cannot see the quote", async () => {
    mockGetQuoteRequestById.mockResolvedValue(null);

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(404);

    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(mockListRfqRecipients).not.toHaveBeenCalled();
  });

  it("4: should return 500 with the shipped envelope when listRfqRecipients throws", async () => {
    mockGetQuoteRequestById.mockResolvedValue({ id: RFQ_ID, status: "sent" });
    mockListRfqRecipients.mockRejectedValue(new Error("D1_ERROR: boom"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(500);

    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("internal_error");
    expect(body).toHaveProperty("metadata");
    expect(JSON.stringify(body)).not.toContain("D1_ERROR");
    consoleError.mockRestore();
  });

  it("5: should never call listRfqRecipients on the q_ generic-quote path", async () => {
    mockGetView.mockResolvedValue({ id: GENERIC_ID, status: "issued" });

    const res = await callGet(GENERIC_ID);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.result).not.toHaveProperty("recipients");
    expect(mockListRfqRecipients).not.toHaveBeenCalled();
    expect(mockGetQuoteRequestById).not.toHaveBeenCalled();
  });
});

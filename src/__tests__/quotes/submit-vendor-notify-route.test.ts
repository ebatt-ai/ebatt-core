/**
 * EBATT-798 Sprint 3: the submit route wires the RFQ notification after the stored write.
 *
 * Mock convention copied from src/__tests__/quotes/rfq-org-routes.test.ts: the two new modules and
 * `submitQuoteRequest` are mocked, and the route is imported for real. Defaults are a loader that
 * returns no targets and a notifier that sends nothing.
 *
 * Proves: the loader receives the request's project scope, the env's Resend settings reach the
 * notifier, no send failure can change the 200, neither function runs on a refused submit, the
 * A1 response shape (both counts), and an error log that names the RFQ and the error class only.
 * Does NOT prove: real Resend delivery (§8.A covers it).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
const mockRequestTenant = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
  requestTenant: (...args: unknown[]) => mockRequestTenant(...args),
}));

const mockSubmitQuoteRequest = vi.fn();
vi.mock("@/lib/quotes/queries", () => ({
  submitQuoteRequest: (...args: unknown[]) => mockSubmitQuoteRequest(...args),
}));

const mockLoadSiteOwnerFacts = vi.fn();
const mockResolveRfqRouting = vi.fn();
const mockDescribeRfqRouting = vi.fn();
vi.mock("@/lib/quotes/routing", () => ({
  loadSiteOwnerFacts: (...args: unknown[]) => mockLoadSiteOwnerFacts(...args),
  resolveRfqRouting: (...args: unknown[]) => mockResolveRfqRouting(...args),
  describeRfqRouting: (...args: unknown[]) => mockDescribeRfqRouting(...args),
}));

const mockLoadRfqNotificationTargets = vi.fn();
vi.mock("@/lib/quotes/rfq-recipients", () => ({
  loadRfqNotificationTargets: (...args: unknown[]) => mockLoadRfqNotificationTargets(...args),
}));

const mockNotifyRfqRecipients = vi.fn();
vi.mock("@/lib/quotes/vendor-notify", () => ({
  notifyRfqRecipients: (...args: unknown[]) => mockNotifyRfqRecipients(...args),
}));

const mockDb = { prepare: vi.fn() };
const RFQ_ID = "rfq-ebatt798";
const ADMIN = "ops@ebatt798.invalid";

const ROUTING_BLOCK = {
  mode: "platform",
  inviteeOrgId: null,
  reason: null,
  siteOwnerName: null,
  publisherName: null,
};

const ACTOR = {
  org: { id: "org_ebatt", slug: "ebatt", kind: "operator", name: "eBatt.ai" },
  membershipRole: "owner",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: true,
};

const SUBMIT_RESULT = {
  quote: { id: RFQ_ID, status: "submitted", title: "48 V VRLA battery bank" },
  matchResults: { matches: [{ manufacturerId: 978701 }], totalCandidates: 1, filtersSummary: "" },
  manufacturersMatched: 1,
  invitationsCreated: 0,
  routingMode: "platform",
  routing: ROUTING_BLOCK,
};

const TARGETS = {
  rfqId: RFQ_ID,
  title: "48 V VRLA battery bank",
  deliveryCountry: "NZ",
  buyerName: "Ada Lovelace",
  buyerCompany: "Analytical Engines Ltd",
  recipients: [{ email: "798a@ebatt798.invalid", manufacturerId: 978701 }],
};

const ZERO_OUTCOME = { sentCount: 0, manufacturersNotified: 0, operatorAlerted: false };

function authSuccess() {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "u_requester",
      email: "buyer@ebatt798.invalid",
      tenantId: "ebatt",
      role: "user",
      rateLimitTier: "free",
      actor: ACTOR,
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function setEnv(extra: Record<string, unknown> = {}): void {
  (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb, ...extra },
  };
}

async function callSubmit(id = RFQ_ID): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/submit/route");
  const req = new NextRequest(`https://ebatt.ai/api/v1/quotes/${id}/submit`, { method: "POST" });
  return POST(req, { params: Promise.resolve({ id }) });
}

async function jsonOf(res: Response): Promise<Record<string, any>> {
  return (await res.json()) as Record<string, any>;
}

/** The parsed JSON line of the last `console.error` call. */
function lastLog(spy: MockInstance<typeof console.error>): Record<string, unknown> {
  const line = spy.mock.calls.at(-1)?.[0];
  return JSON.parse(String(line)) as Record<string, unknown>;
}

beforeEach(() => {
  setEnv();
  mockRequestTenant.mockReturnValue({ id: "ebatt" });
  mockAuth.mockResolvedValue(authSuccess());
  mockLoadSiteOwnerFacts.mockResolvedValue({ orgId: null, orgName: null, capabilities: [] });
  mockResolveRfqRouting.mockReturnValue({ mode: "platform", inviteeOrgId: null, reason: null });
  mockDescribeRfqRouting.mockReturnValue(ROUTING_BLOCK);
  mockSubmitQuoteRequest.mockResolvedValue({ result: SUBMIT_RESULT, error: null });
  mockLoadRfqNotificationTargets.mockResolvedValue(TARGETS);
  mockNotifyRfqRecipients.mockResolvedValue(ZERO_OUTCOME);
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("EBATT-798 Sprint 3 — submit route vendor notification", () => {
  it("1: loads the targets with the request scope after submit and returns the send count", async () => {
    mockNotifyRfqRecipients.mockResolvedValue({
      sentCount: 2,
      manufacturersNotified: 1,
      operatorAlerted: false,
    });

    const res = await callSubmit();
    expect(res.status).toBe(200);

    expect(mockLoadRfqNotificationTargets).toHaveBeenCalledTimes(1);
    const [db, id, scope] = mockLoadRfqNotificationTargets.mock.calls[0];
    expect(db).toBe(mockDb);
    expect(id).toBe(RFQ_ID);
    expect(scope).toEqual({
      kind: "org",
      userId: "u_requester",
      orgId: "org_u_u_requester",
      projectAccess: "all",
      role: "owner",
    });
    // The send block runs after the stored write, never before it.
    const submitOrder = mockSubmitQuoteRequest.mock.invocationCallOrder[0];
    const loadOrder = mockLoadRfqNotificationTargets.mock.invocationCallOrder[0];
    expect(loadOrder).toBeGreaterThan(submitOrder);

    const body = await jsonOf(res);
    expect(body.result.manufacturersNotified).toBe(1);
  });

  it("2: passes the env's Resend settings to the notifier", async () => {
    setEnv({
      RESEND_API_KEY: "test-key",
      RESEND_API_BASE: "http://127.0.0.1:4010",
      CONTACT_ADMIN_RECIPIENT: ADMIN,
    });

    const res = await callSubmit();
    expect(res.status).toBe(200);

    expect(mockNotifyRfqRecipients).toHaveBeenCalledTimes(1);
    const [targets, options] = mockNotifyRfqRecipients.mock.calls[0];
    expect(targets).toBe(TARGETS);
    expect(options).toEqual({
      apiKey: "test-key",
      apiBase: "http://127.0.0.1:4010",
      adminRecipient: ADMIN,
    });
  });

  it("3: a zero-send notifier still returns 200 with manufacturersNotified 0", async () => {
    const res = await callSubmit();
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body.result.manufacturersNotified).toBe(0);
    expect(body.result.manufacturersMatched).toBe(1);
  });

  it("4: a target-read failure returns 200 and logs rfq_vendor_notify_failed", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mockLoadRfqNotificationTargets.mockRejectedValue(new Error("read failed"));

    const res = await callSubmit();
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body.result.manufacturersNotified).toBe(0);

    expect(mockNotifyRfqRecipients).not.toHaveBeenCalled();
    expect(lastLog(log)).toMatchObject({
      event: "rfq_vendor_notify_failed",
      rfqId: RFQ_ID,
      code: "Error",
    });
  });

  it("5: a notifier failure returns 200 with manufacturersNotified 0", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mockNotifyRfqRecipients.mockRejectedValue(new Error("send loop failed"));

    const res = await callSubmit();
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body.result.manufacturersNotified).toBe(0);
    expect(lastLog(log).event).toBe("rfq_vendor_notify_failed");
  });

  it("6: neither function runs when the submit is refused", async () => {
    for (const [error, status] of [
      ["not_found", 404],
      ["not_draft", 409],
      ["already_submitted", 409],
    ] as const) {
      mockSubmitQuoteRequest.mockResolvedValueOnce({ result: null, error });
      const res = await callSubmit();
      expect(res.status).toBe(status);
    }
    expect(mockLoadRfqNotificationTargets).not.toHaveBeenCalled();
    expect(mockNotifyRfqRecipients).not.toHaveBeenCalled();
  });

  it("7: the result carries both counts and keeps the existing fields (A1)", async () => {
    mockNotifyRfqRecipients.mockResolvedValue({
      sentCount: 3,
      manufacturersNotified: 2,
      operatorAlerted: false,
    });

    const res = await callSubmit();
    const body = await jsonOf(res);
    expect(body.result).toMatchObject({
      quote: SUBMIT_RESULT.quote,
      matchResults: SUBMIT_RESULT.matchResults,
      manufacturersNotified: 2,
      manufacturersMatched: 1,
      invitationsCreated: 0,
      routingMode: "platform",
      routing: ROUTING_BLOCK,
    });
  });

  it("8: the error log names the RFQ and the error class, never an address", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("D1 read failed");
    failure.name = "D1Error";
    mockLoadRfqNotificationTargets.mockRejectedValue(failure);

    const res = await callSubmit();
    expect(res.status).toBe(200);

    const line = String(log.mock.calls.at(-1)?.[0]);
    expect(line).toContain(RFQ_ID);
    expect(line).toContain("D1Error");
    expect(line).not.toContain("@");
  });
});

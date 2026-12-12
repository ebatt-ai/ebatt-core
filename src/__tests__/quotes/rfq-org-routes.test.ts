/**
 * EBATT-681 (MT-P1B-S3) Sprint 2: the RFQ route wiring.
 *
 * Spec §5 S2 test 7 (a viewer POST answers 403 and never reaches createQuoteRequest) and test 9
 * (the submit route stamps attribution.orgId = orgIdForInsert(scope): an operator-staff actor gets
 * their personal org, a no-actor caller gets null). Mocked-auth convention copied from
 * src/__tests__/quotes/legacy-dispatch-route.test.ts; the live-D1 behaviour is proved by
 * rfq-org-scope.test.ts and the §8.A legs, not here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
const mockRequestTenant = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
  requestTenant: (...args: unknown[]) => mockRequestTenant(...args),
}));

const mockCreateQuoteRequest = vi.fn();
const mockGetQuoteRequests = vi.fn();
const mockSubmitQuoteRequest = vi.fn();
vi.mock("@/lib/quotes/queries", () => ({
  createQuoteRequest: (...args: unknown[]) => mockCreateQuoteRequest(...args),
  getQuoteRequests: (...args: unknown[]) => mockGetQuoteRequests(...args),
  submitQuoteRequest: (...args: unknown[]) => mockSubmitQuoteRequest(...args),
}));

const mockLoadRfqNotificationTargets = vi.fn();
vi.mock("@/lib/quotes/rfq-recipients", () => ({
  loadRfqNotificationTargets: (...args: unknown[]) => mockLoadRfqNotificationTargets(...args),
}));

const mockNotifyRfqRecipients = vi.fn();
vi.mock("@/lib/quotes/vendor-notify", () => ({
  notifyRfqRecipients: (...args: unknown[]) => mockNotifyRfqRecipients(...args),
}));

const mockLoadSiteOwnerFacts = vi.fn();
const mockResolveRfqRouting = vi.fn();
const mockDescribeRfqRouting = vi.fn();
vi.mock("@/lib/quotes/routing", () => ({
  loadSiteOwnerFacts: (...args: unknown[]) => mockLoadSiteOwnerFacts(...args),
  resolveRfqRouting: (...args: unknown[]) => mockResolveRfqRouting(...args),
  describeRfqRouting: (...args: unknown[]) => mockDescribeRfqRouting(...args),
}));

const mockDb = { prepare: vi.fn() };

const ROUTING_BLOCK = {
  mode: "platform",
  inviteeOrgId: null,
  reason: null,
  siteOwnerName: null,
  publisherName: null,
};

function authSuccess(actor: unknown) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "u_requester",
      email: "requester@kereru.example",
      tenantId: "kereru",
      role: "user",
      rateLimitTier: "free",
      actor,
    },
    tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
  };
}

const VIEWER_ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "viewer",
  projectAccess: "team",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const OPERATOR_STAFF_ACTOR = {
  org: { id: "org_ebatt", slug: "ebatt", kind: "operator", name: "eBatt.ai" },
  membershipRole: "owner",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: true,
};

async function callCreate(body: unknown): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/route");
  const req = new NextRequest("https://kereru.example/api/v1/quotes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return POST(req);
}

async function callSubmit(id: string): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/submit/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/submit`, {
    method: "POST",
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
  mockRequestTenant.mockReturnValue({ id: "kereru" });
  mockLoadSiteOwnerFacts.mockResolvedValue({ orgId: null, orgName: null, capabilities: [] });
  mockResolveRfqRouting.mockReturnValue({
    mode: "platform",
    inviteeOrgId: null,
    reason: null,
  });
  mockDescribeRfqRouting.mockReturnValue(ROUTING_BLOCK);
  mockLoadRfqNotificationTargets.mockResolvedValue(null);
  mockNotifyRfqRecipients.mockResolvedValue({
    sentCount: 0,
    manufacturersNotified: 0,
    operatorAlerted: false,
  });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("EBATT-681 Sprint 2 — RFQ route scope", () => {
  it("7: a viewer POST answers 403 and never calls createQuoteRequest", async () => {
    mockAuth.mockResolvedValue(authSuccess(VIEWER_ACTOR));

    const res = await callCreate({ title: "ra681-viewer-rfq", sourceType: "manual" });
    expect(res.status).toBe(403);

    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authorization_error");
    expect(mockCreateQuoteRequest).not.toHaveBeenCalled();
  });

  it("9a: the submit route passes the scope and the operator-staff personal org", async () => {
    mockAuth.mockResolvedValue(authSuccess(OPERATOR_STAFF_ACTOR));
    mockSubmitQuoteRequest.mockResolvedValue({ result: { quote: { id: "rfq-1" } }, error: null });

    const res = await callSubmit("rfq-1");
    expect(res.status).toBe(200);

    expect(mockSubmitQuoteRequest).toHaveBeenCalledTimes(1);
    const [db, id, scope, , tenantId, attribution] = mockSubmitQuoteRequest.mock.calls[0];
    expect(db).toBe(mockDb);
    expect(id).toBe("rfq-1");
    expect(scope).toEqual({
      kind: "org",
      userId: "u_requester",
      orgId: "org_u_u_requester",
      projectAccess: "all",
      role: "owner",
    });
    expect(tenantId).toBe("kereru");
    expect(attribution).toEqual({ orgId: "org_u_u_requester", routing: ROUTING_BLOCK });
  });

  it("9b: a caller with no actor keeps the creator scope and a null attribution org", async () => {
    mockAuth.mockResolvedValue(authSuccess(null));
    mockSubmitQuoteRequest.mockResolvedValue({ result: { quote: { id: "rfq-2" } }, error: null });

    const res = await callSubmit("rfq-2");
    expect(res.status).toBe(200);

    const [, , scope, , , attribution] = mockSubmitQuoteRequest.mock.calls[0];
    expect(scope).toEqual({ kind: "creator", userId: "u_requester" });
    expect(attribution).toEqual({ orgId: null, routing: ROUTING_BLOCK });
  });
});

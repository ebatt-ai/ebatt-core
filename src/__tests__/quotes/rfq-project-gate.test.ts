/**
 * EBATT-681 (MT-P1B-S3) Sprint 3, A11: the route-level project-ownership gate.
 *
 * A request-supplied `projectId` on POST /api/v1/quotes and PATCH /api/v1/quotes/:id must pass
 * `verifyProjectContextOwnership`; a refusal is 404 "Project not found" and the write is never
 * attempted. Mocked auth, queries and ownership, so this proves the wiring only — the live-D1
 * re-point behaviour is in rfq-org-scope.test.ts and the §8.A legs RA-681q–r.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockCreateQuoteRequest = vi.fn();
const mockGetQuoteRequests = vi.fn();
const mockGetQuoteRequestById = vi.fn();
const mockUpdateQuoteRequest = vi.fn();
const mockGetQuoteResponsesByQuoteId = vi.fn();
vi.mock("@/lib/quotes/queries", () => ({
  createQuoteRequest: (...args: unknown[]) => mockCreateQuoteRequest(...args),
  getQuoteRequests: (...args: unknown[]) => mockGetQuoteRequests(...args),
  getQuoteRequestById: (...args: unknown[]) => mockGetQuoteRequestById(...args),
  updateQuoteRequest: (...args: unknown[]) => mockUpdateQuoteRequest(...args),
  getQuoteResponsesByQuoteId: (...args: unknown[]) => mockGetQuoteResponsesByQuoteId(...args),
}));

const mockVerifyOwnership = vi.fn();
vi.mock("@/lib/doc-register/ownership", () => ({
  verifyProjectContextOwnership: (...args: unknown[]) => mockVerifyOwnership(...args),
}));

const mockDb = { prepare: vi.fn() };

const PROJECT_ID = "6810c000-0000-4681-8000-0000000000c1";
const RFQ_ID = "ra681-rfq-1";

const MEMBER_ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "team",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const VIEWER_ACTOR = {
  ...MEMBER_ACTOR,
  membershipRole: "viewer",
};

const MEMBER_SCOPE = {
  kind: "org",
  userId: "u_requester",
  orgId: "org_kereru",
  projectAccess: "team",
  role: "member",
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

async function callCreate(body: unknown): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/route");
  const req = new NextRequest("https://kereru.example/api/v1/quotes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return POST(req);
}

async function callPatch(id: string, body: unknown): Promise<Response> {
  const { PATCH } = await import("@/app/api/v1/quotes/[id]/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return PATCH(req, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
  mockCreateQuoteRequest.mockResolvedValue({ id: RFQ_ID, title: "rfq" });
  mockUpdateQuoteRequest.mockResolvedValue({
    quote: { id: RFQ_ID, title: "rfq" },
    error: null,
  });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("EBATT-681 Sprint 3 — A11 project gate on POST /api/v1/quotes", () => {
  it("1: a refused projectId answers 404 and never calls createQuoteRequest", async () => {
    mockAuth.mockResolvedValue(authSuccess(MEMBER_ACTOR));
    mockVerifyOwnership.mockResolvedValue(false);

    const res = await callCreate({
      title: "ra681-plant",
      sourceType: "manual",
      projectId: PROJECT_ID,
    });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Project not found");
    expect(mockCreateQuoteRequest).not.toHaveBeenCalled();
    expect(mockVerifyOwnership).toHaveBeenCalledWith(
      mockDb,
      "kereru",
      PROJECT_ID,
      MEMBER_SCOPE,
    );
  });

  it("2: an accepted projectId creates the RFQ with the same scope", async () => {
    mockAuth.mockResolvedValue(authSuccess(MEMBER_ACTOR));
    mockVerifyOwnership.mockResolvedValue(true);

    const res = await callCreate({
      title: "ra681-rfq-c",
      sourceType: "manual",
      projectId: PROJECT_ID,
    });

    expect(res.status).toBe(201);
    expect(mockVerifyOwnership).toHaveBeenCalledTimes(1);
    expect(mockCreateQuoteRequest).toHaveBeenCalledWith(
      mockDb,
      MEMBER_SCOPE,
      expect.objectContaining({ projectId: PROJECT_ID }),
      null,
    );
  });

  it("3: a POST without projectId skips the gate", async () => {
    mockAuth.mockResolvedValue(authSuccess(MEMBER_ACTOR));

    const res = await callCreate({ title: "ra681-no-project", sourceType: "manual" });

    expect(res.status).toBe(201);
    expect(mockVerifyOwnership).not.toHaveBeenCalled();
    expect(mockCreateQuoteRequest).toHaveBeenCalledTimes(1);
  });

  it("4: a viewer is refused 403 before the gate runs", async () => {
    mockAuth.mockResolvedValue(authSuccess(VIEWER_ACTOR));

    const res = await callCreate({
      title: "ra681-viewer-rfq",
      sourceType: "manual",
      projectId: PROJECT_ID,
    });

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(mockVerifyOwnership).not.toHaveBeenCalled();
    expect(mockCreateQuoteRequest).not.toHaveBeenCalled();
  });

  it("8: a caller with no actor presents the creator scope to the gate", async () => {
    mockAuth.mockResolvedValue(authSuccess(null));
    mockVerifyOwnership.mockResolvedValue(true);

    const res = await callCreate({
      title: "ra681-creator",
      sourceType: "manual",
      projectId: PROJECT_ID,
    });

    expect(res.status).toBe(201);
    expect(mockVerifyOwnership).toHaveBeenCalledWith(mockDb, "kereru", PROJECT_ID, {
      kind: "creator",
      userId: "u_requester",
    });
  });
});

describe("EBATT-681 Sprint 3 — A11 project gate on PATCH /api/v1/quotes/:id", () => {
  it("5: a refused projectId answers 404 and never calls updateQuoteRequest", async () => {
    mockAuth.mockResolvedValue(authSuccess(MEMBER_ACTOR));
    mockVerifyOwnership.mockResolvedValue(false);

    const res = await callPatch(RFQ_ID, { projectId: PROJECT_ID });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.message).toBe("Project not found");
    expect(mockUpdateQuoteRequest).not.toHaveBeenCalled();
  });

  it("6: an accepted projectId passes the gate's own scope object to updateQuoteRequest", async () => {
    mockAuth.mockResolvedValue(authSuccess(MEMBER_ACTOR));
    mockVerifyOwnership.mockResolvedValue(true);

    const res = await callPatch(RFQ_ID, { projectId: PROJECT_ID });

    expect(res.status).toBe(200);
    expect(mockVerifyOwnership).toHaveBeenCalledTimes(1);
    expect(mockUpdateQuoteRequest).toHaveBeenCalledTimes(1);
    const [db, id, scope] = mockUpdateQuoteRequest.mock.calls[0];
    expect(db).toBe(mockDb);
    expect(id).toBe(RFQ_ID);
    expect(scope).toBe(mockVerifyOwnership.mock.calls[0][3]);
    expect(scope).toEqual(MEMBER_SCOPE);
  });

  it("7: a detach (projectId: null) and a plain PATCH skip the gate", async () => {
    mockAuth.mockResolvedValue(authSuccess(MEMBER_ACTOR));

    const detached = await callPatch(RFQ_ID, { projectId: null });
    expect(detached.status).toBe(200);

    const plain = await callPatch(RFQ_ID, { title: "ra681-renamed" });
    expect(plain.status).toBe(200);

    expect(mockVerifyOwnership).not.toHaveBeenCalled();
    expect(mockUpdateQuoteRequest).toHaveBeenCalledTimes(2);
  });
});

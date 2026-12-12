/**
 * EBATT-679 Sprint 2 (A7, A9): POST /api/v1/quotes resolves a picked standard system server-side.
 *
 * A `standardSystemId` is accepted only on a DCSC request and only when the resolver confirms a
 * published row; every refusal is one 400 and nothing is written. The stored pair is the resolver's
 * (a client-sent version is stripped by Zod). Refusal order is viewer 403 → project 404 →
 * standard-system 400. Mocked auth, queries, ownership and resolver, so this proves the wiring
 * only — the real SQL is in standard-system-create.test.ts and the §8.A legs RA-679a–c.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DCSC_RFQ_SOURCE, IEEE485_RFQ_SOURCE } from "../../../scripts/lib/rfq-premises";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockCreateQuoteRequest = vi.fn();
vi.mock("@/lib/quotes/queries", () => ({
  createQuoteRequest: (...args: unknown[]) => mockCreateQuoteRequest(...args),
  getQuoteRequests: vi.fn(),
}));

const mockVerifyOwnership = vi.fn();
vi.mock("@/lib/doc-register/ownership", () => ({
  verifyProjectContextOwnership: (...args: unknown[]) => mockVerifyOwnership(...args),
}));

const mockResolve = vi.fn();
vi.mock("@/lib/quotes/standard-system", () => ({
  STANDARD_SYSTEM_SOURCE_TYPE: "dcsc_configurator",
  resolvePublishedStandardSystem: (...args: unknown[]) => mockResolve(...args),
}));

const mockReadOrigin = vi.fn();
vi.mock("@/lib/project-context/dc-origin", () => ({
  readProjectDcOrigin: (...args: unknown[]) => mockReadOrigin(...args),
}));

const mockDb = { prepare: vi.fn() };

const PROJECT_ID = "6790c000-0000-4679-8000-0000000000c1";
const RFQ_ID = "ra679-rfq-1";
const REFUSAL =
  "standardSystemId must name a published standard system on a DC System Configurator request";

const MEMBER_ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "team",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const VIEWER_ACTOR = { ...MEMBER_ACTOR, membershipRole: "viewer" };

const MEMBER_SCOPE = {
  kind: "org",
  userId: "u_requester",
  orgId: "org_kereru",
  projectAccess: "team",
  role: "member",
};

function authSuccess(actor: unknown): unknown {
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

async function expectRefusal(res: Response): Promise<void> {
  expect(res.status).toBe(400);
  const body = await res.json();
  expect(body.success).toBe(false);
  expect(body.error.type).toBe("validation_error");
  expect(body.error.message).toBe(REFUSAL);
  expect(mockCreateQuoteRequest).not.toHaveBeenCalled();
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
  mockAuth.mockResolvedValue(authSuccess(MEMBER_ACTOR));
  mockResolve.mockResolvedValue({ id: 7, version: 3 });
  mockCreateQuoteRequest.mockResolvedValue({ id: RFQ_ID });
  mockReadOrigin.mockResolvedValue(null);
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("EBATT-679 Sprint 2 — standard-system resolution on POST /api/v1/quotes", () => {
  it("1: refuses a standardSystemId on a non-DCSC source type without resolving", async () => {
    const res = await callCreate({ title: "ra679-manual", sourceType: "manual", standardSystemId: 7 });

    await expectRefusal(res);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("2: refuses with the same message when the resolver finds no published row", async () => {
    mockResolve.mockResolvedValue(null);

    const res = await callCreate({
      title: "ra679-hidden",
      sourceType: "dcsc_configurator",
      standardSystemId: 7,
    });

    await expectRefusal(res);
    expect(mockResolve).toHaveBeenCalledWith(mockDb, 7);
  });

  it("3: stores the resolver's id and version and ignores a client-sent version", async () => {
    const res = await callCreate({
      title: "ra679-picked",
      sourceType: "dcsc_configurator",
      sourceDataJson: JSON.stringify(DCSC_RFQ_SOURCE),
      standardSystemId: 7,
      standardSystemVersion: 99,
    });

    expect(res.status).toBe(201);
    expect(mockResolve).toHaveBeenCalledWith(mockDb, 7);
    expect(mockCreateQuoteRequest).toHaveBeenCalledTimes(1);
    const [db, scope, data, ref] = mockCreateQuoteRequest.mock.calls[0];
    expect(db).toBe(mockDb);
    expect(scope).toEqual(MEMBER_SCOPE);
    expect(data).not.toHaveProperty("standardSystemVersion");
    expect(ref).toEqual({ id: 7, version: 3 });
  });

  it("4: a request without standardSystemId skips the resolver and passes null", async () => {
    const res = await callCreate({
      title: "ra679-plain",
      sourceType: "dcsc_configurator",
      sourceDataJson: JSON.stringify(DCSC_RFQ_SOURCE),
    });

    expect(res.status).toBe(201);
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockCreateQuoteRequest).toHaveBeenCalledWith(
      mockDb,
      MEMBER_SCOPE,
      expect.objectContaining({ title: "ra679-plain" }),
      null,
    );
  });

  it("5: a viewer is refused 403 before the resolver runs", async () => {
    mockAuth.mockResolvedValue(authSuccess(VIEWER_ACTOR));

    const res = await callCreate({
      title: "ra679-viewer",
      sourceType: "dcsc_configurator",
      standardSystemId: 7,
    });

    expect(res.status).toBe(403);
    expect((await res.json()).error.type).toBe("authorization_error");
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockCreateQuoteRequest).not.toHaveBeenCalled();
  });

  it("6: a refused projectId answers 404 before the resolver runs", async () => {
    mockVerifyOwnership.mockResolvedValue(false);

    const res = await callCreate({
      title: "ra679-foreign-project",
      sourceType: "dcsc_configurator",
      projectId: PROJECT_ID,
      standardSystemId: 7,
    });

    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Project not found");
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockCreateQuoteRequest).not.toHaveBeenCalled();
  });
});

describe("EBATT-684 Sprint 6 — derived origin on POST /api/v1/quotes", () => {
  it("1: an equipment_rack RFQ on an escalated project stores the project's origin pair", async () => {
    mockVerifyOwnership.mockResolvedValue(true);
    mockReadOrigin.mockResolvedValue({ standardSystemId: 684001, version: 2 });

    const res = await callCreate({ title: "ra684-f", sourceType: "equipment_rack", projectId: PROJECT_ID });

    expect(res.status).toBe(201);
    expect(mockReadOrigin).toHaveBeenCalledWith(mockDb, PROJECT_ID, MEMBER_SCOPE);
    expect(mockCreateQuoteRequest.mock.calls[0][3]).toEqual({ id: 684001, version: 2 });
  });

  it("2: an equipment_rack RFQ on a project without an origin passes null", async () => {
    mockVerifyOwnership.mockResolvedValue(true);

    const res = await callCreate({ title: "ra684-i", sourceType: "equipment_rack", projectId: PROJECT_ID });

    expect(res.status).toBe(201);
    expect(mockReadOrigin).toHaveBeenCalledTimes(1);
    expect(mockCreateQuoteRequest.mock.calls[0][3]).toBeNull();
  });

  it("3: a client standardSystemId on an equipment_rack RFQ is refused before the origin read", async () => {
    mockVerifyOwnership.mockResolvedValue(true);

    const res = await callCreate({
      title: "ra684-client-pair",
      sourceType: "equipment_rack",
      projectId: PROJECT_ID,
      standardSystemId: 7,
    });

    await expectRefusal(res);
    expect(mockReadOrigin).not.toHaveBeenCalled();
  });

  it("4: a non-derived source type with a projectId skips the origin read", async () => {
    mockVerifyOwnership.mockResolvedValue(true);

    const res = await callCreate({
      title: "ra684-ieee",
      sourceType: "ieee485_calculator",
      sourceDataJson: JSON.stringify(IEEE485_RFQ_SOURCE),
      projectId: PROJECT_ID,
    });

    expect(res.status).toBe(201);
    expect(mockReadOrigin).not.toHaveBeenCalled();
    expect(mockCreateQuoteRequest.mock.calls[0][3]).toBeNull();
  });

  it("5: an origin read failure is a 500 and no RFQ is created", async () => {
    mockVerifyOwnership.mockResolvedValue(true);
    mockReadOrigin.mockRejectedValue(new Error("D1_ERROR: boom"));

    const res = await callCreate({ title: "ra684-d1", sourceType: "equipment_rack", projectId: PROJECT_ID });

    expect(res.status).toBe(500);
    expect(mockCreateQuoteRequest).not.toHaveBeenCalled();
  });
});

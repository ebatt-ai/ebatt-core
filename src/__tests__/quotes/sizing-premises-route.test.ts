/**
 * EBATT-766 Sprint 4 (#725, ruling J1): POST /api/v1/quotes refuses an RFQ from a sizing tool
 * (`ieee485_calculator`, `dcsc_configurator`) that does not carry its typed premises, with one
 * 400 naming each missing premise; every other source type is unchanged (X5). The refusal runs
 * after the viewer 403 → project 404 → standard-system 400 order. Mocked auth, queries, ownership,
 * resolver and origin read; `@/lib/quotes/sizing-premises` is real (the unit under test). The
 * §8.A probe scripts/verify-rfq-sizing-premises.ts proves the same contract on a Workers preview.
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

const RFQ_ID = "ra766-rfq-1";
const STANDARD_SYSTEM_REFUSAL =
  "standardSystemId must name a published standard system on a DC System Configurator request";
const PREMISES_REFUSAL = "Sizing premises missing or invalid";

const MEMBER_ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "team",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const VIEWER_ACTOR = { ...MEMBER_ACTOR, membershipRole: "viewer" };

const { loadProfile: _noProfile, ...IEEE485_NO_PROFILE } = IEEE485_RFQ_SOURCE;
const { depthOfDischargePercent: _noDod, ...DCSC_NO_DOD } = DCSC_RFQ_SOURCE;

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

/** Asserts a 400 validation_error with `message` and that nothing was created; returns the body
 *  (`any`: the envelope is untyped JSON and each case reads the one field it checks). */
async function expectPremiseRefusal(res: Response, message: string): Promise<Record<string, any>> {
  expect(res.status).toBe(400);
  const body = await res.json();
  expect(body.success).toBe(false);
  expect(body.error.type).toBe("validation_error");
  expect(body.error.message).toBe(message);
  expect(mockCreateQuoteRequest).not.toHaveBeenCalled();
  return body;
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

describe("EBATT-766 Sprint 4 — sizing premises on POST /api/v1/quotes", () => {
  it("should refuse an ieee485_calculator RFQ without loadProfile and name it", async () => {
    const res = await callCreate({
      title: "ra766-no-profile",
      sourceType: "ieee485_calculator",
      sourceDataJson: JSON.stringify(IEEE485_NO_PROFILE),
    });

    const body = await expectPremiseRefusal(res, `${PREMISES_REFUSAL}: loadProfile`);
    expect(body.error.details.issues[0].path).toBe("loadProfile");
  });

  it("should create an ieee485_calculator RFQ with all four premises and pass sourceDataJson unchanged", async () => {
    const sourceDataJson = JSON.stringify(IEEE485_RFQ_SOURCE);

    const res = await callCreate({ title: "ra766-ieee", sourceType: "ieee485_calculator", sourceDataJson });

    expect(res.status).toBe(201);
    expect(mockCreateQuoteRequest).toHaveBeenCalledTimes(1);
    expect(mockCreateQuoteRequest.mock.calls[0][2].sourceDataJson).toBe(sourceDataJson);
  });

  it.each([
    ["absent", undefined],
    ["unparseable", "{not json"],
  ])("should refuse a dcsc_configurator RFQ whose sourceDataJson is %s", async (_label, sourceDataJson) => {
    const res = await callCreate({ title: "ra766-dcsc-none", sourceType: "dcsc_configurator", sourceDataJson });

    await expectPremiseRefusal(res, `${PREMISES_REFUSAL}: sourceDataJson`);
  });

  it("should refuse a dcsc_configurator RFQ without depthOfDischargePercent and name only it", async () => {
    const res = await callCreate({
      title: "ra766-dcsc-no-dod",
      sourceType: "dcsc_configurator",
      sourceDataJson: JSON.stringify(DCSC_NO_DOD),
    });

    await expectPremiseRefusal(res, `${PREMISES_REFUSAL}: depthOfDischargePercent`);
  });

  it.each(["manual", "h2_venting_calculator", "equipment_rack"])(
    "should create a %s RFQ with no sourceDataJson (non-sizing types are not gated)",
    async (sourceType) => {
      const res = await callCreate({ title: `ra766-${sourceType}`, sourceType });

      expect(res.status).toBe(201);
      expect(mockCreateQuoteRequest).toHaveBeenCalledTimes(1);
    },
  );

  it("should keep the standard-system refusal ahead of the premise check", async () => {
    mockResolve.mockResolvedValue(null);

    const res = await callCreate({ title: "ra766-hidden", sourceType: "dcsc_configurator", standardSystemId: 7 });

    await expectPremiseRefusal(res, STANDARD_SYSTEM_REFUSAL);
  });

  it("should keep the viewer 403 ahead of the premise check", async () => {
    mockAuth.mockResolvedValue(authSuccess(VIEWER_ACTOR));

    const res = await callCreate({ title: "ra766-viewer", sourceType: "dcsc_configurator" });

    expect(res.status).toBe(403);
    expect((await res.json()).error.type).toBe("authorization_error");
    expect(mockCreateQuoteRequest).not.toHaveBeenCalled();
  });

  it.each([
    ["ieee485_calculator", IEEE485_RFQ_SOURCE],
    ["dcsc_configurator", DCSC_RFQ_SOURCE],
  ])("should create a %s RFQ from the Sprint 3 probe fixture", async (sourceType, source) => {
    const res = await callCreate({ title: "ra766-fixture", sourceType, sourceDataJson: JSON.stringify(source) });

    expect(res.status).toBe(201);
    expect(mockCreateQuoteRequest).toHaveBeenCalledTimes(1);
  });

  it("should refuse an ieee485_calculator RFQ whose calculationType is not ieee485 and name it", async () => {
    const res = await callCreate({
      title: "ra766-wrong-type",
      sourceType: "ieee485_calculator",
      sourceDataJson: JSON.stringify({ ...IEEE485_RFQ_SOURCE, calculationType: "manual" }),
    });

    await expectPremiseRefusal(res, `${PREMISES_REFUSAL}: calculationType`);
  });
});

/**
 * EBATT-681 (MT-P1B-S3) Sprint 4 (= spec §5 "Sprint 3"): the remaining buyer-side RFQ readers.
 *
 * The compare and match routes must resolve the RFQ through the caller's scope, not the bare
 * creator id: a `team` teammate sees it, an `own` teammate and another org get 404. The match
 * preview is a read, so a `viewer` with `team` access gets it too (submit stays write-gated).
 *
 * Mocked-auth convention copied from src/__tests__/quotes/rfq-org-routes.test.ts; the live-D1
 * behaviour is proved by rfq-org-scope.test.ts and the §8.A legs RA-681k–l, not here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
const mockRequestTenant = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
  requestTenant: (...args: unknown[]) => mockRequestTenant(...args),
}));

const mockGetQuoteRequestById = vi.fn();
const mockGetQuoteResponsesByQuoteId = vi.fn();
vi.mock("@/lib/quotes/queries", () => ({
  getQuoteRequestById: (...args: unknown[]) => mockGetQuoteRequestById(...args),
  getQuoteResponsesByQuoteId: (...args: unknown[]) => mockGetQuoteResponsesByQuoteId(...args),
}));

const mockLoadSiteOwnerFacts = vi.fn();
const mockResolveRfqRouting = vi.fn();
const mockDescribeRfqRouting = vi.fn();
const mockIsOwnerRouted = vi.fn();
const mockApplyPublisherRouting = vi.fn();
const mockPublisherRoutingSummary = vi.fn();
const mockToStoredStandardSystemRef = vi.fn();
const mockStandardSystemRelation = vi.fn();
const mockLoadDerivedPublisherInvitation = vi.fn();
vi.mock("@/lib/quotes/routing", () => ({
  loadSiteOwnerFacts: (...args: unknown[]) => mockLoadSiteOwnerFacts(...args),
  resolveRfqRouting: (...args: unknown[]) => mockResolveRfqRouting(...args),
  describeRfqRouting: (...args: unknown[]) => mockDescribeRfqRouting(...args),
  isOwnerRouted: (...args: unknown[]) => mockIsOwnerRouted(...args),
  // EBATT-679 Sprint 3: the match route upgrades the site block to publisher routing.
  applyPublisherRouting: (...args: unknown[]) => mockApplyPublisherRouting(...args),
  publisherRoutingSummary: (...args: unknown[]) => mockPublisherRoutingSummary(...args),
  toStoredStandardSystemRef: (...args: unknown[]) => mockToStoredStandardSystemRef(...args),
  // EBATT-684 Sprint 5: the relation gate and the derived publisher invitation.
  isInvitationRouted: (block: { mode: string }) => block.mode !== "platform",
  standardSystemRelation: (...args: unknown[]) => mockStandardSystemRelation(...args),
  loadDerivedPublisherInvitation: (...args: unknown[]) => mockLoadDerivedPublisherInvitation(...args),
}));

// comparison-engine imports `server-only`; these legs stop before it (draft → 409, null → 404).
vi.mock("@/lib/quotes/comparison-engine", () => ({
  compareQuoteResponses: vi.fn(),
}));

const mockBuildMatchCriteriaFromQuote = vi.fn();
const mockMatchManufacturersForQuote = vi.fn();
vi.mock("@/lib/quotes/matching", () => ({
  buildMatchCriteriaFromQuote: (...args: unknown[]) => mockBuildMatchCriteriaFromQuote(...args),
  matchManufacturersForQuote: (...args: unknown[]) => mockMatchManufacturersForQuote(...args),
}));

const DB = { prepare: vi.fn() };
const QUOTE_ID = "ra681-rfq-a";
const ROUTING_BLOCK = {
  mode: "platform",
  inviteeOrgId: null,
  reason: null,
  siteOwnerName: null,
  publisherName: null,
};
const PUBLISHER_BLOCK = {
  mode: "publisher_routed",
  inviteeOrgId: "org_kereru",
  reason: "selected_publisher",
  siteOwnerName: null,
  publisherName: "Kereru Power",
};

const TEAM_ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "team",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const VIEWER_ACTOR = {
  ...TEAM_ACTOR,
  membershipRole: "viewer",
};

function authSuccess(actor: unknown) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "ra681-b",
      email: "ra681-b@e2e.invalid",
      tenantId: "kereru",
      role: "user",
      rateLimitTier: "free",
      actor,
    },
    tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
  };
}

async function callCompare(id: string): Promise<Response> {
  const { GET } = await import("@/app/api/v1/quotes/[id]/compare/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/compare`);
  return GET(req, { params: Promise.resolve({ id }) });
}

async function callMatch(id: string): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/match/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/match`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB } };
  mockRequestTenant.mockReturnValue({ id: "kereru" });
  mockLoadSiteOwnerFacts.mockResolvedValue({ orgId: null, orgName: null, capabilities: [] });
  mockResolveRfqRouting.mockReturnValue({ mode: "platform", inviteeOrgId: null, reason: null });
  mockDescribeRfqRouting.mockReturnValue(ROUTING_BLOCK);
  mockIsOwnerRouted.mockReturnValue(false);
  mockApplyPublisherRouting.mockImplementation(async (_db: unknown, block: unknown) => block);
  mockPublisherRoutingSummary.mockImplementation(
    (name: string | null) => `Publisher routing: this request goes to ${name}`,
  );
  mockToStoredStandardSystemRef.mockReturnValue(null);
  mockStandardSystemRelation.mockReturnValue(null);
  mockLoadDerivedPublisherInvitation.mockResolvedValue(null);
  mockBuildMatchCriteriaFromQuote.mockReturnValue({});
  mockMatchManufacturersForQuote.mockResolvedValue({ matches: [], totalCandidates: 0 });
  mockGetQuoteResponsesByQuoteId.mockResolvedValue([]);
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("EBATT-681 Sprint 4 — compare and match read scope", () => {
  it("1: compare passes the teammate's org scope to getQuoteRequestById", async () => {
    mockAuth.mockResolvedValue(authSuccess(TEAM_ACTOR));
    mockGetQuoteRequestById.mockResolvedValue({ id: QUOTE_ID, status: "draft" });

    const res = await callCompare(QUOTE_ID);
    expect(res.status).toBe(409);

    expect(mockGetQuoteRequestById).toHaveBeenCalledTimes(1);
    expect(mockGetQuoteRequestById).toHaveBeenCalledWith(DB, QUOTE_ID, {
      kind: "org",
      userId: "ra681-b",
      orgId: "org_kereru",
      projectAccess: "team",
      role: "member",
    });
  });

  it("2: compare answers 404 for a row outside the scope and never reads responses", async () => {
    mockAuth.mockResolvedValue(authSuccess(TEAM_ACTOR));
    mockGetQuoteRequestById.mockResolvedValue(null);

    const res = await callCompare(QUOTE_ID);
    expect(res.status).toBe(404);

    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Quote request not found");
    expect(mockGetQuoteResponsesByQuoteId).not.toHaveBeenCalled();
  });

  it("3: compare keeps the 409 branch for a draft the scope can see", async () => {
    mockAuth.mockResolvedValue(authSuccess(TEAM_ACTOR));
    mockGetQuoteRequestById.mockResolvedValue({ id: QUOTE_ID, status: "draft" });

    const res = await callCompare(QUOTE_ID);
    expect(res.status).toBe(409);

    const body = await res.json();
    expect(body.error.message).toContain("to compare");
    expect(mockGetQuoteResponsesByQuoteId).not.toHaveBeenCalled();
  });

  it("4: compare falls back to the creator scope when the context has no actor", async () => {
    mockAuth.mockResolvedValue(authSuccess(null));
    mockGetQuoteRequestById.mockResolvedValue({ id: QUOTE_ID, status: "draft" });

    const res = await callCompare(QUOTE_ID);
    expect(res.status).toBe(409);

    expect(mockGetQuoteRequestById).toHaveBeenCalledWith(DB, QUOTE_ID, {
      kind: "creator",
      userId: "ra681-b",
    });
  });

  it("5: match passes the teammate's org scope and answers 404 for a row outside it", async () => {
    mockAuth.mockResolvedValue(authSuccess(TEAM_ACTOR));
    mockGetQuoteRequestById.mockResolvedValue({ id: QUOTE_ID, status: "draft" });

    const ok = await callMatch(QUOTE_ID);
    expect(ok.status).toBe(200);
    expect(mockGetQuoteRequestById).toHaveBeenCalledWith(DB, QUOTE_ID, {
      kind: "org",
      userId: "ra681-b",
      orgId: "org_kereru",
      projectAccess: "team",
      role: "member",
    });

    mockGetQuoteRequestById.mockClear();
    mockGetQuoteRequestById.mockResolvedValue(null);
    const denied = await callMatch(QUOTE_ID);
    expect(denied.status).toBe(404);
    const body = await denied.json();
    expect(body.error.message).toBe("Quote request not found");
  });

  it("6: match gives a viewer the read-only preview (read mode by design)", async () => {
    mockAuth.mockResolvedValue(authSuccess(VIEWER_ACTOR));
    mockGetQuoteRequestById.mockResolvedValue({ id: QUOTE_ID, status: "draft" });

    const res = await callMatch(QUOTE_ID);
    expect(res.status).toBe(200);

    expect(mockGetQuoteRequestById).toHaveBeenCalledWith(DB, QUOTE_ID, {
      kind: "org",
      userId: "ra681-b",
      orgId: "org_kereru",
      projectAccess: "team",
      role: "viewer",
    });
  });
});

describe("EBATT-679 Sprint 3 — match preview on the publisher path", () => {
  it("returns no matches and never runs platform matching when the block is publisher_routed", async () => {
    mockAuth.mockResolvedValue(authSuccess(TEAM_ACTOR));
    mockGetQuoteRequestById.mockResolvedValue({ id: QUOTE_ID, status: "draft" });
    mockDescribeRfqRouting.mockReturnValue(PUBLISHER_BLOCK);
    mockIsOwnerRouted.mockReturnValue(false);

    const res = await callMatch(QUOTE_ID);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.matches).toEqual([]);
    expect(body.result.totalCandidates).toBe(0);
    expect(body.result.routing.mode).toBe("publisher_routed");
    expect(body.result.routing.publisherName).toBe("Kereru Power");
    expect(body.result.filtersSummary).toContain("Kereru Power");
    expect(mockPublisherRoutingSummary).toHaveBeenCalledWith("Kereru Power");
    expect(mockMatchManufacturersForQuote).not.toHaveBeenCalled();
  });
});

describe("EBATT-684 Sprint 5 — match preview for a derived design", () => {
  const REF = { id: 679001, version: 2, rfqCreatedAt: 1760000000 };
  const PAIRED_QUOTE = {
    id: QUOTE_ID,
    status: "draft",
    standardSystemId: 679001,
    standardSystemVersion: 2,
    createdAt: 1760000000,
  };

  it("10: an equipment_rack RFQ keeps platform matching and names the origin publisher", async () => {
    mockAuth.mockResolvedValue(authSuccess(TEAM_ACTOR));
    mockGetQuoteRequestById.mockResolvedValue({ ...PAIRED_QUOTE, sourceType: "equipment_rack" });
    mockToStoredStandardSystemRef.mockReturnValue(REF);
    mockStandardSystemRelation.mockReturnValue("derived");
    mockLoadDerivedPublisherInvitation.mockResolvedValue({
      inviteeOrgId: "org_kereru",
      reason: "derived_from_publisher",
      publisherName: "Kereru Power",
    });
    mockMatchManufacturersForQuote.mockResolvedValue({
      matches: [{ manufacturerId: 7 }],
      totalCandidates: 1,
      filtersSummary: "Vendor type: dc_system.",
    });

    const res = await callMatch(QUOTE_ID);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(mockStandardSystemRelation).toHaveBeenCalledWith("equipment_rack");
    expect(mockApplyPublisherRouting).toHaveBeenCalledWith(DB, ROUTING_BLOCK, null);
    expect(mockLoadDerivedPublisherInvitation).toHaveBeenCalledWith(DB, ROUTING_BLOCK, REF);
    expect(body.result.matches).toEqual([{ manufacturerId: 7 }]);
    expect(body.result.totalCandidates).toBe(1);
    expect(body.result.routing).toEqual({ ...ROUTING_BLOCK, derivedPublisherName: "Kereru Power" });
    expect(body.result.filtersSummary).toBe(
      "Vendor type: dc_system. The publisher of the standard system this design started from, " +
        "Kereru Power, is also invited.",
    );
  });

  it("11: the DCSC quote is still publisher-routed with the unchanged block", async () => {
    mockAuth.mockResolvedValue(authSuccess(TEAM_ACTOR));
    mockGetQuoteRequestById.mockResolvedValue({ ...PAIRED_QUOTE, sourceType: "dcsc_configurator" });
    mockToStoredStandardSystemRef.mockReturnValue(REF);
    mockStandardSystemRelation.mockReturnValue("selected");
    mockApplyPublisherRouting.mockResolvedValue(PUBLISHER_BLOCK);

    const res = await callMatch(QUOTE_ID);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(mockApplyPublisherRouting).toHaveBeenCalledWith(DB, ROUTING_BLOCK, REF);
    expect(body.result.routing).toEqual(PUBLISHER_BLOCK);
    expect(body.result.routing).not.toHaveProperty("derivedPublisherName");
    expect(body.result.filtersSummary).toBe("Publisher routing: this request goes to Kereru Power");
    expect(mockLoadDerivedPublisherInvitation).not.toHaveBeenCalled();
    expect(mockMatchManufacturersForQuote).not.toHaveBeenCalled();
  });
});

/**
 * EBATT-896 (BS_S3) Sprint 1, cases 6–10: the submit and match routes refuse a siteVendorOnly
 * site that cannot route to its owner, and keep today's behaviour everywhere else.
 *
 * The module under test is the real @/lib/quotes/site-vendor-scope; routing, queries, matching and
 * the two notification modules are mocked with the convention of quotes/rfq-reader-scope.test.ts.
 * Setting-on tenants must not be `ebatt`: rule 1 pins that id to the defaults.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";
import type { RoutingDecision } from "@/lib/quotes/routing";

const mockAuth = vi.fn();
const mockRequestTenant = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
  requestTenant: (...args: unknown[]) => mockRequestTenant(...args),
}));

const mockSubmitQuoteRequest = vi.fn();
const mockGetQuoteRequestById = vi.fn();
vi.mock("@/lib/quotes/queries", () => ({
  submitQuoteRequest: (...args: unknown[]) => mockSubmitQuoteRequest(...args),
  getQuoteRequestById: (...args: unknown[]) => mockGetQuoteRequestById(...args),
}));

const mockLoadSiteOwnerFacts = vi.fn();
const mockResolveRfqRouting = vi.fn();
const mockDescribeRfqRouting = vi.fn();
const mockApplyPublisherRouting = vi.fn();
const mockPublisherRoutingSummary = vi.fn();
const mockToStoredStandardSystemRef = vi.fn();
const mockStandardSystemRelation = vi.fn();
const mockLoadDerivedPublisherInvitation = vi.fn();
/** The real owner-routing predicate, so the real scope module sees the fixture's truth. */
function realIsOwnerRouted(decision: RoutingDecision): boolean {
  return decision.mode === "owner_only" && decision.inviteeOrgId !== null && decision.reason !== null;
}
vi.mock("@/lib/quotes/routing", () => ({
  loadSiteOwnerFacts: (...args: unknown[]) => mockLoadSiteOwnerFacts(...args),
  resolveRfqRouting: (...args: unknown[]) => mockResolveRfqRouting(...args),
  describeRfqRouting: (...args: unknown[]) => mockDescribeRfqRouting(...args),
  isOwnerRouted: realIsOwnerRouted,
  applyPublisherRouting: (...args: unknown[]) => mockApplyPublisherRouting(...args),
  publisherRoutingSummary: (...args: unknown[]) => mockPublisherRoutingSummary(...args),
  toStoredStandardSystemRef: (...args: unknown[]) => mockToStoredStandardSystemRef(...args),
  standardSystemRelation: (...args: unknown[]) => mockStandardSystemRelation(...args),
  isInvitationRouted: (block: RoutingDecision) => realIsOwnerRouted(block),
  loadDerivedPublisherInvitation: (...args: unknown[]) => mockLoadDerivedPublisherInvitation(...args),
}));

const mockBuildMatchCriteriaFromQuote = vi.fn();
const mockMatchManufacturersForQuote = vi.fn();
vi.mock("@/lib/quotes/matching", () => ({
  buildMatchCriteriaFromQuote: (...args: unknown[]) => mockBuildMatchCriteriaFromQuote(...args),
  matchManufacturersForQuote: (...args: unknown[]) => mockMatchManufacturersForQuote(...args),
}));

const mockLoadRfqNotificationTargets = vi.fn();
vi.mock("@/lib/quotes/rfq-recipients", () => ({
  loadRfqNotificationTargets: (...args: unknown[]) => mockLoadRfqNotificationTargets(...args),
}));

const mockNotifyRfqRecipients = vi.fn();
vi.mock("@/lib/quotes/vendor-notify", () => ({
  notifyRfqRecipients: (...args: unknown[]) => mockNotifyRfqRecipients(...args),
}));

const DB = { prepare: vi.fn() };
const QUOTE_ID = "ra896-rfq";
const S13 = "This site cannot send quote requests at the moment. Nothing was sent.";

const SETTING_ON = { ...DEFAULT_SITE_SETTINGS, siteVendorOnly: true };
const ON_TENANT = {
  id: "ra-bs-vo",
  domain: "ra-bs-vo.test",
  corsOrigin: "https://ra-bs-vo.test",
  siteSettings: SETTING_ON,
};
const OFF_TENANT = {
  id: "kereru",
  domain: "kereru.example",
  corsOrigin: "https://kereru.example",
};

const ACTOR = {
  org: { id: "org_ra_bs_vo", slug: "ra-bs-vo", kind: "business", name: "RA BS Vendor Owner" },
  membershipRole: "member",
  projectAccess: "team",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const PLATFORM_DECISION: RoutingDecision = { mode: "platform", inviteeOrgId: null, reason: null };
const OWNER_DECISION: RoutingDecision = {
  mode: "owner_only",
  inviteeOrgId: "org_ra_bs_vo",
  reason: "site_owner",
};

const PLATFORM_BLOCK = {
  ...PLATFORM_DECISION,
  siteOwnerName: null,
  publisherName: null,
};
const OWNER_BLOCK = {
  ...OWNER_DECISION,
  siteOwnerName: "RA BS Vendor Owner",
  publisherName: null,
};

const DRAFT_QUOTE = {
  id: QUOTE_ID,
  status: "draft",
  sourceType: "manual",
  chemistry: null,
  systemVoltage: null,
  minCapacityAh: null,
  deliveryRegion: null,
  quantity: 1,
  createdAt: 1760000000,
  standardSystemId: null,
  standardSystemVersion: null,
};

const SUBMIT_RESULT = {
  quote: { id: QUOTE_ID, status: "submitted" },
  matchResults: { matches: [], totalCandidates: 0, filtersSummary: "" },
  manufacturersNotified: 0,
  manufacturersMatched: 0,
  invitationsCreated: 1,
  routingMode: "owner_only",
  routing: OWNER_BLOCK,
};

function authSuccess(tenant: typeof ON_TENANT | typeof OFF_TENANT, actor: unknown = ACTOR) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "ra896-buyer",
      email: "ra896-buyer@e2e.invalid",
      tenantId: tenant.id,
      role: "user",
      rateLimitTier: "free",
      actor,
    },
    tenant,
  };
}

async function callSubmit(id = QUOTE_ID): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/submit/route");
  const request = new NextRequest(`https://${ON_TENANT.domain}/api/v1/quotes/${id}/submit`, {
    method: "POST",
  });
  return POST(request, { params: Promise.resolve({ id }) });
}

async function callMatch(id = QUOTE_ID): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/match/route");
  const request = new NextRequest(`https://${ON_TENANT.domain}/api/v1/quotes/${id}/match`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  return POST(request, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB },
  };
  mockRequestTenant.mockImplementation((auth: { tenant: unknown }) => auth.tenant);
  mockLoadSiteOwnerFacts.mockResolvedValue({
    orgId: "org_ra_bs_vo",
    orgName: "RA BS Vendor Owner",
    capabilities: ["C2"],
  });
  mockResolveRfqRouting.mockReturnValue(PLATFORM_DECISION);
  mockDescribeRfqRouting.mockReturnValue(PLATFORM_BLOCK);
  mockApplyPublisherRouting.mockImplementation(async (_db: unknown, block: unknown) => block);
  mockPublisherRoutingSummary.mockImplementation(
    (name: string | null) => `Publisher routing: this request goes to ${name}`,
  );
  mockToStoredStandardSystemRef.mockReturnValue(null);
  mockStandardSystemRelation.mockReturnValue(null);
  mockLoadDerivedPublisherInvitation.mockResolvedValue(null);
  mockBuildMatchCriteriaFromQuote.mockReturnValue({ vendorTypes: ["battery", "both"] });
  mockMatchManufacturersForQuote.mockResolvedValue({
    matches: [],
    totalCandidates: 0,
    filtersSummary: "platform filters",
  });
  mockSubmitQuoteRequest.mockResolvedValue({ result: SUBMIT_RESULT, error: null });
  mockLoadRfqNotificationTargets.mockResolvedValue(null);
  mockNotifyRfqRecipients.mockResolvedValue({
    sentCount: 0,
    manufacturersNotified: 0,
    operatorAlerted: false,
  });
  mockGetQuoteRequestById.mockResolvedValue(DRAFT_QUOTE);
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("EBATT-896 case 6 — submit refused when a vendor-only site would platform-route", () => {
  it("answers 409 S-13 and calls neither the writer nor the notifier", async () => {
    mockAuth.mockResolvedValue(authSuccess(ON_TENANT));
    mockResolveRfqRouting.mockReturnValue(PLATFORM_DECISION);

    const response = await callSubmit();
    expect(response.status).toBe(409);

    const body = (await response.json()) as {
      success: boolean;
      error: { message: string; details?: Record<string, unknown> };
    };
    expect(body.success).toBe(false);
    expect(body.error.message).toBe(S13);
    expect(body.error.details).toEqual({ reason: "site_vendor_only" });

    expect(mockSubmitQuoteRequest).not.toHaveBeenCalled();
    expect(mockLoadRfqNotificationTargets).not.toHaveBeenCalled();
    expect(mockNotifyRfqRecipients).not.toHaveBeenCalled();
  });
});

describe("EBATT-896 case 7 — submit unchanged on an owner-routed siteVendorOnly site", () => {
  it("answers 200 and passes today's routing block to submitQuoteRequest", async () => {
    mockAuth.mockResolvedValue(authSuccess(ON_TENANT));
    mockResolveRfqRouting.mockReturnValue(OWNER_DECISION);
    mockDescribeRfqRouting.mockReturnValue(OWNER_BLOCK);

    const response = await callSubmit();
    expect(response.status).toBe(200);

    expect(mockResolveRfqRouting).toHaveBeenCalledTimes(1);
    expect(mockDescribeRfqRouting).toHaveBeenCalledWith(
      { orgId: "org_ra_bs_vo", orgName: "RA BS Vendor Owner", capabilities: ["C2"] },
      OWNER_DECISION,
    );
    expect(mockSubmitQuoteRequest).toHaveBeenCalledTimes(1);
    const [, id, , , tenantId, attribution] = mockSubmitQuoteRequest.mock.calls[0];
    expect(id).toBe(QUOTE_ID);
    expect(tenantId).toBe("ra-bs-vo");
    expect(attribution).toEqual({ orgId: "org_ra_bs_vo", routing: OWNER_BLOCK });

    const body = (await response.json()) as { result: { routingMode: string } };
    expect(body.result.routingMode).toBe("owner_only");
  });
});

describe("EBATT-896 case 8 — submit with the setting off keeps today's platform path", () => {
  it("answers 200 and runs the same call sequence", async () => {
    mockAuth.mockResolvedValue(authSuccess(OFF_TENANT));
    mockResolveRfqRouting.mockReturnValue(PLATFORM_DECISION);
    mockSubmitQuoteRequest.mockResolvedValue({
      result: { ...SUBMIT_RESULT, routingMode: "platform", routing: PLATFORM_BLOCK, invitationsCreated: 0 },
      error: null,
    });

    const response = await callSubmit();
    expect(response.status).toBe(200);

    expect(mockSubmitQuoteRequest).toHaveBeenCalledTimes(1);
    expect(mockLoadRfqNotificationTargets).toHaveBeenCalledTimes(1);
    expect(mockSubmitQuoteRequest.mock.invocationCallOrder[0]).toBeLessThan(
      mockLoadRfqNotificationTargets.mock.invocationCallOrder[0],
    );

    const body = (await response.json()) as { result: { routingMode: string } };
    expect(body.result.routingMode).toBe("platform");
  });
});

describe("EBATT-896 case 9 — match refused before any publisher read or matching", () => {
  it("answers 409 S-13 after the quote read and skips publisher routing and matching", async () => {
    mockAuth.mockResolvedValue(authSuccess(ON_TENANT));
    mockResolveRfqRouting.mockReturnValue(PLATFORM_DECISION);

    const response = await callMatch();
    expect(response.status).toBe(409);

    const body = (await response.json()) as {
      error: { message: string; details?: Record<string, unknown> };
    };
    expect(body.error.message).toBe(S13);
    expect(body.error.details).toEqual({ reason: "site_vendor_only" });

    expect(mockGetQuoteRequestById).toHaveBeenCalledTimes(1);
    expect(mockApplyPublisherRouting).not.toHaveBeenCalled();
    expect(mockMatchManufacturersForQuote).not.toHaveBeenCalled();
  });

  it("keeps the existing 404 order for an unknown quote", async () => {
    mockAuth.mockResolvedValue(authSuccess(ON_TENANT));
    mockGetQuoteRequestById.mockResolvedValue(null);

    const response = await callMatch();
    expect(response.status).toBe(404);

    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toBe("Quote request not found");
    expect(mockApplyPublisherRouting).not.toHaveBeenCalled();
  });
});

describe("EBATT-896 case 10 — the match controls", () => {
  it("owner-routed setting-on match returns the empty owner preview", async () => {
    mockAuth.mockResolvedValue(authSuccess(ON_TENANT));
    mockResolveRfqRouting.mockReturnValue(OWNER_DECISION);
    mockDescribeRfqRouting.mockReturnValue(OWNER_BLOCK);
    mockApplyPublisherRouting.mockResolvedValue(OWNER_BLOCK);

    const response = await callMatch();
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      result: { matches: unknown[]; totalCandidates: number; filtersSummary: string };
    };
    expect(body.result.matches).toEqual([]);
    expect(body.result.totalCandidates).toBe(0);
    expect(body.result.filtersSummary).toContain("Site-owner routing");
    expect(mockMatchManufacturersForQuote).not.toHaveBeenCalled();
  });

  it("setting-off platform match returns today's preview", async () => {
    mockAuth.mockResolvedValue(authSuccess(OFF_TENANT));
    mockResolveRfqRouting.mockReturnValue(PLATFORM_DECISION);
    mockDescribeRfqRouting.mockReturnValue(PLATFORM_BLOCK);
    mockMatchManufacturersForQuote.mockResolvedValue({
      matches: [{ manufacturerId: 7 }],
      totalCandidates: 1,
      filtersSummary: "platform filters",
    });

    const response = await callMatch();
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      result: { matches: { manufacturerId: number }[]; filtersSummary: string };
    };
    expect(body.result.matches).toEqual([{ manufacturerId: 7 }]);
    expect(body.result.filtersSummary).toBe("platform filters");
    expect(mockMatchManufacturersForQuote).toHaveBeenCalledTimes(1);
  });
});

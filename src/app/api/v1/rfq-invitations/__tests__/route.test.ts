/**
 * EBATT-659 (MT-P1A-S2) Sprint 4: GET /api/v1/rfq-invitations.
 *
 * `authenticateRequest` and `listInvitationsForOrg` are mocked, so no D1 is touched; the real
 * route, envelope helpers and `__cloudflare-context__` env read run. Proves: unauthenticated →
 * 401 envelope; an authenticated actor org → 200 with that org's rows and EBATT-040 metadata;
 * no actor org → 200 with an empty list and no query; a DB-less env → 503.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/quotes/invitation-queries", () => ({
  listInvitationsForOrg: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { listInvitationsForOrg } from "@/lib/quotes/invitation-queries";
import { GET } from "@/app/api/v1/rfq-invitations/route";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;
const mockList = listInvitationsForOrg as ReturnType<typeof vi.fn>;

const CTX = Symbol.for("__cloudflare-context__");
const request = (): NextRequest => new NextRequest("https://kereru.example/api/v1/rfq-invitations");

const ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "own",
  canSeeCost: false,
  capabilities: ["C1", "C2", "C3", "C5", "C6"],
  isOperatorStaff: false,
};

const TENANT = { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" };

const INVITATION = {
  id: "inv_1",
  rfqId: "qr_1",
  inviteeOrgId: "org_kereru",
  role: "prime",
  reason: "site_owner",
  status: "pending",
  slaDeadline: 1700000000,
  createdAt: 1699999999,
  rfq: {
    id: "qr_1",
    title: "RA-659a site routing RFQ",
    status: "submitted",
    deliveryCountry: "NZ",
    deliveryRegion: "asia_pacific",
    createdAt: 1699999900,
    buyerName: "Ada Lovelace",
    buyerCompany: "Analytical Engines Ltd",
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: {} } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
});

describe("GET /api/v1/rfq-invitations (EBATT-659 Sprint 4)", () => {
  it("1: answers 401 in the error envelope when the request is unauthenticated", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required.", status: 401 });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authentication_error");
    expect(body.error.message).toBe("Authentication required.");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("2: returns the acting org's invitations with EBATT-040 metadata and a request id", async () => {
    mockAuth.mockResolvedValue({ success: true, context: { userId: "u1", actor: ACTOR }, tenant: TENANT });
    mockList.mockResolvedValue([INVITATION]);

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.invitations).toEqual([INVITATION]);
    expect(body.result.invitations[0].rfq.buyerName).toBe("Ada Lovelace");
    expect(body.result.invitations[0].rfq.buyerCompany).toBe("Analytical Engines Ltd");
    expect(body.metadata.standard).toBe("EBATT-040");
    expect(body.metadata.requestId).toEqual(expect.any(String));
    expect(res.headers.get("x-request-id")).toBe(body.metadata.requestId);
    expect(mockList).toHaveBeenCalledWith({}, "org_kereru");
  });

  it("3: answers 200 with an empty list and no query when the actor has no organisation", async () => {
    mockAuth.mockResolvedValue({ success: true, context: { userId: "u1", actor: { org: null } }, tenant: TENANT });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ invitations: [] });
    expect(mockList).not.toHaveBeenCalled();
  });

  it("4: answers 503 when the Cloudflare env carries no DB binding", async () => {
    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });
});

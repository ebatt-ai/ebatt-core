/**
 * EBATT-668 Sprint 4 — POST /api/v1/quotes/{id}/accept, the `q_` branch (SPEC test 8).
 *
 * Route convention copied from issue-route.test.ts. `authenticateRequest` and
 * `acceptGenericQuote` are mocked, so a case proves the branch order (before the body parse), the
 * status map and the limiter — not live D1 access or the guarded UPDATE
 * (quote-acceptance.test.ts). `requestTenant` is kept real: the branch calls it, and the mock's
 * `tenant.id` equals `context.tenantId` so it does not throw.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/auth-middleware")>(
    "@/lib/api/auth-middleware",
  );
  return {
    authenticateRequest: (...args: unknown[]) => mockAuth(...args),
    requestTenant: actual.requestTenant,
  };
});

const mockAccept = vi.fn();
vi.mock("@/lib/ee-bridge/quotes", () => ({
  acceptGenericQuote: (...args: unknown[]) => mockAccept(...args),
}));

// Stub the legacy branch's modules so importing the route never reaches React-PDF or D1.
vi.mock("@/lib/quotes/acceptance-queries", () => ({
  acceptQuoteResponse: vi.fn(),
  getAcceptedResponse: vi.fn(),
}));
vi.mock("@/lib/quotes/queries", () => ({ getQuoteRequestById: vi.fn() }));
vi.mock("@/lib/quotes/acceptance-email-templates", () => ({
  sendAcceptanceEmailToManufacturer: vi.fn(),
  sendAcceptanceEmailToBuyer: vi.fn(),
}));

const mockDb = { prepare: vi.fn() };

const ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: false,
};

const QUOTE_ID = "q_11111111-1111-1111-1111-111111111111";

const VIEW = {
  id: QUOTE_ID,
  sellerOrgId: "org_kereru",
  buyerOrgId: "org_u_buyer",
  rfqId: null,
  projectId: "11111111-2222-4333-8444-555555555555",
  version: 1,
  status: "accepted",
  firmness: "firm",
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
  issuedAt: "2026-11-01 00:00:00",
  viewer: "buyer",
  firmnessReasons: [],
  lines: [],
};

const ACCEPTED_AT = "2026-11-08 01:02:03";

function authSuccess(userId: string) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: "buyer@example.test",
      tenantId: "kereru",
      role: "user",
      rateLimitTier: "free",
      actor: ACTOR,
    },
    tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
  };
}

function authFailure(status: 401 | 403 | 429 = 401) {
  return { success: false, error: "Authentication required", status };
}

async function callAccept(id: string, body?: string): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/accept/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/accept`, {
    method: "POST",
    ...(body === undefined ? {} : { body }),
  });
  return POST(req, { params: Promise.resolve({ id }) });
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
  vi.restoreAllMocks();
});

describe("POST /api/v1/quotes/[id]/accept — the q_ branch", () => {
  it("should accept a q_ id with no body and return the buyer view", async () => {
    mockAuth.mockResolvedValue(authSuccess("u_case_a"));
    mockAccept.mockResolvedValue({ ok: true, view: VIEW, acceptedAt: ACCEPTED_AT });

    const res = await callAccept(QUOTE_ID);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.quote.id).toBe(QUOTE_ID);
    expect(body.result.quote.viewer).toBe("buyer");
    expect(body.result.acceptedAt).toBe(ACCEPTED_AT);
    expect(body.metadata.standard).toBe("EBATT-668");
    expect(mockAccept).toHaveBeenCalledTimes(1);
    expect(mockAccept).toHaveBeenCalledWith(mockDb, QUOTE_ID, ACTOR, {
      userId: "u_case_a",
      tenantId: "kereru",
    });
  });

  it("should reach the branch before the body parse, even when the body is not JSON", async () => {
    mockAuth.mockResolvedValue(authSuccess("u_case_b"));
    mockAccept.mockResolvedValue({ ok: true, view: VIEW, acceptedAt: ACCEPTED_AT });

    const res = await callAccept(QUOTE_ID, "not json");

    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("Invalid JSON in request body");
    expect(mockAccept).toHaveBeenCalledTimes(1);
  });

  it("should map every refusal to the SPEC §4.6 status, type and message", async () => {
    const cases: Array<
      [string, number, "validation_error" | "authorization_error", string]
    > = [
      ["quote_not_found", 404, "validation_error", "Quote not found"],
      ["not_buyer", 403, "authorization_error", "Only the buyer may accept this quote"],
      ["read_only", 403, "authorization_error", "Your role may not accept quotes"],
      ["project_access_denied", 403, "authorization_error", "You do not own this quote's project"],
      ["already_accepted", 409, "validation_error", "This quote is already accepted"],
      ["not_issued", 409, "validation_error", "Only an issued quote can be accepted"],
      ["not_firm", 409, "validation_error", "This quote is not firm"],
      ["project_missing", 409, "validation_error", "This quote has no project"],
    ];

    for (const [error, status, type, message] of cases) {
      mockAuth.mockResolvedValue(authSuccess(`u_case_c_${error}`));
      mockAccept.mockResolvedValue({ ok: false, error });

      const res = await callAccept(QUOTE_ID);
      expect(res.status).toBe(status);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.error.type).toBe(type);
      expect(body.error.message).toBe(message);
    }
  });

  it("should answer 501 when the commercial layer is absent (EBATT-915)", async () => {
    mockAuth.mockResolvedValue(authSuccess("u_case_commercial"));
    mockAccept.mockResolvedValue({ ok: false, error: "commercial_layer_required" });

    const res = await callAccept(QUOTE_ID);

    expect(res.status).toBe(501);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("internal_error");
    expect(body.error.message).toBe(
      "Quote acceptance requires the commercial layer, which is not included in this build.",
    );
    expect(body.error.details.code).toBe("commercial_layer_required");
  });

  it("should answer 500 and log the event when the library throws", async () => {
    mockAuth.mockResolvedValue(authSuccess("u_case_e"));
    mockAccept.mockRejectedValue(new Error("boom"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await callAccept(QUOTE_ID);

    expect(res.status).toBe(500);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(String(logged.mock.calls[0][0])).toContain("quote_acceptance_error");
  });

  it("should keep the legacy 400 for a non-q_ id with a malformed body", async () => {
    mockAuth.mockResolvedValue(authSuccess("u_case_f"));

    const res = await callAccept("11111111-1111-1111-1111-111111111111", "not json");

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid JSON in request body");
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it("should answer 429 on the 11th call for one user, before the branch", async () => {
    const userId = "u_case_g";
    mockAuth.mockResolvedValue(authSuccess(userId));
    mockAccept.mockResolvedValue({ ok: true, view: VIEW, acceptedAt: ACCEPTED_AT });

    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await callAccept(QUOTE_ID)).status);
    }

    expect(statuses.slice(0, 10)).toEqual(new Array(10).fill(200));
    expect(statuses[10]).toBe(429);
    expect(mockAccept).toHaveBeenCalledTimes(10);
  });

  it("should answer 401 when authentication fails and never reach the branch", async () => {
    mockAuth.mockResolvedValue(authFailure(401));

    const res = await callAccept(QUOTE_ID);

    expect(res.status).toBe(401);
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it("should answer 503 without a DB binding", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];

    const res = await callAccept(QUOTE_ID);

    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });
});

/**
 * EBATT-867 — the legacy accept route's existing refusal mapping.
 *
 * The route is unchanged by this spec; this file pins the parts the atomic accept now depends on:
 * `already_accepted` (the zero-change classification) and `response_not_submitted` map to 409 with
 * the existing message, and the acceptance-email block is never reached for a refusal.
 *
 * `authenticateRequest`, `acceptQuoteResponse`, `getAcceptedResponse`, `getQuoteRequestById` and the
 * two email senders are mocked, so this proves the branch order and the status map, not live D1.
 * `requestTenant` stays real (the route calls it only on the `q_` branch).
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
const mockGetAccepted = vi.fn();
vi.mock("@/lib/quotes/acceptance-queries", () => ({
  acceptQuoteResponse: (...args: unknown[]) => mockAccept(...args),
  getAcceptedResponse: (...args: unknown[]) => mockGetAccepted(...args),
}));

const mockGetQuote = vi.fn();
vi.mock("@/lib/quotes/queries", () => ({
  getQuoteRequestById: (...args: unknown[]) => mockGetQuote(...args),
}));

const mockManufacturerEmail = vi.fn();
const mockBuyerEmail = vi.fn();
vi.mock("@/lib/quotes/acceptance-email-templates", () => ({
  sendAcceptanceEmailToManufacturer: (...args: unknown[]) => mockManufacturerEmail(...args),
  sendAcceptanceEmailToBuyer: (...args: unknown[]) => mockBuyerEmail(...args),
}));

// The route also imports the generic branch; stub it so importing never reaches `ee/`.
vi.mock("@/lib/ee-bridge/quotes", () => ({ acceptGenericQuote: vi.fn() }));

const mockDb = { prepare: vi.fn() };
const LEGACY_ID = "11111111-1111-1111-1111-111111111111";
const RESPONSE_ID = "resp-legacy-1";

const ACTOR = {
  org: { id: "org_u_buyer", slug: "u-buyer", kind: "personal", name: "Buyer" },
  membershipRole: "owner",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: false,
};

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

const SUCCESS_RESULT = {
  acceptedResponse: {
    id: RESPONSE_ID,
    quoteRequestId: LEGACY_ID,
    status: "accepted",
    manufacturerName: "EverExceed",
    offeredChemistry: "VRLA",
    quantityOffered: 10,
    unitPriceAmount: 150,
    unitPriceCurrency: "AUD",
    totalPriceAmount: 1500,
    leadTimeDays: 14,
  },
  rejectedCount: 1,
  poNumber: "EB-PO-11111111",
  quoteStatus: "completed",
  projectId: "11111111-2222-4333-8444-555555555555",
  acceptedAt: 1_709_827_200,
};

async function callAccept(id: string, userId: string): Promise<Response> {
  mockAuth.mockResolvedValue(authSuccess(userId));
  const { POST } = await import("@/app/api/v1/quotes/[id]/accept/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/accept`, {
    method: "POST",
    body: JSON.stringify({ responseId: RESPONSE_ID }),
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

describe("POST /api/v1/quotes/[id]/accept — the legacy branch", () => {
  it("should map already_accepted to 409 and skip the email block", async () => {
    mockAccept.mockResolvedValue({ result: null, error: "already_accepted" });

    const res = await callAccept(LEGACY_ID, "u_legacy_a");

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("A response has already been accepted for this quote");
    expect(mockGetAccepted).not.toHaveBeenCalled();
    expect(mockManufacturerEmail).not.toHaveBeenCalled();
    expect(mockBuyerEmail).not.toHaveBeenCalled();
  });

  it("should map response_not_submitted to 409 and skip the email block", async () => {
    mockAccept.mockResolvedValue({ result: null, error: "response_not_submitted" });

    const res = await callAccept(LEGACY_ID, "u_legacy_b");

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(
      "Response is not in submitted status and cannot be accepted",
    );
    expect(mockGetAccepted).not.toHaveBeenCalled();
    expect(mockManufacturerEmail).not.toHaveBeenCalled();
    expect(mockBuyerEmail).not.toHaveBeenCalled();
  });

  it("should return the six-key result with the EBATT-047 envelope on success", async () => {
    mockAccept.mockResolvedValue({ result: SUCCESS_RESULT, error: null });
    mockGetAccepted.mockResolvedValue(null);

    const res = await callAccept(LEGACY_ID, "u_legacy_c");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.poNumber).toBe("EB-PO-11111111");
    expect(Object.keys(body.result).sort()).toEqual([
      "acceptedAt",
      "acceptedResponse",
      "poNumber",
      "projectId",
      "quoteStatus",
      "rejectedCount",
    ]);
    expect(body.metadata.standard).toBe("EBATT-047");
    expect(mockGetAccepted).toHaveBeenCalledTimes(1);
    expect(mockGetQuote).not.toHaveBeenCalled();
    expect(mockManufacturerEmail).not.toHaveBeenCalled();
    expect(mockBuyerEmail).not.toHaveBeenCalled();
  });
});

/**
 * EBATT-870 Sprint 4 — the accept route's `letter_required` gate.
 *
 * Mocking follows `accept-legacy-route.test.ts` and `accept-generic-route.test.ts`: auth, both
 * accept cores and the legacy email/queries modules are stubbed, so each case proves the gate's
 * position (after auth, before the `q_` accept; after the legacy body parse and before accept) and
 * that the switch-off path still calls the existing accept unchanged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const mockAcceptLegacy = vi.fn();
const mockGetAccepted = vi.fn();
vi.mock("@/lib/quotes/acceptance-queries", () => ({
  acceptQuoteResponse: (...args: unknown[]) => mockAcceptLegacy(...args),
  getAcceptedResponse: (...args: unknown[]) => mockGetAccepted(...args),
}));

vi.mock("@/lib/quotes/queries", () => ({ getQuoteRequestById: vi.fn() }));
vi.mock("@/lib/quotes/acceptance-email-templates", () => ({
  sendAcceptanceEmailToManufacturer: vi.fn(),
  sendAcceptanceEmailToBuyer: vi.fn(),
}));

const mockAcceptGeneric = vi.fn();
vi.mock("@/lib/ee-bridge/quotes", () => ({
  acceptGenericQuote: (...args: unknown[]) => mockAcceptGeneric(...args),
}));

const mockDb = { prepare: vi.fn() };
const LEGACY_ID = "11111111-1111-1111-1111-111111111111";
const Q_ID = "q_11111111-1111-1111-1111-111111111111";
const RESPONSE_ID = "resp-legacy-1";
const SWITCH = "LETTER_OF_INTENT_ENABLED";
const originalSwitch = process.env[SWITCH];

const ACTOR = {
  org: { id: "org_u_buyer", slug: "u-buyer", kind: "personal", name: "Buyer" },
  membershipRole: "owner",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: false,
};

const VIEW = {
  id: Q_ID,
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

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = value;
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
  setSwitch(undefined);
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
});

afterEach(() => {
  setSwitch(originalSwitch);
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("POST /api/v1/quotes/[id]/accept — the letter gate", () => {
  it("should keep the legacy accept unchanged when the switch is off", async () => {
    mockAuth.mockResolvedValue(authSuccess("u_gate_off_legacy"));
    mockAcceptLegacy.mockResolvedValue({ result: SUCCESS_RESULT, error: null });
    mockGetAccepted.mockResolvedValue(null);

    const res = await callAccept(LEGACY_ID, JSON.stringify({ responseId: RESPONSE_ID }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.poNumber).toBe("EB-PO-11111111");
    expect(body.metadata.standard).toBe("EBATT-047");
    expect(mockAcceptLegacy).toHaveBeenCalledTimes(1);
  });

  it("should keep the q_ accept unchanged when the switch is off", async () => {
    mockAuth.mockResolvedValue(authSuccess("u_gate_off_generic"));
    mockAcceptGeneric.mockResolvedValue({ ok: true, view: VIEW, acceptedAt: "2026-11-08 01:02:03" });

    const res = await callAccept(Q_ID);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.quote.id).toBe(Q_ID);
    expect(body.metadata.standard).toBe("EBATT-668");
    expect(mockAcceptGeneric).toHaveBeenCalledTimes(1);
  });

  it("should return 409 letter_required with a response-specific path on the legacy branch", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_gate_on_legacy"));

    const res = await callAccept(LEGACY_ID, JSON.stringify({ responseId: RESPONSE_ID }));

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Read the Letter of Intent before accepting");
    expect(body.error.details.code).toBe("letter_required");
    expect(body.error.details.letterPath).toBe(
      `/quotes/${LEGACY_ID}/letter?responseId=${encodeURIComponent(RESPONSE_ID)}`,
    );
    expect(mockAcceptLegacy).not.toHaveBeenCalled();
  });

  it("should gate a q_ id before the body parse and answer 409", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_gate_on_generic"));

    const res = await callAccept(Q_ID, "not-json");

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.message).toBe("Read the Letter of Intent before accepting");
    expect(body.error.details.code).toBe("letter_required");
    expect(body.error.details.letterPath).toBe(`/quotes/${Q_ID}/letter`);
    expect(mockAcceptGeneric).not.toHaveBeenCalled();
  });

  it("should answer 400 for a malformed legacy body, which it must parse for responseId", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_gate_on_bad_body"));

    const res = await callAccept(LEGACY_ID, "not-json");

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid JSON in request body");
    expect(mockAcceptLegacy).not.toHaveBeenCalled();
  });
});

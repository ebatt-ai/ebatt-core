/**
 * EBATT-870 Sprint 4 — POST /api/v1/quotes/[id]/letter, the browser-free preview.
 *
 * `authenticateRequest` and `loadLetterContext` are mocked, so each case proves the route's order
 * (switch before auth, auth before body, body before loader), the refusal map and the successful
 * `letter` envelope. The renderer and hash are real: the response must carry the same `loi@1` body
 * and lowercase SHA-256 the authorise core will rebuild.
 *
 * The preview is POST, not GET (SPEC operator amendment 2): no personal data travels in the URL.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { LetterContext } from "@/lib/quotes/letter-of-intent";
import { TYPICAL_ORDER_OF_DOCUMENTS } from "@/lib/legal/order-of-documents";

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

const mockLoad = vi.fn();
vi.mock("@/lib/quotes/letter-data", () => ({
  loadLetterContext: (...args: unknown[]) => mockLoad(...args),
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

const CONTEXT: LetterContext = {
  quoteId: Q_ID,
  responseId: null,
  buyerNameDefault: "Ada Buyer",
  buyerCompany: "Buyer Co",
  buyerEmail: "buyer@example.test",
  supplierCompany: "EverExceed",
  projectTitle: "Battery purchase",
  deliveryTo: "Perth, Australia",
  quoteReference: "resp-legacy-1",
  quoteDate: "2026-11-15",
  letterDate: "2026-12-03",
  currency: "AUD",
  goods: [
    { description: "VRLA 12V 100Ah", quantity: 10, unitPrice: 150, lineTotal: 1500 },
  ],
  total: 1500,
  leadTimeDays: 14,
  incoterm: "DAP",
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

function authFailure(status: 401 | 403 | 429 = 401) {
  return { success: false, error: "Authentication required", status };
}

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = value;
}

async function callRoute(id: string, body: unknown = {}): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/letter/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/letter`, {
    method: "POST",
    body: JSON.stringify(body),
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

describe("POST /api/v1/quotes/[id]/letter — the preview", () => {
  it("should answer 404 before auth or the loader when the switch is off", async () => {
    mockAuth.mockResolvedValue(authFailure());

    const res = await callRoute(Q_ID);

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Not found");
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("should pass an unauthenticated request through as 401 and never load", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authFailure(401));

    const res = await callRoute(Q_ID);

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.type).toBe("authentication_error");
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("should refuse a legacy id without responseId before loading", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_route_legacy"));

    const res = await callRoute(LEGACY_ID, {});

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("responseId is required");
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("should map loader refusals to 403, 404 and 409", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_route_loader"));

    const cases = [
      { error: "not_owner", status: 403, type: "authorization_error" },
      { error: "not_found", status: 404, type: "validation_error" },
      { error: "not_buyer", status: 404, type: "validation_error" },
      { error: "response_not_found", status: 404, type: "validation_error" },
      { error: "invalid_state", status: 409, type: "validation_error" },
    ] as const;

    for (const { error, status, type } of cases) {
      mockLoad.mockResolvedValue({ ok: false, error });
      const res = await callRoute(LEGACY_ID, { responseId: RESPONSE_ID });
      const body = await res.json();
      expect(res.status, error).toBe(status);
      expect(body.error.type, error).toBe(type);
    }
  });

  it("should refuse a duplicate order and not render", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_route_order"));
    mockLoad.mockResolvedValue({ ok: true, context: CONTEXT });

    const res = await callRoute(Q_ID, { order: [1, 1, 2, 3, 4, 5, 6, 7, 8, 9] });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid document order");
  });

  it("should refuse an end date that is not after the letter date", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_route_date"));
    mockLoad.mockResolvedValue({ ok: true, context: CONTEXT });

    const res = await callRoute(Q_ID, { endDate: "2026-12-03" });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid end date");
  });

  it("should return the default loi@1 letter, hash and P07 order", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_route_default"));
    mockLoad.mockResolvedValue({ ok: true, context: CONTEXT });

    const res = await callRoute(Q_ID, {});

    expect(res.status).toBe(200);
    const body = await res.json();
    const letter = body.result.letter;
    expect(letter.templateVersion).toBe("loi@1");
    expect(letter.bodyText.startsWith("LETTER OF INTENT")).toBe(true);
    expect(letter.bodySha256).toMatch(/^[0-9a-f]{64}$/);
    expect(letter.letterDate).toBe("2026-12-03");
    expect(letter.endDate).toBe("2027-01-02");
    expect(letter.order).toHaveLength(10);
    expect(letter.order.map((entry: { rank: number }) => entry.rank)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(letter.order.map((entry: { label: string }) => entry.label)).toEqual(
      TYPICAL_ORDER_OF_DOCUMENTS.ranks.map((rank) => rank.label),
    );
    expect(letter.signatoryName).toBe("Ada Buyer");
    expect(letter.signatoryTitle).toBe("");
    expect(letter.signatoryNameDefault).toBe("Ada Buyer");
    expect(letter.supplier.company).toBe("EverExceed");
    expect(letter.buyer.company).toBe("Buyer Co");
    expect(letter.buyer.email).toBe("buyer@example.test");
    expect(letter.buyer.address).toBeNull();
    expect(letter.buyer.phone).toBeNull();
  });

  it("should fold custom choices into the body and change the hash", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_route_custom"));
    mockLoad.mockResolvedValue({ ok: true, context: CONTEXT });

    const defaultRes = await callRoute(Q_ID, {});
    const defaultLetter = (await defaultRes.json()).result.letter;

    const res = await callRoute(Q_ID, {
      endDate: "2027-01-15",
      order: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
      signatoryName: "Grace Hopper",
      signatoryTitle: "Procurement Lead",
      buyerAddress: "1 Main St, Perth",
      buyerPhone: "+61 400 000 000",
    });

    expect(res.status).toBe(200);
    const letter = (await res.json()).result.letter;
    expect(letter.bodyText).toContain("2027-01-15");
    expect(letter.bodyText).toContain(
      `1. ${TYPICAL_ORDER_OF_DOCUMENTS.ranks[9].label}`,
    );
    expect(letter.signatoryName).toBe("Grace Hopper");
    expect(letter.signatoryTitle).toBe("Procurement Lead");
    expect(letter.buyer.address).toBe("1 Main St, Perth");
    expect(letter.buyer.phone).toBe("+61 400 000 000");
    expect(letter.bodySha256).not.toBe(defaultLetter.bodySha256);
  });

  it("should load a q_ id with no responseId", async () => {
    setSwitch("true");
    mockAuth.mockResolvedValue(authSuccess("u_route_generic"));
    mockLoad.mockResolvedValue({ ok: true, context: CONTEXT });

    const res = await callRoute(Q_ID, {});

    expect(res.status).toBe(200);
    expect(mockLoad).toHaveBeenCalledWith(mockDb, Q_ID, null, {
      userId: "u_route_generic",
      email: "buyer@example.test",
      actor: ACTOR,
    });
  });
});

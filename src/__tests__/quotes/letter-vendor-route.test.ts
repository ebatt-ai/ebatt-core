/**
 * EBATT-874 Sprint 4 — GET /api/v1/quotes/[id]/letter/vendor.
 *
 * The vendor authenticator and the view reader are mocked; the route's switch, env, auth-order
 * mapping and success/404 behaviour are real. Every 404 carries no word "letter" so an
 * authenticated non-winner cannot tell a quote with a letter from one without.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/quotes/letter-vendor-auth", () => ({
  authenticateVendorForLetter: (...args: unknown[]) => mockAuth(...args),
}));

const mockView = vi.fn();
vi.mock("@/lib/quotes/letter-vendor-view", () => ({
  getVendorLetterView: (...args: unknown[]) => mockView(...args),
}));

const mockDb = { prepare: vi.fn() };
const LEGACY_ID = "11111111-1111-1111-1111-111111111111";
const Q_ID = "q_11111111-1111-1111-1111-111111111111";
const SWITCH = "LETTER_OF_INTENT_ENABLED";
const originalSwitch = process.env[SWITCH];

const VENDOR = { kind: "manufacturer", ref: "7", orgId: null };
const PRINCIPAL = { vendor: VENDOR, canAgree: true };

const PRE_AGREEMENT = {
  agreementRequired: true,
  lapsed: false,
  clause7: "The buyer may place orders against this Letter of Intent.",
  letterDate: "2026-12-03",
  buyerCompany: "Buyer Co",
  letter: null,
  released: null,
  agreement: null,
};

const RELEASED = {
  agreementRequired: false,
  lapsed: false,
  clause7: "The buyer may place orders against this Letter of Intent.",
  letterDate: "2026-12-03",
  buyerCompany: "Buyer Co",
  letter: {
    templateVersion: "loi@1",
    bodyText: "THE STORED LOI BODY",
    authorisedAt: "2026-12-03T10:00:00.000Z",
  },
  released: {
    name: "Ada Buyer",
    company: "Buyer Co",
    email: "buyer@example.test",
    address: "1 Example St",
    phone: "+61 400 000 000",
  },
  agreement: { name: "Sam Seller", title: "Director", agreedAt: "2026-12-04T09:00:00.000Z" },
};

const LAPSED = {
  agreementRequired: false,
  lapsed: true,
  clause7: "The buyer may place orders against this Letter of Intent.",
  letterDate: "2026-11-01",
  buyerCompany: "Buyer Co",
  letter: null,
  released: null,
  agreement: null,
};

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = value;
}

async function callGet(id: string): Promise<Response> {
  const { GET } = await import("@/app/api/v1/quotes/[id]/letter/vendor/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/letter/vendor`);
  return GET(req, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  setSwitch("true");
  mockAuth.mockResolvedValue({ ok: true, principal: PRINCIPAL });
  mockView.mockResolvedValue(PRE_AGREEMENT);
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

describe("GET /api/v1/quotes/[id]/letter/vendor", () => {
  it("should answer 404 before auth or the view when the switch is off", async () => {
    for (const value of [undefined, "false"]) {
      setSwitch(value);
      const res = await callGet(LEGACY_ID);
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.error.type).toBe("validation_error");
      expect(body.error.message).toBe("Not found");
    }
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockView).not.toHaveBeenCalled();
  });

  it("should answer 503 before auth when the DB binding is missing", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockView).not.toHaveBeenCalled();
  });

  it("should map an unauthenticated vendor to 401 and never read the view", async () => {
    mockAuth.mockResolvedValue({ ok: false, status: 401, error: "Authentication required" });

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.type).toBe("authentication_error");
    expect(body.error.message).toBe("Authentication required");
    expect(mockView).not.toHaveBeenCalled();
  });

  it("should map an authenticated refusal to 404 with no letter mention", async () => {
    mockAuth.mockResolvedValue({ ok: false, status: 404, error: "Not found" });

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Not found");
    expect(JSON.stringify(body).toLowerCase()).not.toContain("letter");
    expect(mockView).not.toHaveBeenCalled();
  });

  it("should return the pre-agreement view as a 200 with no letter or release", async () => {
    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.metadata.standard).toBe("EBATT-874");
    expect(body.result.agreementRequired).toBe(true);
    expect(body.result.clause7).not.toBe("");
    expect(body.result.letterDate).not.toBe("");
    expect(body.result.letter).toBeNull();
    expect(body.result.released).toBeNull();
  });

  it("should return the released letter and contact details after agreement", async () => {
    mockView.mockResolvedValue(RELEASED);

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.agreementRequired).toBe(false);
    expect(body.result.letter.bodyText).toBe("THE STORED LOI BODY");
    expect(body.result.released.email).toBe("buyer@example.test");
    expect(body.result.agreement.name).toBe("Sam Seller");
  });

  it("should return a lapsed letter as a 200 view, never a 404", async () => {
    mockView.mockResolvedValue(LAPSED);

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.lapsed).toBe(true);
    expect(body.result.letter).toBeNull();
    expect(body.result.released).toBeNull();
  });

  it("should answer 404 when the view is null", async () => {
    mockView.mockResolvedValue(null);

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.message).toBe("Not found");
  });

  it("should pass a q_ id unchanged to auth and the view", async () => {
    mockAuth.mockResolvedValue({
      ok: true,
      principal: { vendor: { kind: "org", ref: "org_seller", orgId: "org_seller" }, canAgree: true },
    });

    const res = await callGet(Q_ID);

    expect(res.status).toBe(200);
    expect(mockAuth).toHaveBeenCalledWith(expect.anything(), { DB: mockDb }, Q_ID);
    expect(mockView).toHaveBeenCalledWith(mockDb, Q_ID, {
      kind: "org",
      ref: "org_seller",
      orgId: "org_seller",
    });
  });
});

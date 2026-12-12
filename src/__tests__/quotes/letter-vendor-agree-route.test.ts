/**
 * EBATT-874 Sprint 4 — POST /api/v1/quotes/[id]/letter/vendor/agree.
 *
 * The vendor authenticator and the agreement core are mocked; the route's switch/env/auth order,
 * the read-only 403, body validation, error mapping and the principal-as-vendor rule are real.
 * A body-supplied `vendor` must never reach the core.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/quotes/letter-vendor-auth", () => ({
  authenticateVendorForLetter: (...args: unknown[]) => mockAuth(...args),
}));

const mockAgree = vi.fn();
vi.mock("@/lib/quotes/letter-release", () => ({
  agreeToClause7: (...args: unknown[]) => mockAgree(...args),
}));

const mockDb = { prepare: vi.fn() };
const LEGACY_ID = "11111111-1111-1111-1111-111111111111";
const Q_ID = "q_11111111-1111-1111-1111-111111111111";
const SWITCH = "LETTER_OF_INTENT_ENABLED";
const originalSwitch = process.env[SWITCH];

const VENDOR = { kind: "manufacturer", ref: "7", orgId: null };

const VALID_BODY = {
  signatoryName: "Sam Seller",
  signatoryTitle: "Director",
  authorityConfirmed: true,
};

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = value;
}

async function callPost(
  id: string,
  body: unknown,
  principal: Record<string, unknown> | null = null,
): Promise<Response> {
  if (principal !== null) mockAuth.mockResolvedValue({ ok: true, principal });
  const { POST } = await import("@/app/api/v1/quotes/[id]/letter/vendor/agree/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/letter/vendor/agree`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

async function callRaw(
  id: string,
  raw: string,
  principal: Record<string, unknown> | null = null,
): Promise<Response> {
  if (principal !== null) mockAuth.mockResolvedValue({ ok: true, principal });
  const { POST } = await import("@/app/api/v1/quotes/[id]/letter/vendor/agree/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/letter/vendor/agree`, {
    method: "POST",
    body: raw,
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  setSwitch("true");
  mockAuth.mockResolvedValue({ ok: true, principal: { vendor: VENDOR, canAgree: true } });
  mockAgree.mockResolvedValue({
    ok: true,
    agreement: { agreedAt: "2026-12-04T09:00:00.000Z", name: "Sam Seller", title: "Director" },
  });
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

describe("POST /api/v1/quotes/[id]/letter/vendor/agree", () => {
  it("should answer 404 before auth when the switch is off", async () => {
    setSwitch("false");

    const res = await callPost(LEGACY_ID, VALID_BODY);

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.message).toBe("Not found");
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockAgree).not.toHaveBeenCalled();
  });

  it("should answer 503 before auth when the DB binding is missing", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];

    const res = await callPost(LEGACY_ID, VALID_BODY);

    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockAgree).not.toHaveBeenCalled();
  });

  it("should map an unauthenticated vendor to 401", async () => {
    mockAuth.mockResolvedValue({ ok: false, status: 401, error: "Authentication required" });

    const res = await callPost(LEGACY_ID, VALID_BODY);

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.type).toBe("authentication_error");
    expect(mockAgree).not.toHaveBeenCalled();
  });

  it("should map an authenticated refusal to 404 with no letter mention", async () => {
    mockAuth.mockResolvedValue({ ok: false, status: 404, error: "Not found" });

    const res = await callPost(LEGACY_ID, VALID_BODY);

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(JSON.stringify(body).toLowerCase()).not.toContain("letter");
    expect(mockAgree).not.toHaveBeenCalled();
  });

  it("should refuse a read-only vendor with 403 before reading the body", async () => {
    const res = await callPost(LEGACY_ID, VALID_BODY, { vendor: VENDOR, canAgree: false });

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe("Only an owner, admin or member may agree to clause 7");
    expect(mockAgree).not.toHaveBeenCalled();
  });

  it("should refuse a non-JSON body with 400 and not call the core", async () => {
    const res = await callRaw(LEGACY_ID, "not-json");

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid JSON in request body");
    expect(mockAgree).not.toHaveBeenCalled();
  });

  it("should refuse an unticked, absent or blank field with 400 and not call the core", async () => {
    const cases: Record<string, unknown>[] = [
      { ...VALID_BODY, authorityConfirmed: false },
      { ...VALID_BODY, authorityConfirmed: undefined },
      { ...VALID_BODY, signatoryName: "   " },
      { ...VALID_BODY, signatoryTitle: "" },
      { ...VALID_BODY, signatoryName: "x".repeat(201) },
    ];

    for (const body of cases) {
      const res = await callPost(LEGACY_ID, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      const payload = await res.json();
      expect(payload.success).toBe(false);
    }
    expect(mockAgree).not.toHaveBeenCalled();
  });

  it("should record the agreement for the authenticated vendor and ignore a body vendor", async () => {
    const res = await callPost(LEGACY_ID, {
      ...VALID_BODY,
      vendor: { kind: "org", ref: "attacker_org", orgId: "attacker_org" },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.metadata.standard).toBe("EBATT-874");
    expect(body.result).toEqual({ agreed: true, agreedAt: "2026-12-04T09:00:00.000Z" });
    expect(mockAgree).toHaveBeenCalledWith(mockDb, {
      quoteId: LEGACY_ID,
      vendor: VENDOR,
      signatoryName: "Sam Seller",
      signatoryTitle: "Director",
      authorityConfirmed: true,
    });
  });

  it("should return 200 on a repeat agreement without a new write path", async () => {
    mockAgree.mockResolvedValue({
      ok: true,
      agreement: { agreedAt: "2026-12-04T09:00:00.000Z", name: "Sam Seller", title: "Director" },
    });

    const res = await callPost(LEGACY_ID, VALID_BODY);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.agreed).toBe(true);
    expect(mockAgree).toHaveBeenCalledTimes(1);
  });

  it("should map no_letter to 404 with details.code", async () => {
    mockAgree.mockResolvedValue({ ok: false, error: "no_letter" });

    const res = await callPost(LEGACY_ID, VALID_BODY);

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.details.code).toBe("no_letter");
  });

  it("should map letter_lapsed to 409 with details.code", async () => {
    mockAgree.mockResolvedValue({ ok: false, error: "letter_lapsed" });

    const res = await callPost(LEGACY_ID, VALID_BODY);

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.details.code).toBe("letter_lapsed");
  });

  it("should answer 500 when the core throws unexpectedly", async () => {
    mockAgree.mockRejectedValue(new Error("D1 unavailable"));

    const res = await callPost(LEGACY_ID, VALID_BODY);

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.type).toBe("internal_error");
    expect(body.error.message).toBe("An unexpected error occurred");
  });

  it("should pass a q_ id and the seller principal through unchanged", async () => {
    const orgPrincipal = {
      vendor: { kind: "org", ref: "org_seller", orgId: "org_seller" },
      canAgree: true,
    };

    const res = await callPost(Q_ID, VALID_BODY, orgPrincipal);

    expect(res.status).toBe(200);
    expect(mockAgree).toHaveBeenCalledWith(mockDb, {
      quoteId: Q_ID,
      vendor: orgPrincipal.vendor,
      signatoryName: "Sam Seller",
      signatoryTitle: "Director",
      authorityConfirmed: true,
    });
  });
});

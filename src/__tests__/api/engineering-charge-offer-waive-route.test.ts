/**
 * EBATT-901 Sprint 2: the vendor offer/waive routes (SPEC §4.6/§4.7, plan C.3/C.4, cases 1–9).
 *
 * `authenticateRequest`, `offerCharge` and `waiveCharge` are mocked; the real envelope,
 * `CHARGE_ERRORS`, the types' constants, `PRICE_CURRENCIES` and the Zod bodies run, so the route
 * wiring is what is under test. Case 4 is the A1 regression guard: X-3 must be 409, not the
 * envelope's default 400 for a `validation_error`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  offerCharge: vi.fn(),
  waiveCharge: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/auth-middleware")>()),
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@/lib/engineering-charge/vendor-actions", () => ({
  offerCharge: mocks.offerCharge,
  waiveCharge: mocks.waiveCharge,
}));

import { POST as OFFER } from "@/app/api/v1/engineering-charges/[id]/offer/route";
import { POST as WAIVE } from "@/app/api/v1/engineering-charges/[id]/waive/route";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const TENANT_ID = "ra-ec-on";
const VENDOR_ORG = "org_ra_ec902";
const VENDOR_USER = "ra902-user-vendor-admin";
const CHARGE_ID = "ec_ra902_1";

const VENDOR_READ = {
  viewer: "vendor",
  charge: { id: CHARGE_ID, status: "offered", amountMinor: 123456, currency: "AUD" },
  history: [],
};

function authSuccess(role: string | null = "admin"): Record<string, unknown> {
  return {
    success: true,
    tenant: { id: TENANT_ID },
    context: {
      authMethod: "session",
      userId: VENDOR_USER,
      email: "vendor@e2e.invalid",
      tenantId: TENANT_ID,
      role: "user",
      actor: {
        org: { id: VENDOR_ORG },
        membershipRole: role,
        projectAccess: "all",
        canSeeCost: false,
        capabilities: [],
        isOperatorStaff: false,
      },
    },
  };
}

function postRequest(id: string, action: "offer" | "waive", body: unknown, raw = false): NextRequest {
  const suffix = id === "" ? "" : `/${id}`;
  return new NextRequest(`https://${TENANT_ID}.test/api/v1/engineering-charges${suffix}/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ? String(body) : JSON.stringify(body),
  });
}

interface Body {
  success: boolean;
  result?: Record<string, unknown>;
  error?: { type: string; message: string; details?: Record<string, unknown> };
}

async function json(response: Response): Promise<Body> {
  return (await response.json()) as Body;
}

function offerRequest(id: string, body: unknown, raw = false): NextRequest {
  return postRequest(id, "offer", body, raw);
}
function waiveRequest(id: string, body: unknown, raw = false): NextRequest {
  return postRequest(id, "waive", body, raw);
}
function offer(id: string, body: unknown, raw = false): Promise<Response> {
  return OFFER(offerRequest(id, body, raw), { params: Promise.resolve({ id }) });
}
function waive(id: string, body: unknown, raw = false): Promise<Response> {
  return WAIVE(waiveRequest(id, body, raw), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT] = { env: { DB: {} } };
  mocks.authenticateRequest.mockResolvedValue(authSuccess());
  mocks.offerCharge.mockResolvedValue({ ok: true, read: VENDOR_READ });
  mocks.waiveCharge.mockResolvedValue({ ok: true, read: VENDOR_READ });
});

afterEach(() => {
  delete (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT];
});

describe("POST /api/v1/engineering-charges/{id}/offer", () => {
  it("should answer 401 authentication_error when unauthenticated and call no library (case 1)", async () => {
    mocks.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });

    const response = await offer(CHARGE_ID, { amountMinor: 123456, currency: "AUD" });

    expect(response.status).toBe(401);
    expect((await json(response)).error?.type).toBe("authentication_error");
    expect(mocks.offerCharge).not.toHaveBeenCalled();
  });

  it("should answer 400 Invalid request body for every invalid offer body and call no library (case 2)", async () => {
    const bodies: unknown[] = [
      { amountMinor: 0, currency: "AUD" },
      { amountMinor: -1, currency: "AUD" },
      { amountMinor: 1.5, currency: "AUD" },
      { amountMinor: 100000001, currency: "AUD" },
      { amountMinor: "1", currency: "AUD" },
      { amountMinor: 123456, currency: "XYZ" },
      { amountMinor: 123456, currency: "AUD", extra: true },
    ];
    for (const body of bodies) {
      const response = await offer(CHARGE_ID, body);
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    }
    const malformed = await offer(CHARGE_ID, "{not json", true);
    expect(malformed.status).toBe(400);
    expect((await json(malformed)).error?.message).toBe(CHARGE_ERRORS.body);
    expect(mocks.offerCharge).not.toHaveBeenCalled();
  });

  it("should pass a valid offer through with trimmed terms and return the library read (case 3)", async () => {
    const response = await offer(CHARGE_ID, {
      amountMinor: 123456, currency: "AUD", terms: "  RA terms  ",
    });

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(VENDOR_READ);
    expect(mocks.offerCharge).toHaveBeenCalledWith({}, expect.anything(), VENDOR_USER, {
      chargeId: CHARGE_ID,
      amountMinor: 123456,
      currency: "AUD",
      vendorTerms: "RA terms",
    });

    mocks.offerCharge.mockClear();
    await offer(CHARGE_ID, { amountMinor: 123456, currency: "AUD", terms: "   " });
    await offer(CHARGE_ID, { amountMinor: 123456, currency: "AUD" });
    for (const call of mocks.offerCharge.mock.calls) {
      expect(call[3]).toMatchObject({ vendorTerms: null });
    }
  });

  it("should map not_found/forbidden/illegal_state and answer 409 X-3 with details.code (case 4, A1)", async () => {
    mocks.offerCharge.mockResolvedValueOnce({ ok: false, reason: "not_found" });
    const missing = await offer(CHARGE_ID, { amountMinor: 123456, currency: "AUD" });
    expect(missing.status).toBe(404);
    expect((await json(missing)).error?.message).toBe(CHARGE_ERRORS.notFound);

    mocks.offerCharge.mockResolvedValueOnce({ ok: false, reason: "forbidden" });
    const forbidden = await offer(CHARGE_ID, { amountMinor: 123456, currency: "AUD" });
    const forbiddenBody = await json(forbidden);
    expect(forbidden.status).toBe(403);
    expect(forbiddenBody.error?.type).toBe("authorization_error");
    expect(forbiddenBody.error?.message).toBe(CHARGE_ERRORS.role);

    mocks.offerCharge.mockResolvedValueOnce({ ok: false, reason: "illegal_state" });
    const illegal = await offer(CHARGE_ID, { amountMinor: 123456, currency: "AUD" });
    const illegalBody = await json(illegal);
    expect(illegal.status).toBe(409);
    expect(illegalBody.error?.type).toBe("validation_error");
    expect(illegalBody.error?.message).toBe(CHARGE_ERRORS.state);
    expect(illegalBody.error?.details?.code).toBe("illegal_state");
  });

  it("should answer 400 offer_currency_mismatch with the expected currency (case 5)", async () => {
    mocks.offerCharge.mockResolvedValue({
      ok: false, reason: "offer_currency_mismatch", expectedCurrency: "AUD",
    });

    const response = await offer(CHARGE_ID, { amountMinor: 123456, currency: "NZD" });

    const body = await json(response);
    expect(response.status).toBe(400);
    expect(body.error?.message).toBe(CHARGE_ERRORS.body);
    expect(body.error?.details?.code).toBe("offer_currency_mismatch");
    expect(body.error?.details?.currency).toBe("AUD");
  });

  it("should answer 404 without calling the library for an over-long or empty id (case 6)", async () => {
    const long = await offer("x".repeat(129), { amountMinor: 123456, currency: "AUD" });
    const empty = await offer("", { amountMinor: 123456, currency: "AUD" });

    for (const response of [long, empty]) {
      expect(response.status).toBe(404);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.notFound);
    }
    expect(mocks.offerCharge).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/engineering-charges/{id}/waive", () => {
  it("should pass a valid waiver through with a trimmed note and return the library read (case 7)", async () => {
    const response = await waive(CHARGE_ID, { basis: "relationship", note: "  RA note  " });

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.result).toEqual(VENDOR_READ);
    expect(mocks.waiveCharge).toHaveBeenCalledWith({}, expect.anything(), VENDOR_USER, {
      chargeId: CHARGE_ID,
      basis: "relationship",
      note: "RA note",
    });
  });

  it("should answer 400 for an unknown basis or an over-long note, and map refusals (case 8)", async () => {
    const unknownBasis = await waive(CHARGE_ID, { basis: "not_a_basis" });
    const longNote = await waive(CHARGE_ID, { note: "x".repeat(1001) });
    for (const response of [unknownBasis, longNote]) {
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    }
    expect(mocks.waiveCharge).not.toHaveBeenCalled();

    mocks.waiveCharge.mockResolvedValueOnce({ ok: false, reason: "forbidden" });
    const forbidden = await waive(CHARGE_ID, { basis: "relationship" });
    expect(forbidden.status).toBe(403);
    expect((await json(forbidden)).error?.message).toBe(CHARGE_ERRORS.role);

    mocks.waiveCharge.mockResolvedValueOnce({ ok: false, reason: "illegal_state" });
    const illegal = await waive(CHARGE_ID, { basis: "relationship" });
    const illegalBody = await json(illegal);
    expect(illegal.status).toBe(409);
    expect(illegalBody.error?.message).toBe(CHARGE_ERRORS.state);
    expect(illegalBody.error?.details?.code).toBe("illegal_state");
  });

  it("should let a thrown library error reject the handler so the framework answers 500 (case 9)", async () => {
    mocks.offerCharge.mockRejectedValue(new Error("store failed"));

    await expect(offer(CHARGE_ID, { amountMinor: 123456, currency: "AUD" })).rejects.toThrow("store failed");
  });
});

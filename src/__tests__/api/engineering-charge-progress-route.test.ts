/**
 * EBATT-903 Sprint 3: the vendor progress route (tests 1–8); EBATT-905 Sprint 2 adds the delivered
 * step (tests 12–15).
 *
 * `authenticateRequest`, `receiveCharge`, `deliverCharge` and `closeCharge` are mocked; the real
 * envelope, Zod body (including the `superRefine` rules) and `CHARGE_ERRORS` run, so the route
 * wiring is what is under test. `offer_currency_mismatch` maps to the 409 X-3 branch, never a 400.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  receiveCharge: vi.fn(),
  deliverCharge: vi.fn(),
  closeCharge: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/auth-middleware")>()),
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@/lib/engineering-charge/vendor-actions", () => ({
  receiveCharge: mocks.receiveCharge,
  deliverCharge: mocks.deliverCharge,
  closeCharge: mocks.closeCharge,
}));

import { POST } from "@/app/api/v1/engineering-charges/[id]/progress/route";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import { ENGINEERING_CHARGE_TEXT_MAX } from "@/lib/engineering-charge/types";

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const TENANT_ID = "ra-ec903";
const VENDOR_ORG = "org_ra_ec903";
const VENDOR_USER = "ra903-user-vendor-admin";
const VENDOR_EMAIL = "ra903-vendor-admin@e2e.invalid";
const CHARGE_ID = "ec_ra903_1";

const ACTOR = {
  org: { id: VENDOR_ORG },
  membershipRole: "admin",
  projectAccess: "own",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const VENDOR_READ = {
  viewer: "vendor",
  charge: { id: CHARGE_ID, status: "received" },
  history: [],
};

function authSuccess(): Record<string, unknown> {
  return {
    success: true,
    tenant: { id: TENANT_ID },
    context: {
      authMethod: "session",
      userId: VENDOR_USER,
      email: VENDOR_EMAIL,
      tenantId: TENANT_ID,
      role: "user",
      actor: ACTOR,
    },
  };
}

function progressRequest(id: string, body: unknown, raw = false): NextRequest {
  const suffix = id === "" ? "" : `/${id}`;
  return new NextRequest(`https://${TENANT_ID}.test/api/v1/engineering-charges${suffix}/progress`, {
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

function progress(id: string, body: unknown, raw = false): Promise<Response> {
  return POST(progressRequest(id, body, raw), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT] = { env: { DB: {} } };
  mocks.authenticateRequest.mockResolvedValue(authSuccess());
  mocks.receiveCharge.mockResolvedValue({ ok: true, read: VENDOR_READ });
  mocks.deliverCharge.mockResolvedValue({ ok: true, read: VENDOR_READ });
  mocks.closeCharge.mockResolvedValue({ ok: true, read: VENDOR_READ });
});

afterEach(() => {
  delete (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT];
});

describe("POST /api/v1/engineering-charges/{id}/progress", () => {
  it("1: should answer 401 authentication_error when unauthenticated and call no library", async () => {
    mocks.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });

    const response = await progress(CHARGE_ID, { step: "received" });

    expect(response.status).toBe(401);
    expect((await json(response)).error?.type).toBe("authentication_error");
    expect(mocks.receiveCharge).not.toHaveBeenCalled();
    expect(mocks.closeCharge).not.toHaveBeenCalled();
  });

  it("2: should map received/closed to the library and trim the close note", async () => {
    const received = await progress(CHARGE_ID, { step: "received" });
    expect(received.status).toBe(200);
    expect(mocks.receiveCharge).toHaveBeenCalledWith({}, ACTOR, VENDOR_USER, CHARGE_ID);
    expect(mocks.closeCharge).not.toHaveBeenCalled();

    const closed = await progress(CHARGE_ID, { step: "closed", note: "  RA note  " });
    expect(closed.status).toBe(200);
    expect(mocks.closeCharge).toHaveBeenCalledWith(
      {},
      ACTOR,
      VENDOR_USER,
      { chargeId: CHARGE_ID, note: "RA note" },
    );
  });

  it("3: should answer 400 Invalid request body for every invalid body and call no library", async () => {
    const bodies: unknown[] = [
      { step: "closed" },
      { step: "closed", note: "   " },
      { step: "closed", note: "x".repeat(ENGINEERING_CHARGE_TEXT_MAX + 1) },
      { step: "received", note: "x" },
      { step: "delivered" },
      { step: "received", extra: true },
    ];
    for (const body of bodies) {
      const response = await progress(CHARGE_ID, body);
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    }
    const malformed = await progress(CHARGE_ID, "{not json", true);
    expect(malformed.status).toBe(400);
    expect((await json(malformed)).error?.message).toBe(CHARGE_ERRORS.body);
    expect(mocks.receiveCharge).not.toHaveBeenCalled();
    expect(mocks.closeCharge).not.toHaveBeenCalled();
  });

  it("4: should map not_found/forbidden/illegal_state and answer 409 with details.code", async () => {
    mocks.receiveCharge.mockResolvedValueOnce({ ok: false, reason: "not_found" });
    const missing = await progress(CHARGE_ID, { step: "received" });
    expect(missing.status).toBe(404);
    expect((await json(missing)).error?.message).toBe(CHARGE_ERRORS.notFound);

    mocks.receiveCharge.mockResolvedValueOnce({ ok: false, reason: "forbidden" });
    const forbidden = await progress(CHARGE_ID, { step: "received" });
    const forbiddenBody = await json(forbidden);
    expect(forbidden.status).toBe(403);
    expect(forbiddenBody.error?.type).toBe("authorization_error");
    expect(forbiddenBody.error?.message).toBe(CHARGE_ERRORS.role);

    mocks.closeCharge.mockResolvedValueOnce({ ok: false, reason: "illegal_state" });
    const illegal = await progress(CHARGE_ID, { step: "closed", note: "RA note" });
    const illegalBody = await json(illegal);
    expect(illegal.status).toBe(409);
    expect(illegalBody.error?.type).toBe("validation_error");
    expect(illegalBody.error?.message).toBe(CHARGE_ERRORS.state);
    expect(illegalBody.error?.details?.code).toBe("illegal_state");
  });

  it("5: should answer 404 without calling the library for an over-long or empty id", async () => {
    const long = await progress("x".repeat(129), { step: "received" });
    const empty = await progress("", { step: "received" });

    for (const response of [long, empty]) {
      expect(response.status).toBe(404);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.notFound);
    }
    expect(mocks.receiveCharge).not.toHaveBeenCalled();
    expect(mocks.closeCharge).not.toHaveBeenCalled();
  });

  it("6: should return the vendor read unchanged on 200", async () => {
    const response = await progress(CHARGE_ID, { step: "received" });

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(VENDOR_READ);
  });

  it("7: should map offer_currency_mismatch to 409 X-3, never a 400", async () => {
    mocks.receiveCharge.mockResolvedValueOnce({
      ok: false, reason: "offer_currency_mismatch", expectedCurrency: "AUD",
    });

    const response = await progress(CHARGE_ID, { step: "received" });

    const body = await json(response);
    expect(response.status).toBe(409);
    expect(body.error?.type).toBe("validation_error");
    expect(body.error?.message).toBe(CHARGE_ERRORS.state);
    expect(body.error?.details?.code).toBe("illegal_state");
  });

  it("8: should let a rejected library error reject the handler so the framework answers 500", async () => {
    mocks.receiveCharge.mockRejectedValue(new Error("store failed"));

    await expect(progress(CHARGE_ID, { step: "received" })).rejects.toThrow("store failed");
  });
});

describe("POST /api/v1/engineering-charges/{id}/progress — delivered (EBATT-905)", () => {
  it("12: should send the charge id and quote id to deliverCharge and return its read", async () => {
    const response = await progress(CHARGE_ID, { step: "delivered", quoteId: "  q_1  " });

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(mocks.deliverCharge).toHaveBeenCalledWith({}, ACTOR, VENDOR_USER, {
      chargeId: CHARGE_ID, quoteId: "q_1",
    });
    expect(mocks.receiveCharge).not.toHaveBeenCalled();
    expect(mocks.closeCharge).not.toHaveBeenCalled();
    expect(body.result).toEqual(VENDOR_READ);
  });

  it("13: should reject a delivered body without a quote or with a note, and a quoteId on other steps", async () => {
    const bodies: unknown[] = [
      { step: "delivered" },
      { step: "delivered", quoteId: "" },
      { step: "delivered", quoteId: "   " },
      { step: "delivered", quoteId: "q_1", note: "x" },
      { step: "received", quoteId: "q_1" },
      { step: "closed", note: "close it", quoteId: "q_1" },
    ];
    for (const requestBody of bodies) {
      const response = await progress(CHARGE_ID, requestBody);
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    }
    expect(mocks.deliverCharge).not.toHaveBeenCalled();
    expect(mocks.receiveCharge).not.toHaveBeenCalled();
    expect(mocks.closeCharge).not.toHaveBeenCalled();
  });

  it("14: should map quote_not_found, credit_missing, credit_present and forbidden", async () => {
    mocks.deliverCharge.mockResolvedValueOnce({ ok: false, reason: "quote_not_found" });
    const missing = await progress(CHARGE_ID, { step: "delivered", quoteId: "q_missing" });
    expect(missing.status).toBe(404);
    expect((await json(missing)).error?.message).toBe(CHARGE_ERRORS.notFound);

    mocks.deliverCharge.mockResolvedValueOnce({ ok: false, reason: "credit_missing" });
    const noCredit = await progress(CHARGE_ID, { step: "delivered", quoteId: "q_1" });
    const noCreditBody = await json(noCredit);
    expect(noCredit.status).toBe(409);
    expect(noCreditBody.error?.message).toBe(CHARGE_ERRORS.creditMissing);
    expect(noCreditBody.error?.details?.code).toBe("credit_missing");

    mocks.deliverCharge.mockResolvedValueOnce({
      ok: false, reason: "credit_missing", expectedCurrency: "AUD",
    });
    const currency = await progress(CHARGE_ID, { step: "delivered", quoteId: "q_1" });
    const currencyBody = await json(currency);
    expect(currency.status).toBe(409);
    expect(currencyBody.error?.message).toBe(CHARGE_ERRORS.creditCurrency("AUD"));
    expect(currencyBody.error?.details?.code).toBe("credit_missing");

    mocks.deliverCharge.mockResolvedValueOnce({ ok: false, reason: "credit_present" });
    const present = await progress(CHARGE_ID, { step: "delivered", quoteId: "q_1" });
    const presentBody = await json(present);
    expect(present.status).toBe(409);
    expect(presentBody.error?.message).toBe(CHARGE_ERRORS.state);
    expect(presentBody.error?.details?.code).toBe("credit_present");

    mocks.deliverCharge.mockResolvedValueOnce({ ok: false, reason: "forbidden" });
    const forbidden = await progress(CHARGE_ID, { step: "delivered", quoteId: "q_1" });
    const forbiddenBody = await json(forbidden);
    expect(forbidden.status).toBe(403);
    expect(forbiddenBody.error?.type).toBe("authorization_error");
    expect(forbiddenBody.error?.message).toBe(CHARGE_ERRORS.role);
  });

  it("15: should keep the received and closed branches unchanged", async () => {
    const received = await progress(CHARGE_ID, { step: "received" });
    expect(received.status).toBe(200);
    expect(mocks.receiveCharge).toHaveBeenCalledWith({}, ACTOR, VENDOR_USER, CHARGE_ID);
    expect(mocks.deliverCharge).not.toHaveBeenCalled();

    const closed = await progress(CHARGE_ID, { step: "closed", note: "  RA note  " });
    expect(closed.status).toBe(200);
    expect(mocks.closeCharge).toHaveBeenCalledWith({}, ACTOR, VENDOR_USER, {
      chargeId: CHARGE_ID, note: "RA note",
    });
    expect(mocks.deliverCharge).not.toHaveBeenCalled();
  });
});

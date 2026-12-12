/**
 * EBATT-903 Sprint 2: the buyer accept route (spec §5 Sprint 2 accept-route tests 1–8).
 *
 * `authenticateRequest` and `acceptCharge` are mocked; the real envelope, `CHARGE_ERRORS`,
 * `BUYER_COPY`, the wording constant, `ENGINEERING_CHARGE_MAX_MINOR` and `PRICE_CURRENCIES` run, so
 * the route wiring is what is under test. No custom catch: a rejected library error reaches the
 * framework (test 8).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  acceptCharge: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/auth-middleware")>()),
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@/lib/engineering-charge/buyer-actions", () => ({
  acceptCharge: mocks.acceptCharge,
}));

import { POST } from "@/app/api/v1/engineering-charges/[id]/accept/route";
import {
  BUYER_COPY, CHARGE_ERRORS, ENGINEERING_CHARGE_WORDING_VERSION,
} from "@/lib/engineering-charge/copy";

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const TENANT_ID = "ra-ec903";
const BUYER_ORG = "org_ra_ec903";
const BUYER_USER = "ra903-user-buyer";
const BUYER_EMAIL = "ra903-buyer@e2e.invalid";
const CHARGE_ID = "ec_ra903_1";
const VALID_BODY = {
  amountMinor: 123456,
  currency: "AUD",
  wordingVersion: ENGINEERING_CHARGE_WORDING_VERSION,
  contactConsent: true,
};

const ACTOR = {
  org: { id: BUYER_ORG },
  membershipRole: "owner",
  projectAccess: "all",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const BUYER_READ = {
  viewer: "buyer",
  charge: { id: CHARGE_ID, status: "accepted", acceptedAmountMinor: 123456, acceptedCurrency: "AUD" },
  history: [],
};

function authSuccess(): Record<string, unknown> {
  return {
    success: true,
    tenant: { id: TENANT_ID },
    context: {
      authMethod: "session",
      userId: BUYER_USER,
      email: BUYER_EMAIL,
      tenantId: TENANT_ID,
      role: "user",
      actor: ACTOR,
    },
  };
}

function acceptRequest(id: string, body: unknown, raw = false): NextRequest {
  const suffix = id === "" ? "" : `/${id}`;
  return new NextRequest(`https://${TENANT_ID}.test/api/v1/engineering-charges${suffix}/accept`, {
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

function accept(id: string, body: unknown, raw = false): Promise<Response> {
  return POST(acceptRequest(id, body, raw), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT] = { env: { DB: {} } };
  mocks.authenticateRequest.mockResolvedValue(authSuccess());
  mocks.acceptCharge.mockResolvedValue({ ok: true, read: BUYER_READ });
});

afterEach(() => {
  delete (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT];
});

describe("POST /api/v1/engineering-charges/{id}/accept", () => {
  it("1: should answer 401 authentication_error when unauthenticated and call no library", async () => {
    mocks.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });

    const response = await accept(CHARGE_ID, VALID_BODY);

    expect(response.status).toBe(401);
    expect((await json(response)).error?.type).toBe("authentication_error");
    expect(mocks.acceptCharge).not.toHaveBeenCalled();
  });

  it("2: should answer 400 Invalid request body for every invalid body and call no library", async () => {
    const bodies: unknown[] = [
      { currency: "AUD", wordingVersion: ENGINEERING_CHARGE_WORDING_VERSION, contactConsent: true },
      { ...VALID_BODY, amountMinor: 0 },
      { ...VALID_BODY, amountMinor: -1 },
      { ...VALID_BODY, amountMinor: 2 ** 53 },
      { ...VALID_BODY, amountMinor: 100000001 },
      { ...VALID_BODY, amountMinor: "1" },
      { ...VALID_BODY, currency: "XYZ" },
      { ...VALID_BODY, wordingVersion: "ec-wording@0" },
      { ...VALID_BODY, contactConsent: false },
      { ...VALID_BODY, extra: true },
    ];
    for (const body of bodies) {
      const response = await accept(CHARGE_ID, body);
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    }
    const malformed = await accept(CHARGE_ID, "{not json", true);
    expect(malformed.status).toBe(400);
    expect((await json(malformed)).error?.message).toBe(CHARGE_ERRORS.body);
    expect(mocks.acceptCharge).not.toHaveBeenCalled();
  });

  it("3: should pass a valid body through with the caller and return the library read", async () => {
    const response = await accept(CHARGE_ID, VALID_BODY);

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(BUYER_READ);
    expect(mocks.acceptCharge).toHaveBeenCalledWith(
      {},
      { actor: ACTOR, userId: BUYER_USER, email: BUYER_EMAIL },
      {
        chargeId: CHARGE_ID,
        amountMinor: 123456,
        currency: "AUD",
        wordingVersion: ENGINEERING_CHARGE_WORDING_VERSION,
      },
    );
  });

  it("4: should map not_found/forbidden/illegal_state and answer 409 X-3 with details.code", async () => {
    mocks.acceptCharge.mockResolvedValueOnce({ ok: false, reason: "not_found" });
    const missing = await accept(CHARGE_ID, VALID_BODY);
    expect(missing.status).toBe(404);
    expect((await json(missing)).error?.message).toBe(CHARGE_ERRORS.notFound);

    mocks.acceptCharge.mockResolvedValueOnce({ ok: false, reason: "forbidden" });
    const forbidden = await accept(CHARGE_ID, VALID_BODY);
    const forbiddenBody = await json(forbidden);
    expect(forbidden.status).toBe(403);
    expect(forbiddenBody.error?.type).toBe("authorization_error");
    expect(forbiddenBody.error?.message).toBe(CHARGE_ERRORS.role);

    mocks.acceptCharge.mockResolvedValueOnce({ ok: false, reason: "illegal_state" });
    const illegal = await accept(CHARGE_ID, VALID_BODY);
    const illegalBody = await json(illegal);
    expect(illegal.status).toBe(409);
    expect(illegalBody.error?.type).toBe("validation_error");
    expect(illegalBody.error?.message).toBe(CHARGE_ERRORS.state);
    expect(illegalBody.error?.details?.code).toBe("illegal_state");
  });

  it("5: should answer 409 charge_changed with S-19 naming the vendor", async () => {
    mocks.acceptCharge.mockResolvedValue({
      ok: false,
      reason: "charge_changed",
      read: {
        viewer: "buyer",
        charge: { id: CHARGE_ID, status: "offered", vendorDisplayName: "RA EC 903",
          amountMinor: 654321, currency: "AUD" },
        history: [],
      },
    });

    const response = await accept(CHARGE_ID, VALID_BODY);

    const body = await json(response);
    expect(response.status).toBe(409);
    expect(body.error?.message).toBe(BUYER_COPY.chargeChanged("RA EC 903"));
    expect(body.error?.details?.code).toBe("charge_changed");
  });

  it("6: should fall back to X-3 when charge_changed carries no readable charge", async () => {
    mocks.acceptCharge.mockResolvedValue({ ok: false, reason: "charge_changed" });

    const response = await accept(CHARGE_ID, VALID_BODY);

    const body = await json(response);
    expect(response.status).toBe(409);
    expect(body.error?.message).toBe(CHARGE_ERRORS.state);
    expect(body.error?.details?.code).toBe("charge_changed");
  });

  it("7: should answer 404 without calling the library for an over-long or empty id", async () => {
    const long = await accept("x".repeat(129), VALID_BODY);
    const empty = await accept("", VALID_BODY);

    for (const response of [long, empty]) {
      expect(response.status).toBe(404);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.notFound);
    }
    expect(mocks.acceptCharge).not.toHaveBeenCalled();
  });

  it("8: should let a rejected library error reject the handler so the framework answers 500", async () => {
    mocks.acceptCharge.mockRejectedValue(new Error("store failed"));

    await expect(accept(CHARGE_ID, VALID_BODY)).rejects.toThrow("store failed");
  });
});

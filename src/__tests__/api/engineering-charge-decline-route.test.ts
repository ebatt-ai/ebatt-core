/**
 * EBATT-903 Sprint 3: the buyer decline/withdraw route (spec §5 Sprint 3 decline-route tests 1–6).
 *
 * `authenticateRequest`, `declineCharge` and `withdrawCharge` are mocked; the real envelope, Zod
 * body and `CHARGE_ERRORS` run, so the route wiring is what is under test. No custom catch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  declineCharge: vi.fn(),
  withdrawCharge: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/auth-middleware")>()),
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@/lib/engineering-charge/buyer-actions", () => ({
  declineCharge: mocks.declineCharge,
  withdrawCharge: mocks.withdrawCharge,
}));

import { POST } from "@/app/api/v1/engineering-charges/[id]/decline/route";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const TENANT_ID = "ra-ec903";
const BUYER_ORG = "org_ra_ec903";
const BUYER_USER = "ra903-user-buyer";
const BUYER_EMAIL = "ra903-buyer@e2e.invalid";
const CHARGE_ID = "ec_ra903_1";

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
  charge: { id: CHARGE_ID, status: "declined" },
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

function declineRequest(id: string, body: unknown, raw = false): NextRequest {
  const suffix = id === "" ? "" : `/${id}`;
  return new NextRequest(`https://${TENANT_ID}.test/api/v1/engineering-charges${suffix}/decline`, {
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

function decline(id: string, body: unknown, raw = false): Promise<Response> {
  return POST(declineRequest(id, body, raw), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT] = { env: { DB: {} } };
  mocks.authenticateRequest.mockResolvedValue(authSuccess());
  mocks.declineCharge.mockResolvedValue({ ok: true, read: BUYER_READ });
  mocks.withdrawCharge.mockResolvedValue({ ok: true, read: BUYER_READ });
});

afterEach(() => {
  delete (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT];
});

describe("POST /api/v1/engineering-charges/{id}/decline", () => {
  it("1: should answer 401 authentication_error when unauthenticated and call no library", async () => {
    mocks.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });

    const response = await decline(CHARGE_ID, { action: "decline" });

    expect(response.status).toBe(401);
    expect((await json(response)).error?.type).toBe("authentication_error");
    expect(mocks.declineCharge).not.toHaveBeenCalled();
    expect(mocks.withdrawCharge).not.toHaveBeenCalled();
  });

  it("2: should map decline to declineCharge and withdraw to withdrawCharge with the caller", async () => {
    await decline(CHARGE_ID, { action: "decline" });
    expect(mocks.declineCharge).toHaveBeenCalledWith(
      {},
      { actor: ACTOR, userId: BUYER_USER, email: BUYER_EMAIL },
      CHARGE_ID,
    );
    expect(mocks.withdrawCharge).not.toHaveBeenCalled();

    await decline(CHARGE_ID, { action: "withdraw" });
    expect(mocks.withdrawCharge).toHaveBeenCalledWith(
      {},
      { actor: ACTOR, userId: BUYER_USER, email: BUYER_EMAIL },
      CHARGE_ID,
    );
  });

  it("3: should answer 400 Invalid request body for every invalid body and call no library", async () => {
    const bodies: unknown[] = [
      {},
      { action: "cancel" },
      { action: "decline", extra: true },
    ];
    for (const body of bodies) {
      const response = await decline(CHARGE_ID, body);
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    }
    const malformed = await decline(CHARGE_ID, "{not json", true);
    expect(malformed.status).toBe(400);
    expect((await json(malformed)).error?.message).toBe(CHARGE_ERRORS.body);
    expect(mocks.declineCharge).not.toHaveBeenCalled();
    expect(mocks.withdrawCharge).not.toHaveBeenCalled();
  });

  it("4: should map not_found/forbidden/illegal_state and answer 409 with details.code", async () => {
    mocks.declineCharge.mockResolvedValueOnce({ ok: false, reason: "not_found" });
    const missing = await decline(CHARGE_ID, { action: "decline" });
    expect(missing.status).toBe(404);
    expect((await json(missing)).error?.message).toBe(CHARGE_ERRORS.notFound);

    mocks.declineCharge.mockResolvedValueOnce({ ok: false, reason: "forbidden" });
    const forbidden = await decline(CHARGE_ID, { action: "decline" });
    const forbiddenBody = await json(forbidden);
    expect(forbidden.status).toBe(403);
    expect(forbiddenBody.error?.type).toBe("authorization_error");
    expect(forbiddenBody.error?.message).toBe(CHARGE_ERRORS.role);

    mocks.withdrawCharge.mockResolvedValueOnce({ ok: false, reason: "illegal_state" });
    const illegal = await decline(CHARGE_ID, { action: "withdraw" });
    const illegalBody = await json(illegal);
    expect(illegal.status).toBe(409);
    expect(illegalBody.error?.type).toBe("validation_error");
    expect(illegalBody.error?.message).toBe(CHARGE_ERRORS.state);
    expect(illegalBody.error?.details?.code).toBe("illegal_state");
  });

  it("5: should answer 404 without calling the library for an over-long or empty id", async () => {
    const long = await decline("x".repeat(129), { action: "decline" });
    const empty = await decline("", { action: "decline" });

    for (const response of [long, empty]) {
      expect(response.status).toBe(404);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.notFound);
    }
    expect(mocks.declineCharge).not.toHaveBeenCalled();
    expect(mocks.withdrawCharge).not.toHaveBeenCalled();
  });

  it("6: should return the library read unchanged on 200", async () => {
    const response = await decline(CHARGE_ID, { action: "decline" });

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(BUYER_READ);
  });
});

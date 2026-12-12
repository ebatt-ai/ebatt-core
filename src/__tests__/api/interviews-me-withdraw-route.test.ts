/**
 * EBATT-720 Sprint 2 cases 1-8 and A4 (SPEC §4.3, §5 S2; plan S2.6.a): POST
 * /api/v1/interviews/me/withdraw with the respondent chain mocked and `withdrawInvitation` a spy.
 * Every case asserts both the status and whether the library was called, so none can pass
 * vacuously. The chain's one error line is A3's: `{ event, requestId, errorName }`, never the
 * message (A4's fixture holds an address and answer text that must not reach it).
 *
 * Addresses are synthetic (`ra720-*@e2e.invalid`, A5).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import type { RespondentInvitation } from "@/lib/interviews/respondent-access";
import type { WithdrawalResult } from "@/lib/interviews/withdrawal-bodies";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  findSentInvitation: vi.fn(),
  findWithdrawnInvitation: vi.fn(),
  markInvitationOpened: vi.fn(),
  withdrawInvitation: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
}));

vi.mock("@/lib/interviews/respondent-access", () => ({
  findSentInvitation: hoisted.findSentInvitation,
  findWithdrawnInvitation: hoisted.findWithdrawnInvitation,
  markInvitationOpened: hoisted.markInvitationOpened,
}));

vi.mock("@/lib/interviews/withdrawal", () => ({
  withdrawInvitation: hoisted.withdrawInvitation,
}));

import * as route from "@/app/api/v1/interviews/me/withdraw/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/interviews/me/withdraw";
const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };

const invitation: RespondentInvitation = {
  id: "iinv-1",
  cohortId: "icoh-1",
  email: "ra720-r1@e2e.invalid",
  personName: "RA synthetic person",
  organisationName: "RA synthetic firm",
  channelRole: "installer",
  firstOpenedAt: null,
};

/** Distinct per-field numbers, so a route that reshaped or dropped a field fails case 6. */
const FIXTURE: WithdrawalResult = {
  withdrawnAt: "2026-11-16 10:00:00",
  deleted: {
    answers: 3, messages: 2, reviews: 1, verdicts: 1, artefactRows: 0, responses: 1, consents: 2,
  },
  artefactsPendingDeletion: 0,
  invitationWithdrawn: true,
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: WithdrawalResult;
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;

const postRequest = (body: unknown): NextRequest => new NextRequest(URL_UNDER_TEST, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const sessionContext = (email: string): Record<string, unknown> => ({
  authMethod: "session",
  userId: "u-respondent-1",
  email,
  tenantId: "ebatt",
  role: "user",
  rateLimitTier: "free",
});

/** Signed in, home site, a sent invitation and a withdrawn outcome (overridable per case). */
function matchedCaller(): void {
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: sessionContext("Invited@Example.com"), tenant: HOME_SITE,
  });
  hoisted.findSentInvitation.mockResolvedValue(invitation);
  hoisted.withdrawInvitation.mockResolvedValue({ kind: "withdrawn", result: FIXTURE });
}

let consoleError: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.findSentInvitation.mockReset();
  hoisted.findWithdrawnInvitation.mockReset();
  hoisted.findWithdrawnInvitation.mockResolvedValue(null);
  hoisted.markInvitationOpened.mockReset();
  hoisted.withdrawInvitation.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  matchedCaller();
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
});

describe("POST /api/v1/interviews/me/withdraw (EBATT-720 Sprint 2)", () => {
  it("case 1: a signed-out caller is 401 and the library is not called", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });

    const response = await route.POST(postRequest({ confirm: true }));

    expect(response.status).toBe(401);
    expect((await errorBody(response)).error.type).toBe("authentication_error");
    expect(hoisted.withdrawInvitation).not.toHaveBeenCalled();
  });

  it("case 2: an API-key caller is 401 session_required and the library is not called", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: { ...sessionContext("invited@example.com"), authMethod: "api_key" },
      tenant: HOME_SITE,
    });

    const response = await route.POST(postRequest({ confirm: true }));

    expect(response.status).toBe(401);
    expect((await errorBody(response)).error.details).toEqual({ code: "session_required" });
    expect(hoisted.withdrawInvitation).not.toHaveBeenCalled();
  });

  it("case 3: a tenant host is 404 before authentication and the library", async () => {
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });

    const response = await route.POST(postRequest({ confirm: true }));

    expect(response.status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
    expect(hoisted.withdrawInvitation).not.toHaveBeenCalled();
  });

  it("case 4: a session with no sent invitation is 404 with the lower-cased address", async () => {
    hoisted.findSentInvitation.mockResolvedValue(null);

    const response = await route.POST(postRequest({ confirm: true }));

    expect(response.status).toBe(404);
    expect((await errorBody(response)).error.details).toEqual({
      code: "invitation_not_found",
      signedInAs: "invited@example.com",
    });
    expect(hoisted.withdrawInvitation).not.toHaveBeenCalled();
  });

  it("case 5: four bad bodies are each 400 invalid_body and write nothing", async () => {
    for (const body of ["{not json", {}, { confirm: false }, { confirm: true, x: 1 }]) {
      const response = await route.POST(postRequest(body));
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await errorBody(response)).error.details?.code).toBe("invalid_body");
    }
    expect(hoisted.withdrawInvitation).not.toHaveBeenCalled();
  });

  it("case 6: { confirm: true } answers 200 with the result and the EBATT-720 standard", async () => {
    const response = await route.POST(postRequest({ confirm: true }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(FIXTURE);
    expect(body.metadata.standard).toBe("EBATT-720");
    expect(hoisted.withdrawInvitation).toHaveBeenCalledTimes(1);
    expect(hoisted.withdrawInvitation).toHaveBeenCalledWith(DB, "iinv-1");
  });

  it("case 7: both non-withdrawn outcomes are the chain's 404 invitation_not_found", async () => {
    for (const kind of ["invitation_not_sent", "already_withdrawn"]) {
      hoisted.withdrawInvitation.mockResolvedValue({ kind });
      const response = await route.POST(postRequest({ confirm: true }));
      expect(response.status, kind).toBe(404);
      expect((await errorBody(response)).error.details?.code).toBe("invitation_not_found");
    }
  });

  it("case 8: a throwing library is a 500 and one error line with no address or answer text", async () => {
    hoisted.withdrawInvitation.mockRejectedValue(
      new Error("ra720 fixture a@e2e.invalid answer text"),
    );

    const response = await route.POST(postRequest({ confirm: true }));

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    expect(Object.keys(JSON.parse(line)).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(JSON.parse(line)).toMatchObject({
      event: "interview_me_withdraw_post_error",
      errorName: "Error",
      requestId: expect.any(String),
    });
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
  });
});

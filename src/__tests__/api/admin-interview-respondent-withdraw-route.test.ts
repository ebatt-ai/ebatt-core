/**
 * EBATT-720 Sprint 2 cases 9-18, A4 and A7 (SPEC §4.4, §5 S2; plan S2.6.b): POST
 * /api/v1/admin/interviews/respondents/[id]/withdraw. `route-context.ts` is NOT mocked, so the real
 * env → home site → cookie session chain is under test; the guard, the library and the auth helper
 * are. Every refusal asserts its status and that no write was attempted.
 *
 * A4: the catch line is `{ event, requestId, errorName }` only — the throwing fixture's message
 * holds an address and answer text that must not reach it. A7: one success audit line with exactly
 * `{ event, requestId, operatorUserId, respondentId, contactErased }`, never on a refusal.
 *
 * Fixtures are synthetic (`ra720-*` ids and addresses, A5).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { PendingArtefactRetry, WithdrawalResult } from "@/lib/interviews/withdrawal-bodies";
import type { WithdrawTarget } from "@/lib/interviews/withdrawal";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  findWithdrawTarget: vi.fn(),
  withdrawRespondent: vi.fn(),
  eraseInvitationContact: vi.fn(),
  retryPendingArtefacts: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

vi.mock("@/lib/interviews/withdrawal", () => ({
  findWithdrawTarget: hoisted.findWithdrawTarget,
  withdrawRespondent: hoisted.withdrawRespondent,
  eraseInvitationContact: hoisted.eraseInvitationContact,
  retryPendingArtefacts: hoisted.retryPendingArtefacts,
}));

import * as route from "@/app/api/v1/admin/interviews/respondents/[id]/withdraw/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const RESPONDENT_ID = "irsp-1";
const INVITATION_ID = "iinv-1";
const URL_UNDER_TEST = `https://ebatt.ai/api/v1/admin/interviews/respondents/${RESPONDENT_ID}/withdraw`;
const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };
const PARAMS = { params: Promise.resolve({ id: RESPONDENT_ID }) };

const operatorActor = {
  org: null, membershipRole: null, projectAccess: null,
  canSeeCost: false, capabilities: [], isOperatorStaff: true,
};

const superAdminOperator = {
  authMethod: "session" as const,
  userId: "u-op-1",
  email: "op@example.com",
  tenantId: "ebatt",
  role: "super_admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: operatorActor,
};

const adminOperator = { ...superAdminOperator, role: "admin" as const };
const nonOperatorSuperAdmin = {
  ...superAdminOperator,
  actor: { ...operatorActor, isOperatorStaff: false },
};

const activeTarget: WithdrawTarget = { id: RESPONDENT_ID, invitationId: INVITATION_ID, status: "active" };
const withdrawnTarget: WithdrawTarget = { id: RESPONDENT_ID, invitationId: INVITATION_ID, status: "withdrawn" };

/** Distinct per-field numbers, so a route that reshaped or dropped a field fails deep-equality. */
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
  result: {
    respondentId: string;
    withdrawal: WithdrawalResult | null;
    contactErased: boolean;
    pendingArtefacts: PendingArtefactRetry | null;
  };
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;

const postRequest = (body: unknown): NextRequest => new NextRequest(URL_UNDER_TEST, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const authenticate = (context: Record<string, unknown> = superAdminOperator): void => {
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context, tenant: HOME_SITE,
  });
};

let consoleError: MockInstance;
let consoleLog: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenantById.mockReset();
  hoisted.findWithdrawTarget.mockReset();
  hoisted.withdrawRespondent.mockReset();
  hoisted.eraseInvitationContact.mockReset();
  hoisted.retryPendingArtefacts.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.resolveTenantById.mockResolvedValue(HOME_SITE);
  authenticate();
  hoisted.findWithdrawTarget.mockResolvedValue(activeTarget);
  hoisted.withdrawRespondent.mockResolvedValue({ kind: "withdrawn", result: FIXTURE });
  hoisted.eraseInvitationContact.mockResolvedValue(true);
  hoisted.retryPendingArtefacts.mockResolvedValue({ removed: 0, stillPending: 0 });
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
  consoleLog.mockRestore();
});

describe("POST /api/v1/admin/interviews/respondents/[id]/withdraw (EBATT-720 Sprint 2)", () => {
  it("case 9: an anonymous caller is 401 and no target is read", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });

    const response = await route.POST(postRequest({ confirm: true }), PARAMS);

    expect(response.status).toBe(401);
    expect((await errorBody(response)).error.type).toBe("authentication_error");
    expect(hoisted.findWithdrawTarget).not.toHaveBeenCalled();
  });

  it("case 10: an API-key caller is 403 session_required and no target is read", async () => {
    authenticate({ ...superAdminOperator, authMethod: "api_key" });

    const response = await route.POST(postRequest({ confirm: true }), PARAMS);

    expect(response.status).toBe(403);
    expect((await errorBody(response)).error.details).toEqual({ code: "session_required" });
    expect(hoisted.findWithdrawTarget).not.toHaveBeenCalled();
  });

  it("case 11: an admin operator is 403 with requireRole's message and no target read", async () => {
    authenticate(adminOperator);

    const response = await route.POST(postRequest({ confirm: true }), PARAMS);

    expect(response.status).toBe(403);
    expect((await errorBody(response)).error.message).toBe(
      "This action requires super_admin role. Your current role is admin.",
    );
    expect(hoisted.findWithdrawTarget).not.toHaveBeenCalled();
  });

  it("case 12: a super_admin outside the operator org is 403 with OPERATOR_ONLY_ERROR", async () => {
    authenticate(nonOperatorSuperAdmin);

    const response = await route.POST(postRequest({ confirm: true }), PARAMS);

    expect(response.status).toBe(403);
    expect((await errorBody(response)).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(hoisted.findWithdrawTarget).not.toHaveBeenCalled();
  });

  it("case 13: a tenant host is 404 before authentication and the target read", async () => {
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });

    const response = await route.POST(postRequest({ confirm: true }), PARAMS);

    expect(response.status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
    expect(hoisted.findWithdrawTarget).not.toHaveBeenCalled();
  });

  it("case 14: four bad bodies are each 400 invalid_body and read no target", async () => {
    for (const body of ["{not json", {}, { confirm: false }, { confirm: true, x: 1 }]) {
      const response = await route.POST(postRequest(body), PARAMS);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await errorBody(response)).error.details?.code).toBe("invalid_body");
    }
    expect(hoisted.findWithdrawTarget).not.toHaveBeenCalled();
  });

  it("case 15: an unknown respondent id is 404 respondent_not_found", async () => {
    hoisted.findWithdrawTarget.mockResolvedValue(null);

    const response = await route.POST(postRequest({ confirm: true }), PARAMS);

    expect(response.status).toBe(404);
    expect((await errorBody(response)).error.details).toEqual({ code: "respondent_not_found" });
  });

  it("case 16: a withdrawn target without eraseContact is 409 and writes nothing", async () => {
    hoisted.findWithdrawTarget.mockResolvedValue(withdrawnTarget);

    const response = await route.POST(postRequest({ confirm: true }), PARAMS);

    expect(response.status).toBe(409);
    expect((await errorBody(response)).error.details).toEqual({ code: "already_withdrawn" });
    expect(hoisted.withdrawRespondent).not.toHaveBeenCalled();
    expect(hoisted.eraseInvitationContact).not.toHaveBeenCalled();
    // A7's negative half: a refusal is not a withdrawal, so no audit line.
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 17: an active target is withdrawn then erased, in that order", async () => {
    const response = await route.POST(
      postRequest({ confirm: true, eraseContact: true }), PARAMS,
    );

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result).toEqual({
      respondentId: RESPONDENT_ID, withdrawal: FIXTURE, contactErased: true, pendingArtefacts: null,
    });
    expect(body.metadata.standard).toBe("EBATT-720");
    expect(hoisted.retryPendingArtefacts).not.toHaveBeenCalled();
    expect(hoisted.withdrawRespondent).toHaveBeenCalledTimes(1);
    expect(hoisted.withdrawRespondent).toHaveBeenCalledWith(DB, activeTarget);
    expect(hoisted.eraseInvitationContact).toHaveBeenCalledTimes(1);
    expect(hoisted.eraseInvitationContact).toHaveBeenCalledWith(DB, INVITATION_ID);
    expect(hoisted.withdrawRespondent.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.eraseInvitationContact.mock.invocationCallOrder[0],
    );
  });

  it("case 18 and A9: a withdrawn target with eraseContact erases and retries the pending objects", async () => {
    hoisted.findWithdrawTarget.mockResolvedValue(withdrawnTarget);

    for (const recovery of [
      { removed: 1, stillPending: 0 },
      { removed: 0, stillPending: 1 },
      { removed: 0, stillPending: 0 },
    ] satisfies PendingArtefactRetry[]) {
      hoisted.retryPendingArtefacts.mockClear();
      hoisted.retryPendingArtefacts.mockResolvedValue(recovery);

      const response = await route.POST(
        postRequest({ confirm: true, eraseContact: true }), PARAMS,
      );

      expect(response.status).toBe(200);
      const body = await successBody(response);
      expect(body.result).toEqual({
        respondentId: RESPONDENT_ID, withdrawal: null, contactErased: true,
        pendingArtefacts: recovery,
      });
      expect(hoisted.withdrawRespondent).not.toHaveBeenCalled();
      expect(hoisted.eraseInvitationContact).toHaveBeenCalledWith(DB, INVITATION_ID);
      expect(hoisted.retryPendingArtefacts).toHaveBeenCalledTimes(1);
      expect(hoisted.retryPendingArtefacts).toHaveBeenCalledWith(DB, RESPONDENT_ID);
    }
  });

  it("A9: a withdrawn target without eraseContact stays 409 and retries nothing", async () => {
    hoisted.findWithdrawTarget.mockResolvedValue(withdrawnTarget);

    const response = await route.POST(postRequest({ confirm: true }), PARAMS);

    expect(response.status).toBe(409);
    expect(hoisted.retryPendingArtefacts).not.toHaveBeenCalled();
  });

  it("A4: a throwing write is a 500 and one error line with no address or answer text", async () => {
    hoisted.withdrawRespondent.mockRejectedValue(
      new Error("ra720 fixture a@e2e.invalid answer text"),
    );

    const response = await route.POST(postRequest({ confirm: true }), PARAMS);

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    expect(Object.keys(JSON.parse(line)).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(JSON.parse(line)).toMatchObject({
      event: "interview_respondent_withdraw_error",
      errorName: "Error",
      requestId: expect.any(String),
    });
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("A7: one audit line on success, with exactly the five permitted keys", async () => {
    const response = await route.POST(
      postRequest({ confirm: true, eraseContact: true }), PARAMS,
    );

    expect(response.status).toBe(200);
    expect(consoleLog).toHaveBeenCalledTimes(1);
    const line = consoleLog.mock.calls[0][0] as string;
    expect(Object.keys(JSON.parse(line)).sort()).toEqual([
      "contactErased", "event", "operatorUserId", "requestId", "respondentId",
    ]);
    expect(JSON.parse(line)).toMatchObject({
      event: "interview_respondent_withdrawn",
      operatorUserId: "u-op-1",
      respondentId: RESPONDENT_ID,
      contactErased: true,
      requestId: expect.any(String),
    });
    expect(line).not.toContain("@");
    // A9: the retry counts stay out of the audit line (V8).
    expect(line).not.toContain("pendingArtefacts");
  });
});

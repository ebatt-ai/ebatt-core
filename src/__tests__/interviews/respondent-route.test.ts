/**
 * EBATT-713 Sprint 1 cases 6-11 (SPEC §5): the shared chain of
 * src/lib/interviews/respondent-route.ts with mocked auth, tenant and access module. Mocks follow
 * src/__tests__/api/admin-interview-bank-route.test.ts: `authenticateRequest` and `resolveTenant`
 * are mocked, and the tenant mock must export DEFAULT_TENANT_ID because route-context.ts imports
 * both. The access module is mocked, so D1 is never read; `DB` only has to be truthy for
 * `interviewRouteEnv`.
 *
 * Proves: the host check precedes authentication, an auth failure passes through, an API key is a
 * 401 before any lookup, a missing invitation is a 404 echoing the normalised address (with the
 * withdrawn details of EBATT-742 when the address's invitation was withdrawn), the session
 * email is trimmed and lower-cased, and amendment A3's log line carries event, requestId and
 * errorName only.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { apiSuccess } from "@/lib/api/response";
import type { RespondentInvitation } from "@/lib/interviews/respondent-access";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  findSentInvitation: vi.fn(),
  findWithdrawnInvitation: vi.fn(),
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
}));

import {
  RESPONDENT_STANDARD,
  respondentRefusal,
  withRespondent,
  type RespondentCaller,
} from "@/lib/interviews/respondent-route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/interviews/me";
const EVENT = "interview_me_get_error";
const SEEDED_ANSWER_TEXT = "RA-713 seeded answer text";

const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };
const TENANT_SITE = { id: "kereru", domain: "kereru.example" };

const invitation: RespondentInvitation = {
  id: "iinv-1",
  cohortId: "icoh-1",
  email: "invited@example.com",
  personName: "Pat Example",
  organisationName: "Example Ltd",
  channelRole: "installer",
  firstOpenedAt: null,
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: Record<string, unknown>;
}

const sessionContext = (email: string): Record<string, unknown> => ({
  authMethod: "session",
  userId: "u-respondent-1",
  email,
  tenantId: "ebatt",
  role: "user",
  rateLimitTier: "free",
});

const signedIn = (context: Record<string, unknown>): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context, tenant: HOME_SITE });
};

const request = (): NextRequest => new NextRequest(URL_UNDER_TEST);

const handler = () =>
  vi.fn(async (caller: RespondentCaller): Promise<Response> =>
    apiSuccess({ invitationId: caller.invitation.id }, {
      standard: RESPONDENT_STANDARD,
      requestId: caller.requestId,
    }),
  );

let consoleError: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.findSentInvitation.mockReset();
  hoisted.findWithdrawnInvitation.mockReset();
  hoisted.findWithdrawnInvitation.mockResolvedValue(null);
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
});

describe("EBATT-713 Sprint 1 — respondent route chain (case 6-7)", () => {
  it("answers 404 on a tenant host before authenticateRequest is called", async () => {
    hoisted.resolveTenant.mockResolvedValue(TENANT_SITE);
    const run = handler();

    const response = await withRespondent(request(), EVENT, run);

    expect(response.status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
    expect(hoisted.findSentInvitation).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("passes an authentication failure through with its own status and message", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false,
      error: "Sign in to continue",
      status: 401,
    });
    const run = handler();

    const response = await withRespondent(request(), EVENT, run);

    expect(response.status).toBe(401);
    const body = (await response.json()) as ErrorBody;
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authentication_error");
    expect(body.error.message).toBe("Sign in to continue");
    expect(run).not.toHaveBeenCalled();
  });
});

describe("EBATT-713 Sprint 1 — respondent route chain (case 8-10)", () => {
  it("answers 401 session_required for an API-key caller without any lookup", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: { ...sessionContext(invitation.email), authMethod: "api_key" },
      tenant: HOME_SITE,
    });
    const run = handler();

    const response = await withRespondent(request(), EVENT, run);

    expect(response.status).toBe(401);
    const body = (await response.json()) as ErrorBody;
    expect(body.error.type).toBe("authentication_error");
    expect(body.error.details?.code).toBe("session_required");
    expect(hoisted.findSentInvitation).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("answers 404 invitation_not_found with the caller's own address", async () => {
    signedIn(sessionContext("nobody@example.com"));
    hoisted.findSentInvitation.mockResolvedValue(null);
    const run = handler();

    const response = await withRespondent(request(), EVENT, run);

    expect(response.status).toBe(404);
    const body = (await response.json()) as ErrorBody;
    expect(body.error.type).toBe("validation_error");
    expect(body.error.details?.code).toBe("invitation_not_found");
    expect(body.error.details?.signedInAs).toBe("nobody@example.com");
    expect(run).not.toHaveBeenCalled();
  });

  it("trims and lower-cases the session email before the lookup", async () => {
    signedIn(sessionContext(" Invited@Example.COM"));
    hoisted.findSentInvitation.mockResolvedValue(invitation);
    const run = handler();

    const response = await withRespondent(request(), EVENT, run);

    expect(response.status).toBe(200);
    expect(hoisted.findSentInvitation).toHaveBeenCalledTimes(1);
    expect(hoisted.findSentInvitation).toHaveBeenCalledWith(DB, "invited@example.com");
    const body = (await response.json()) as SuccessBody;
    expect(body.result.invitationId).toBe("iinv-1");
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("EBATT-713 Sprint 1 — respondent route chain (case 11: A3 logging)", () => {
  it("answers 500 and logs exactly event, requestId and errorName", async () => {
    signedIn(sessionContext(invitation.email));
    hoisted.findSentInvitation.mockResolvedValue(invitation);

    const response = await withRespondent(request(), EVENT, async () => {
      throw new Error(`${SEEDED_ANSWER_TEXT} a@b.c`);
    });

    expect(response.status).toBe(500);
    const body = (await response.json()) as ErrorBody;
    expect(body.error.type).toBe("internal_error");
    expect(body.error.message).toBe("An unexpected error occurred");

    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = String(consoleError.mock.calls[0][0]);
    expect(line).not.toContain(SEEDED_ANSWER_TEXT);
    expect(line).not.toContain("a@b.c");
    const logged = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(logged).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(logged.event).toBe(EVENT);
    expect(logged.errorName).toBe("Error");
    expect(typeof logged.requestId).toBe("string");
    expect(logged.requestId).toBe(body.metadata.requestId);
  });

  it("maps 401 to authentication_error and the other refusals to validation_error", async () => {
    const unauthorized = respondentRefusal("req-1", 401, "session_required", "Session only");
    expect(unauthorized.status).toBe(401);
    const authBody = (await unauthorized.json()) as ErrorBody;
    expect(authBody.error.type).toBe("authentication_error");
    expect(authBody.error.details).toEqual({ code: "session_required" });

    const conflict = respondentRefusal("req-1", 409, "already_started", "Already started", {
      activeVersion: "consent@1",
    });
    expect(conflict.status).toBe(409);
    const conflictBody = (await conflict.json()) as ErrorBody;
    expect(conflictBody.error.type).toBe("validation_error");
    expect(conflictBody.error.details).toEqual({
      code: "already_started",
      activeVersion: "consent@1",
    });
  });
});

describe("EBATT-742 Sprint 1 — withdrawn details on the miss (cases 6-10)", () => {
  it("does not look up a withdrawn invitation when the sent one matched (case 6)", async () => {
    signedIn(sessionContext(invitation.email));
    hoisted.findSentInvitation.mockResolvedValue(invitation);
    const run = handler();

    const response = await withRespondent(request(), EVENT, run);

    expect(response.status).toBe(200);
    expect(hoisted.findWithdrawnInvitation).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("keeps the plain details when neither lookup matches (case 7)", async () => {
    signedIn(sessionContext("nobody@example.com"));
    hoisted.findSentInvitation.mockResolvedValue(null);
    const run = handler();

    const response = await withRespondent(request(), EVENT, run);

    expect(response.status).toBe(404);
    const body = (await response.json()) as ErrorBody;
    expect(body.error.details).toEqual({
      code: "invitation_not_found",
      signedInAs: "nobody@example.com",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("adds withdrawn, the stamp and the pending count to the 404 details (case 8)", async () => {
    signedIn(sessionContext("nobody@example.com"));
    hoisted.findSentInvitation.mockResolvedValue(null);
    hoisted.findWithdrawnInvitation.mockResolvedValue({
      withdrawnAt: "2026-11-19 09:30:00",
      artefactsPendingDeletion: 1,
    });
    const run = handler();

    const response = await withRespondent(request(), EVENT, run);

    expect(response.status).toBe(404);
    const body = (await response.json()) as ErrorBody;
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("No interview invitation for this address");
    expect(body.error.details).toEqual({
      code: "invitation_not_found",
      signedInAs: "nobody@example.com",
      withdrawn: true,
      withdrawnAt: "2026-11-19 09:30:00",
      artefactsPendingDeletion: 1,
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("keeps a null withdrawnAt present in the details (case 9)", async () => {
    signedIn(sessionContext("nobody@example.com"));
    hoisted.findSentInvitation.mockResolvedValue(null);
    hoisted.findWithdrawnInvitation.mockResolvedValue({
      withdrawnAt: null,
      artefactsPendingDeletion: 0,
    });

    const response = await withRespondent(request(), EVENT, handler());

    expect(response.status).toBe(404);
    const body = (await response.json()) as ErrorBody;
    expect(body.error.details?.withdrawn).toBe(true);
    expect("withdrawnAt" in (body.error.details ?? {})).toBe(true);
    expect(body.error.details?.withdrawnAt).toBeNull();
  });

  it("looks up the withdrawn invitation with the normalised session address (case 10)", async () => {
    signedIn(sessionContext("  NoBody@Example.com "));
    hoisted.findSentInvitation.mockResolvedValue(null);

    const response = await withRespondent(request(), EVENT, handler());

    expect(response.status).toBe(404);
    expect(hoisted.findWithdrawnInvitation).toHaveBeenCalledTimes(1);
    expect(hoisted.findWithdrawnInvitation).toHaveBeenCalledWith(DB, "nobody@example.com");
  });
});

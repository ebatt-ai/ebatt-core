/**
 * EBATT-707 Sprint 3: POST /api/v1/admin/interviews/invitations/[id]/send with mocked auth,
 * tenant and sendInvitation (SPEC §5 Sprint 3 cases 1-4 plus the 500 logging case). The tenant
 * mock exports DEFAULT_TENANT_ID, resolveTenant and resolveTenantById: route-context.ts still
 * imports the first two, so a partial mock fails before any case runs; resolveTenantById stays only
 * so cases 4 and 10 can assert the route no longer performs the From lookup. The invitation-send
 * mock exports INTERVIEW_INVITATION_FROM because the route imports the constant. The six refusal
 * codes are literals here because the module is mocked (plan Test requirements); the real table is
 * asserted by invitation-send.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { InterviewInvitation } from "@/lib/interviews/types";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  sendInvitation: vi.fn(),
  INTERVIEW_INVITATION_FROM: "eBatt Limited <contact@ebatt.ai>",
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

vi.mock("@/lib/interviews/invitation-send", () => ({
  sendInvitation: hoisted.sendInvitation,
  INTERVIEW_INVITATION_FROM: hoisted.INTERVIEW_INVITATION_FROM,
}));

const CF_CTX = Symbol.for("__cloudflare-context__");
const INVITATION_ID = "iinv_fixture_1";
const URL_UNDER_TEST = `https://ebatt.ai/api/v1/admin/interviews/invitations/${INVITATION_ID}/send`;
const DB = { prepare: vi.fn() };
const ENV = { DB, RESEND_API_KEY: "test-key" };
const PARAMS = { params: Promise.resolve({ id: INVITATION_ID }) };
const FROM_EMAIL = "eBatt.ai <reports@ebatt.ai>";

const operatorContext = {
  authMethod: "session" as const,
  userId: "u-op-1",
  email: "op@example.com",
  tenantId: "ebatt",
  role: "admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: {
    org: null, membershipRole: null, projectAccess: null,
    canSeeCost: false, capabilities: [], isOperatorStaff: true,
  },
};

const nonOperatorContext = {
  ...operatorContext,
  actor: { ...operatorContext.actor, isOperatorStaff: false },
};

const sentFixture: InterviewInvitation = {
  id: INVITATION_ID,
  cohortId: "icoh_fixture_1",
  email: "alice@example.com",
  personName: null,
  organisationName: null,
  channelRole: "installer",
  status: "sent",
  gateConfirmationId: "igc_fixture_1",
  sendAttempts: 1,
  claimedAt: "2026-11-14 10:00:00",
  sentAt: "2026-11-14 10:00:01",
  sentBy: "u-op-1",
  firstOpenedAt: null,
  createdBy: "u-op-1",
  createdAt: "2026-11-14 09:00:00",
  updatedAt: "2026-11-14 10:00:01",
};

type Handler = (request: NextRequest, route: { params: Promise<{ id: string }> }) => Promise<Response>;
let post: Handler;

const postRequest = (): NextRequest => new NextRequest(URL_UNDER_TEST, { method: "POST" });

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
}
interface SuccessBody { success: true; result: Record<string, unknown> }
const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;

/** Signs the caller in as operator staff unless the case says otherwise. */
const authenticate = (
  context: Omit<typeof operatorContext, "authMethod"> & { authMethod?: string } = operatorContext,
): void => {
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context, tenant: { id: "ebatt", domain: "ebatt.ai" },
  });
};

beforeEach(async () => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenantById.mockReset();
  hoisted.sendInvitation.mockReset();
  hoisted.resolveTenant.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai" });
  hoisted.resolveTenantById.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai", fromEmail: FROM_EMAIL });
  hoisted.sendInvitation.mockResolvedValue({
    kind: "attempted", emailSent: true, invitation: sentFixture,
  });
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: ENV };
  const route = await import("@/app/api/v1/admin/interviews/invitations/[id]/send/route");
  post = route.POST as Handler;
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("POST /api/v1/admin/interviews/invitations/[id]/send (EBATT-707)", () => {
  it("1: refuses off-site, anonymous, API-key and non-operator callers without sending", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await post(postRequest(), PARAMS);
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");

    authenticate({ ...operatorContext, authMethod: "api_key" });
    const apiKey = await post(postRequest(), PARAMS);
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });

    authenticate(nonOperatorContext);
    const nonOperator = await post(postRequest(), PARAMS);
    expect(nonOperator.status).toBe(403);
    expect((await errorBody(nonOperator)).error.message).toBe(OPERATOR_ONLY_ERROR);

    hoisted.authenticateRequest.mockClear();
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    expect((await post(postRequest(), PARAMS)).status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
    expect(hoisted.sendInvitation).not.toHaveBeenCalled();
  });

  it("2: maps every refusal code to its status and details", async () => {
    authenticate();
    const cases: Array<{ code: string; status: number }> = [
      { code: "invitation_not_found", status: 404 },
      { code: "invitation_not_sendable", status: 409 },
      { code: "invitation_already_sent", status: 409 },
      { code: "send_in_progress", status: 409 },
      { code: "cohort_closed", status: 409 },
      { code: "gate_unconfirmed", status: 409 },
    ];
    for (const { code, status } of cases) {
      hoisted.sendInvitation.mockResolvedValue({
        kind: "refused", code,
        gateReason: code === "gate_unconfirmed" ? "never_confirmed" : null,
      });
      const response = await post(postRequest(), PARAMS);
      const details = (await errorBody(response)).error.details ?? {};
      expect(response.status).toBe(status);
      expect(details.code).toBe(code);
      if (code === "gate_unconfirmed") {
        expect(details.gateReason).toBe("never_confirmed");
      } else {
        expect(details).not.toHaveProperty("gateReason");
      }
    }
  });

  it("3: passes an attempted outcome through unchanged", async () => {
    authenticate();
    const failedFixture: InterviewInvitation = {
      ...sentFixture, status: "send_failed", sentAt: null, sentBy: null,
    };
    hoisted.sendInvitation.mockResolvedValue({
      kind: "attempted", emailSent: false, invitation: failedFixture,
    });
    const failed = await post(postRequest(), PARAMS);
    expect(failed.status).toBe(200);
    const failedBody = (await failed.json()) as SuccessBody;
    expect(failedBody.result.emailSent).toBe(false);
    expect((failedBody.result.invitation as InterviewInvitation).status).toBe("send_failed");

    hoisted.sendInvitation.mockResolvedValue({
      kind: "attempted", emailSent: true, invitation: sentFixture,
    });
    const sent = await post(postRequest(), PARAMS);
    expect(sent.status).toBe(200);
    expect(((await sent.json()) as SuccessBody).result.emailSent).toBe(true);
  });

  it("4: forwards the env key, the interview From and the session user", async () => {
    authenticate();
    await post(postRequest(), PARAMS);
    expect(hoisted.resolveTenantById).not.toHaveBeenCalled();
    expect(hoisted.sendInvitation).toHaveBeenCalledWith(DB, INVITATION_ID, {
      apiKey: "test-key", fromEmail: "eBatt Limited <contact@ebatt.ai>", sentBy: "u-op-1",
    });
  });

  it("10: forwards RESEND_API_BASE and the interview From (EBATT-733)", async () => {
    authenticate();
    const loopbackEnv = { ...ENV, RESEND_API_BASE: "http://127.0.0.1:4010" };
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: loopbackEnv };
    await post(postRequest(), PARAMS);
    expect(hoisted.resolveTenantById).not.toHaveBeenCalled();
    expect(hoisted.sendInvitation).toHaveBeenCalledWith(DB, INVITATION_ID, {
      apiKey: "test-key", apiBase: "http://127.0.0.1:4010",
      fromEmail: "eBatt Limited <contact@ebatt.ai>", sentBy: "u-op-1",
    });
  });

  it("5: a thrown send returns 500 and logs only { event, requestId, error }", async () => {
    authenticate();
    hoisted.sendInvitation.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await post(postRequest(), PARAMS);

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(spy).toHaveBeenCalledTimes(1);
    const raw = spy.mock.calls[0][0] as string;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["error", "event", "requestId"]);
    expect(parsed.event).toBe("interview_invitation_error");
    expect(parsed.error).toBe("db down");
    expect(raw).not.toContain("alice@example.com");
    expect(raw).not.toContain("Alice");
    spy.mockRestore();
  });
});

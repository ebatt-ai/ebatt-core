/**
 * EBATT-707 Sprint 3: DELETE /api/v1/admin/interviews/invitations/[id] with mocked auth, tenant and
 * revokeInvitation (SPEC §5 Sprint 3 case 5). Same scaffold as the send-route suite: the tenant mock
 * exports all three names because route-context.ts and the route read different ones (plan R2).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { InterviewInvitation } from "@/lib/interviews/types";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  revokeInvitation: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

vi.mock("@/lib/interviews/invitation-queries", () => ({
  revokeInvitation: hoisted.revokeInvitation,
}));

const CF_CTX = Symbol.for("__cloudflare-context__");
const INVITATION_ID = "iinv_fixture_1";
const URL_UNDER_TEST = `https://ebatt.ai/api/v1/admin/interviews/invitations/${INVITATION_ID}`;
const DB = { prepare: vi.fn() };
const PARAMS = { params: Promise.resolve({ id: INVITATION_ID }) };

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

const revokedFixture: InterviewInvitation = {
  id: INVITATION_ID,
  cohortId: "icoh_fixture_1",
  email: "alice@example.com",
  personName: null,
  organisationName: null,
  channelRole: "installer",
  status: "revoked",
  gateConfirmationId: null,
  sendAttempts: 0,
  claimedAt: null,
  sentAt: null,
  sentBy: null,
  firstOpenedAt: null,
  createdBy: "u-op-1",
  createdAt: "2026-11-14 09:00:00",
  updatedAt: "2026-11-14 10:00:00",
};

type Handler = (request: NextRequest, route: { params: Promise<{ id: string }> }) => Promise<Response>;
let remove: Handler;

const deleteRequest = (): NextRequest => new NextRequest(URL_UNDER_TEST, { method: "DELETE" });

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
  hoisted.revokeInvitation.mockReset();
  hoisted.resolveTenant.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai" });
  hoisted.resolveTenantById.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai", fromEmail: "x@ebatt.ai" });
  hoisted.revokeInvitation.mockResolvedValue({ kind: "revoked", invitation: revokedFixture });
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  const route = await import("@/app/api/v1/admin/interviews/invitations/[id]/route");
  remove = route.DELETE as Handler;
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("DELETE /api/v1/admin/interviews/invitations/[id] (EBATT-707)", () => {
  it("1: refuses off-site, anonymous, API-key and non-operator callers without revoking", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await remove(deleteRequest(), PARAMS);
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");

    authenticate({ ...operatorContext, authMethod: "api_key" });
    const apiKey = await remove(deleteRequest(), PARAMS);
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });

    authenticate(nonOperatorContext);
    const nonOperator = await remove(deleteRequest(), PARAMS);
    expect(nonOperator.status).toBe(403);
    expect((await errorBody(nonOperator)).error.message).toBe(OPERATOR_ONLY_ERROR);

    hoisted.authenticateRequest.mockClear();
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    expect((await remove(deleteRequest(), PARAMS)).status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
    expect(hoisted.revokeInvitation).not.toHaveBeenCalled();
  });

  it("2: a revoked outcome is 200 with the invitation passed through", async () => {
    authenticate();
    const response = await remove(deleteRequest(), PARAMS);
    expect(response.status).toBe(200);
    const body = (await response.json()) as SuccessBody;
    expect(body.result.invitation).toEqual(revokedFixture);
    expect(hoisted.revokeInvitation).toHaveBeenCalledWith(DB, INVITATION_ID);
  });

  it("3: not_found is 404 invitation_not_found", async () => {
    authenticate();
    hoisted.revokeInvitation.mockResolvedValue({ kind: "not_found" });
    const response = await remove(deleteRequest(), PARAMS);
    expect(response.status).toBe(404);
    expect((await errorBody(response)).error.details).toEqual({ code: "invitation_not_found" });
  });

  it("4: not_revocable is 409 with the row's status in details", async () => {
    authenticate();
    hoisted.revokeInvitation.mockResolvedValue({ kind: "not_revocable", status: "withdrawn" });
    const response = await remove(deleteRequest(), PARAMS);
    expect(response.status).toBe(409);
    expect((await errorBody(response)).error.details).toEqual({
      code: "invitation_not_revocable", status: "withdrawn",
    });
  });

  it("5: a thrown revoke returns 500 and logs only { event, requestId, error }", async () => {
    authenticate();
    hoisted.revokeInvitation.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await remove(deleteRequest(), PARAMS);

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(spy).toHaveBeenCalledTimes(1);
    const raw = spy.mock.calls[0][0] as string;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["error", "event", "requestId"]);
    expect(parsed.event).toBe("interview_invitation_error");
    expect(parsed.error).toBe("db down");
    spy.mockRestore();
  });
});

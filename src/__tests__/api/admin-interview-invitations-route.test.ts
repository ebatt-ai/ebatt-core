/**
 * EBATT-707 Sprint 1: POST and GET /api/v1/admin/interviews/cohorts/[id]/invitations with mocked
 * auth, tenant, cohort and invitation queries (SPEC §5 Sprint 1 cases 8-10, plus the 500 logging
 * case, and amendment A7's case 4 for GET). The modules are mocked so each step of the route's
 * chain (home site → env → session → operator admin → cohort 404) is asserted explicitly; the
 * invitation-queries mock must also export `INVITATION_BATCH_MAX` because the route imports it at
 * module scope (plan R3), and `listInvitations` for the GET handler.
 *
 * A7 moved the GET list handler and `listInvitations` here from Sprint 1 with the line cap, so case
 * 4 is no longer deferred.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { InterviewCohort, InterviewInvitation } from "@/lib/interviews/types";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  getCohort: vi.fn(),
  createInvitations: vi.fn(),
  listInvitations: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
}));

vi.mock("@/lib/interviews/cohort-queries", () => ({
  getCohort: hoisted.getCohort,
}));

vi.mock("@/lib/interviews/invitation-queries", () => ({
  INVITATION_BATCH_MAX: 50,
  createInvitations: hoisted.createInvitations,
  listInvitations: hoisted.listInvitations,
}));

const CF_CTX = Symbol.for("__cloudflare-context__");
const COHORT_ID = "icoh_fixture_1";
const URL_UNDER_TEST = `https://ebatt.ai/api/v1/admin/interviews/cohorts/${COHORT_ID}/invitations`;
const DB = { prepare: vi.fn() };
const PARAMS = { params: Promise.resolve({ id: COHORT_ID }) };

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

const cohortFixture: InterviewCohort = {
  id: COHORT_ID,
  kind: "invited",
  guideId: "A4",
  name: "Installers NZ",
  aiEnabled: false,
  status: "open",
  notes: null,
  createdBy: "u-op-1",
  createdAt: "2026-11-14 10:00:00",
  updatedAt: "2026-11-14 10:00:00",
  closedAt: null,
};

const invitationFixture: InterviewInvitation = {
  id: "iinv_fixture_1",
  cohortId: COHORT_ID,
  email: "alice@example.com",
  personName: null,
  organisationName: null,
  channelRole: "installer",
  status: "draft",
  gateConfirmationId: null,
  sendAttempts: 0,
  claimedAt: null,
  sentAt: null,
  sentBy: null,
  firstOpenedAt: null,
  createdBy: "u-op-1",
  createdAt: "2026-11-14 10:00:00",
  updatedAt: "2026-11-14 10:00:00",
};

type Handler = (request: NextRequest, route: { params: Promise<{ id: string }> }) => Promise<Response>;
let post: Handler;
let get: Handler;

const getRequest = (): NextRequest => new NextRequest(URL_UNDER_TEST, { method: "GET" });

const postRequest = (body: unknown): NextRequest =>
  new NextRequest(URL_UNDER_TEST, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const rawPostRequest = (body: string): NextRequest =>
  new NextRequest(URL_UNDER_TEST, {
    method: "POST",
    body,
    headers: { "content-type": "application/json" },
  });

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
}
interface SuccessBody {
  success: true;
  result: Record<string, unknown>;
}
const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;

/** Signs the caller in as operator staff unless the case says otherwise. */
const authenticate = (
  context: Omit<typeof operatorContext, "authMethod"> & { authMethod?: string } = operatorContext,
): void => {
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context, tenant: { id: "ebatt", domain: "ebatt.ai" },
  });
};

const validBody = { invitations: [{ email: "alice@example.com", channelRole: "installer" }] };

beforeEach(async () => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.getCohort.mockReset();
  hoisted.createInvitations.mockReset();
  hoisted.listInvitations.mockReset();
  hoisted.resolveTenant.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai" });
  hoisted.getCohort.mockResolvedValue(cohortFixture);
  hoisted.createInvitations.mockResolvedValue({ kind: "created", invitations: [invitationFixture] });
  hoisted.listInvitations.mockResolvedValue([invitationFixture]);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  const route = await import("@/app/api/v1/admin/interviews/cohorts/[id]/invitations/route");
  post = route.POST as Handler;
  get = route.GET as Handler;
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("POST /api/v1/admin/interviews/cohorts/[id]/invitations (EBATT-707)", () => {
  it("1: refuses off-site, anonymous, API-key and non-operator callers, and an unknown cohort", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    expect((await post(postRequest(validBody), PARAMS)).status).toBe(401);
    expect((await errorBody(await post(postRequest(validBody), PARAMS))).error.type).toBe("authentication_error");

    authenticate({ ...operatorContext, authMethod: "api_key" });
    const apiKey = await post(postRequest(validBody), PARAMS);
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });

    authenticate(nonOperatorContext);
    const nonOperator = await post(postRequest(validBody), PARAMS);
    expect(nonOperator.status).toBe(403);
    expect((await errorBody(nonOperator)).error.message).toBe(OPERATOR_ONLY_ERROR);

    hoisted.authenticateRequest.mockClear();
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    expect((await post(postRequest(validBody), PARAMS)).status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();

    hoisted.resolveTenant.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai" });
    authenticate();
    hoisted.getCohort.mockResolvedValue(null);
    const missing = await post(postRequest(validBody), PARAMS);
    expect(missing.status).toBe(404);
    expect((await errorBody(missing)).error.details).toEqual({ code: "cohort_not_found" });

    expect(hoisted.createInvitations).not.toHaveBeenCalled();
  });

  it("2: normalises the email and refuses every invalid body before writing", async () => {
    authenticate();
    const accepted = await post(postRequest({
      invitations: [{ email: "  Alice@Example.COM ", channelRole: "installer" }],
    }), PARAMS);
    expect(accepted.status).toBe(201);
    expect(hoisted.createInvitations).toHaveBeenCalledWith(DB, COHORT_ID, [{
      email: "alice@example.com", channelRole: "installer", personName: null, organisationName: null,
    }], "u-op-1");
    hoisted.createInvitations.mockClear();

    const invalid: unknown[] = [
      { invitations: [
        { email: "dup@example.com", channelRole: "installer" },
        { email: "DUP@example.com", channelRole: "buyer" },
      ] },
      { invitations: Array.from({ length: 51 }, (_, index) => ({
        email: `row-${index}@example.com`, channelRole: "installer",
      })) },
      { invitations: [{ email: "x@example.com", channelRole: "installer", extra: true }] },
      { invitations: [{ email: "x@example.com", channelRole: "installer" }], extra: true },
      { invitations: [{ email: "x@example.com", channelRole: "wizard" }] },
      { invitations: [] },
      { invitations: [{ email: "not-an-address", channelRole: "installer" }] },
    ];
    for (const body of invalid) {
      const response = await post(postRequest(body), PARAMS);
      expect(response.status).toBe(400);
      expect((await errorBody(response)).error.type).toBe("validation_error");
    }

    const raw = await post(rawPostRequest("not json"), PARAMS);
    expect(raw.status).toBe(400);
    expect((await errorBody(raw)).error.message.startsWith("Body must be JSON")).toBe(true);
    expect(hoisted.createInvitations).not.toHaveBeenCalled();
  });

  it("3: refuses a registration cohort, a closed cohort and a live address, else 201", async () => {
    authenticate();
    const registration = { ...cohortFixture, kind: "registration_users" as const, guideId: "NS" as const };
    hoisted.getCohort.mockResolvedValue(registration);
    const refusedRegistration = await post(postRequest(validBody), PARAMS);
    expect(refusedRegistration.status).toBe(409);
    expect((await errorBody(refusedRegistration)).error.details).toEqual({
      code: "registration_cohort_no_invitations",
    });

    hoisted.getCohort.mockResolvedValue({ ...cohortFixture, status: "closed" });
    const closed = await post(postRequest(validBody), PARAMS);
    expect(closed.status).toBe(409);
    expect((await errorBody(closed)).error.details).toEqual({ code: "cohort_closed" });

    hoisted.getCohort.mockResolvedValue(cohortFixture);
    hoisted.createInvitations.mockResolvedValue({
      kind: "live_invitation_exists", emails: ["alice@example.com"],
    });
    const live = await post(postRequest(validBody), PARAMS);
    expect(live.status).toBe(409);
    expect((await errorBody(live)).error.details).toEqual({
      code: "invitation_exists", emails: ["alice@example.com"],
    });

    hoisted.createInvitations.mockResolvedValue({ kind: "created", invitations: [invitationFixture] });
    const created = await post(postRequest(validBody), PARAMS);
    expect(created.status).toBe(201);
    const body = (await created.json()) as SuccessBody;
    expect(body.result.invitations).toEqual([invitationFixture]);
  });

  it("5: a thrown create returns 500 and logs only { event, requestId, error }", async () => {
    authenticate();
    hoisted.createInvitations.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await post(postRequest({
      invitations: [{ email: "sentinel@example.invalid", personName: "Secret Person", channelRole: "installer" }],
    }), PARAMS);

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(spy).toHaveBeenCalledTimes(1);
    const raw = spy.mock.calls[0][0] as string;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["error", "event", "requestId"]);
    expect(parsed.event).toBe("interview_invitation_error");
    expect(parsed.error).toBe("db down");
    expect(raw).not.toContain("sentinel@example.invalid");
    expect(raw).not.toContain("Secret Person");
    spy.mockRestore();
  });

  it("4: GET lists the cohort summary and its invitations (A7)", async () => {
    authenticate();
    const response = await get(getRequest(), PARAMS);
    expect(response.status).toBe(200);
    const body = (await response.json()) as SuccessBody;
    expect(body.result.cohort).toEqual({
      id: COHORT_ID, kind: "invited", guideId: "A4", name: "Installers NZ", status: "open",
    });
    expect(body.result.invitations).toEqual([invitationFixture]);
    expect(hoisted.listInvitations).toHaveBeenCalledWith(DB, COHORT_ID);
    expect(body.result.cohort).not.toHaveProperty("notes");
    expect(body.result.cohort).not.toHaveProperty("createdBy");
  });
});

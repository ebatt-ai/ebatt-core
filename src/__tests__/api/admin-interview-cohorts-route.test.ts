/**
 * EBATT-701 Sprint 5: GET|POST /api/v1/admin/interviews/cohorts with mocked auth, tenant and
 * cohort queries (SPEC §5 Sprint 5 cases 5–10). The auth-middleware, tenant and cohort-queries
 * modules are mocked so each step of the route's chain (home site → env → session → operator
 * admin) is asserted explicitly; the tenant mock must also export DEFAULT_TENANT_ID because
 * route-context.ts imports it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { InterviewCohort } from "@/lib/interviews/types";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  listCohorts: vi.fn(),
  createCohort: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
}));

vi.mock("@/lib/interviews/cohort-queries", () => ({
  listCohorts: hoisted.listCohorts,
  createCohort: hoisted.createCohort,
}));

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/admin/interviews/cohorts";
const DB = { prepare: vi.fn() };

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
  id: "icoh_fixture_1",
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

const secondCohort: InterviewCohort = {
  ...cohortFixture,
  id: "icoh_fixture_2",
  guideId: "A2",
  name: "OEM publishers",
};

let GET: (request: NextRequest) => Promise<Response>;
let POST: (request: NextRequest) => Promise<Response>;

const getRequest = (): NextRequest => new NextRequest(URL_UNDER_TEST);
const postRequest = (body: unknown): NextRequest =>
  new NextRequest(URL_UNDER_TEST, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const rawPostRequest = (): NextRequest =>
  new NextRequest(URL_UNDER_TEST, {
    method: "POST",
    body: "not json",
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

beforeEach(async () => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.listCohorts.mockReset();
  hoisted.createCohort.mockReset();
  hoisted.resolveTenant.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai" });
  hoisted.listCohorts.mockResolvedValue([]);
  hoisted.createCohort.mockResolvedValue({ kind: "created", cohort: cohortFixture });
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  const route = await import("@/app/api/v1/admin/interviews/cohorts/route");
  GET = route.GET;
  POST = route.POST;
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("GET|POST /api/v1/admin/interviews/cohorts (EBATT-701)", () => {
  it("5: returns 404 off the home site before authenticateRequest", async () => {
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    const get = await GET(getRequest());
    const post = await POST(postRequest({ kind: "invited", guideId: "A4", name: "x" }));
    expect(get.status).toBe(404);
    expect(post.status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
    expect(hoisted.listCohorts).not.toHaveBeenCalled();
    expect(hoisted.createCohort).not.toHaveBeenCalled();
  });

  it("6a: returns 401 when authenticateRequest fails", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const response = await GET(getRequest());
    expect(response.status).toBe(401);
    const body = await errorBody(response);
    expect(body.error.type).toBe("authentication_error");
    expect(hoisted.listCohorts).not.toHaveBeenCalled();
  });

  it("6b: refuses an API key with 403 session_required", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: { ...operatorContext, authMethod: "api_key" },
      tenant: { id: "ebatt", domain: "ebatt.ai" },
    });
    const response = await GET(getRequest());
    expect(response.status).toBe(403);
    const body = await errorBody(response);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.details).toEqual({ code: "session_required" });
    expect(hoisted.listCohorts).not.toHaveBeenCalled();
  });

  it("6c: refuses an admin outside the operator organisation", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: nonOperatorContext,
      tenant: { id: "ebatt", domain: "ebatt.ai" },
    });
    const response = await GET(getRequest());
    expect(response.status).toBe(403);
    const body = await errorBody(response);
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(hoisted.listCohorts).not.toHaveBeenCalled();
  });

  it("7a: POST returns 201 for operator staff and passes context.userId as createdBy", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: operatorContext,
      tenant: { id: "ebatt", domain: "ebatt.ai" },
    });
    const response = await POST(postRequest({
      kind: "invited", guideId: "A4", name: "  Installers NZ  ",
    }));
    expect(response.status).toBe(201);
    const body = (await response.json()) as SuccessBody;
    const cohort = body.result.cohort as InterviewCohort;
    expect(cohort.id).toBe(cohortFixture.id);
    expect(hoisted.createCohort).toHaveBeenCalledWith(
      DB,
      { kind: "invited", guideId: "A4", name: "Installers NZ", aiEnabled: false },
      "u-op-1",
    );
  });

  it("7b: GET returns 200 with every cohort", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: operatorContext,
      tenant: { id: "ebatt", domain: "ebatt.ai" },
    });
    hoisted.listCohorts.mockResolvedValue([cohortFixture, secondCohort]);
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = (await response.json()) as SuccessBody;
    expect(body.result.cohorts).toHaveLength(2);
    expect(hoisted.listCohorts).toHaveBeenCalledWith(DB);
  });

  it("8: POST returns 400 for every invalid body and never writes", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: operatorContext,
      tenant: { id: "ebatt", domain: "ebatt.ai" },
    });
    const bodies: unknown[] = [
      { kind: "invited", guideId: "A9", name: "x" },
      { kind: "invited", guideId: "A4", name: "x", madeUp: true },
      { kind: "registration_users", guideId: "A4", name: "x" },
      { kind: "registration_users", guideId: "NS", name: "x", aiEnabled: true },
      { kind: "invited", guideId: "NS", name: "x" },
    ];
    for (const candidate of bodies) {
      const response = await POST(postRequest(candidate));
      expect(response.status).toBe(400);
      expect((await errorBody(response)).error.type).toBe("validation_error");
    }
    const raw = await POST(rawPostRequest());
    expect(raw.status).toBe(400);
    expect((await errorBody(raw)).error.message).toBe(
      "Body must be JSON { kind, guideId, name, aiEnabled? }",
    );
    expect(hoisted.createCohort).not.toHaveBeenCalled();
  });

  it("9: POST returns 409 registration_cohort_open when the query reports it", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: operatorContext,
      tenant: { id: "ebatt", domain: "ebatt.ai" },
    });
    hoisted.createCohort.mockResolvedValue({ kind: "registration_open" });
    const response = await POST(postRequest({
      kind: "registration_users", guideId: "NS", name: "Registration",
    }));
    expect(response.status).toBe(409);
    const body = await errorBody(response);
    expect(body.error.details).toEqual({ code: "registration_cohort_open" });
    expect(body.error.message).toBe(
      "An open cohort of this registration kind already exists; close it first",
    );
  });

  it("10: returns 500 internal_error and logs only { event, requestId, error }", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: operatorContext,
      tenant: { id: "ebatt", domain: "ebatt.ai" },
    });
    hoisted.listCohorts.mockRejectedValue(new Error("db down"));
    hoisted.createCohort.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const get = await GET(getRequest());
    const post = await POST(postRequest({ kind: "invited", guideId: "A4", name: "Secret Cohort" }));
    expect(get.status).toBe(500);
    expect(post.status).toBe(500);
    expect((await errorBody(get)).error.type).toBe("internal_error");
    expect((await errorBody(post)).error.type).toBe("internal_error");

    expect(spy).toHaveBeenCalledTimes(2);
    for (const call of spy.mock.calls) {
      const raw = call[0] as string;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      expect(Object.keys(parsed).sort()).toEqual(["error", "event", "requestId"]);
      expect(parsed.event).toBe("interview_cohorts_error");
      expect(parsed.error).toBe("db down");
      expect(raw).not.toContain("Secret Cohort");
    }
    spy.mockRestore();
  });
});

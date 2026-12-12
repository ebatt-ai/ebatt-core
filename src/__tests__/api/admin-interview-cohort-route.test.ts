/**
 * EBATT-705 Sprint 4: GET|PATCH /api/v1/admin/interviews/cohorts/[id] with mocked auth, tenant and
 * query modules (SPEC §4.7, plan Sprint 4 Phase 4.4 cases 1–9). The auth-middleware, tenant,
 * cohort-queries and gate-queries modules are mocked so every step of the route's chain (home site →
 * session → literal platform role → body → cohort → registration-AI refusal → guarded update) is
 * asserted; gate-rules and the content modules stay real, so the derived gate is the shipped one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import type { InterviewCohort, InterviewGateConfirmation } from "@/lib/interviews/types";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  getCohort: vi.fn(),
  updateCohort: vi.fn(),
  listGateConfirmations: vi.fn(),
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
  updateCohort: hoisted.updateCohort,
}));

vi.mock("@/lib/interviews/gate-queries", () => ({
  listGateConfirmations: hoisted.listGateConfirmations,
}));

const CF_CTX = Symbol.for("__cloudflare-context__");
const COHORT_ID = "icoh_fixture_1";
const URL_UNDER_TEST = `https://ebatt.ai/api/v1/admin/interviews/cohorts/${COHORT_ID}`;
const DB = { prepare: vi.fn() };
const ROUTE = { params: Promise.resolve({ id: COHORT_ID }) };
const HOME_TENANT = { id: "ebatt", domain: "ebatt.ai" };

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
  name: "RA-705 A4",
  aiEnabled: false,
  status: "open",
  notes: null,
  createdBy: "u-op-1",
  createdAt: "2026-11-14 10:00:00",
  updatedAt: "2026-11-14 10:00:00",
  closedAt: null,
};

const confirmedRow: InterviewGateConfirmation = {
  id: "igc_fixture_1",
  cohortId: COHORT_ID,
  checklistVersion: "A4-gate@1",
  consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  itemIds: ["G-1", "G-2", "G-3", "G-4"],
  confirmedBy: "u-op-1",
  confirmedAt: "2026-11-14 10:05:00",
  revokedAt: null,
  revokedBy: null,
  revokeReason: null,
};

type RouteHandler = (request: NextRequest, route: { params: Promise<{ id: string }> }) => Promise<Response>;
let GET: RouteHandler;
let PATCH: RouteHandler;

const getRequest = (): NextRequest => new NextRequest(URL_UNDER_TEST);
const jsonRequest = (body: unknown): NextRequest =>
  new NextRequest(URL_UNDER_TEST, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const rawRequest = (): NextRequest =>
  new NextRequest(URL_UNDER_TEST, {
    method: "PATCH",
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
const asError = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const asSuccess = async (response: Response): Promise<SuccessBody> =>
  (await response.json()) as SuccessBody;

const authenticateAs = (context: typeof operatorContext | typeof nonOperatorContext): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context, tenant: HOME_TENANT });
};

beforeEach(async () => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.getCohort.mockReset();
  hoisted.updateCohort.mockReset();
  hoisted.listGateConfirmations.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_TENANT);
  authenticateAs(operatorContext);
  hoisted.getCohort.mockResolvedValue(cohortFixture);
  hoisted.listGateConfirmations.mockResolvedValue([]);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  const route = await import("@/app/api/v1/admin/interviews/cohorts/[id]/route");
  GET = route.GET;
  PATCH = route.PATCH;
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("GET|PATCH /api/v1/admin/interviews/cohorts/[id] (EBATT-705)", () => {
  it("1: GET returns the full cohort record with its derived gate", async () => {
    hoisted.listGateConfirmations.mockResolvedValue([confirmedRow]);
    const response = await GET(getRequest(), ROUTE);
    expect(response.status).toBe(200);
    const { result } = await asSuccess(response);
    expect(result.cohort).toEqual(cohortFixture);
    const gate = result.gate as { confirmed: boolean; reason: string | null; confirmation: InterviewGateConfirmation };
    expect(gate.confirmed).toBe(true);
    expect(gate.reason).toBeNull();
    expect(gate.confirmation.id).toBe(confirmedRow.id);
    expect(hoisted.listGateConfirmations).toHaveBeenCalledWith(DB, COHORT_ID);
  });

  it("2: GET an unknown cohort returns 404 cohort_not_found and reads no rows", async () => {
    hoisted.getCohort.mockResolvedValue(null);
    const response = await GET(getRequest(), ROUTE);
    expect(response.status).toBe(404);
    expect((await asError(response)).error.details).toEqual({ code: "cohort_not_found" });
    expect(hoisted.listGateConfirmations).not.toHaveBeenCalled();
  });

  it("3: non-operator, signed-out, foreign-host and API-key callers are refused before any read", async () => {
    authenticateAs(nonOperatorContext);
    const getRefused = await GET(getRequest(), ROUTE);
    expect(getRefused.status).toBe(403);
    expect((await asError(getRefused)).error.message).toBe(OPERATOR_ONLY_ERROR);
    const patchRefused = await PATCH(jsonRequest({ name: "x" }), ROUTE);
    expect(patchRefused.status).toBe(403);
    expect((await asError(patchRefused)).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(hoisted.getCohort).not.toHaveBeenCalled();

    authenticateAs(operatorContext);
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await GET(getRequest(), ROUTE);
    expect(anonymous.status).toBe(401);
    expect((await asError(anonymous)).error.type).toBe("authentication_error");

    hoisted.authenticateRequest.mockClear();
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    const offSite = await GET(getRequest(), ROUTE);
    expect(offSite.status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
    expect(hoisted.getCohort).not.toHaveBeenCalled();

    hoisted.resolveTenant.mockResolvedValue(HOME_TENANT);
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: { ...operatorContext, authMethod: "api_key" },
      tenant: HOME_TENANT,
    });
    const apiKey = await GET(getRequest(), ROUTE);
    expect(apiKey.status).toBe(403);
    expect((await asError(apiKey)).error.details).toEqual({ code: "session_required" });
    expect(hoisted.getCohort).not.toHaveBeenCalled();
  });

  it("4: PATCH aiEnabled updates the cohort and returns it with the derived gate", async () => {
    const updated = { ...cohortFixture, aiEnabled: true };
    hoisted.updateCohort.mockResolvedValue({ kind: "updated", cohort: updated });
    const response = await PATCH(jsonRequest({ aiEnabled: true }), ROUTE);
    expect(response.status).toBe(200);
    const { result } = await asSuccess(response);
    expect((result.cohort as InterviewCohort).aiEnabled).toBe(true);
    expect(hoisted.updateCohort).toHaveBeenCalledWith(DB, COHORT_ID, { aiEnabled: true });
  });

  it("5: PATCH rejects an empty body, an immutable guideId and an unknown status", async () => {
    const empty = await PATCH(jsonRequest({}), ROUTE);
    expect(empty.status).toBe(400);
    expect((await asError(empty)).error.type).toBe("validation_error");
    const guide = await PATCH(jsonRequest({ guideId: "A3" }), ROUTE);
    expect(guide.status).toBe(400);
    const status = await PATCH(jsonRequest({ status: "archived" }), ROUTE);
    expect(status.status).toBe(400);
    const raw = await PATCH(rawRequest(), ROUTE);
    expect(raw.status).toBe(400);
    expect((await asError(raw)).error.message.startsWith("Body must be JSON")).toBe(true);
    expect(hoisted.updateCohort).not.toHaveBeenCalled();
  });

  it("6: PATCH aiEnabled on a registration cohort is a 400 before the update", async () => {
    hoisted.getCohort.mockResolvedValue({ ...cohortFixture, kind: "registration_users", guideId: "NS" });
    const response = await PATCH(jsonRequest({ aiEnabled: true }), ROUTE);
    expect(response.status).toBe(400);
    expect((await asError(response)).error.details).toEqual({ code: "registration_cohort_ai" });
    expect(hoisted.updateCohort).not.toHaveBeenCalled();
  });

  it("7: a re-open refusal from updateCohort is a 409 registration_cohort_open", async () => {
    hoisted.updateCohort.mockResolvedValue({ kind: "registration_open" });
    const response = await PATCH(jsonRequest({ status: "open" }), ROUTE);
    expect(response.status).toBe(409);
    expect((await asError(response)).error.details).toEqual({ code: "registration_cohort_open" });
  });

  it("8: a not_found update outcome is a 404 cohort_not_found", async () => {
    hoisted.updateCohort.mockResolvedValue({ kind: "not_found" });
    const response = await PATCH(jsonRequest({ name: "renamed" }), ROUTE);
    expect(response.status).toBe(404);
    expect((await asError(response)).error.details).toEqual({ code: "cohort_not_found" });
  });

  it("9: a thrown query is a 500 that logs no body content", async () => {
    hoisted.getCohort.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await PATCH(jsonRequest({ name: "SENTINEL-BODY-VALUE" }), ROUTE);
    expect(response.status).toBe(500);
    expect((await asError(response)).error.type).toBe("internal_error");
    expect(spy).toHaveBeenCalledTimes(1);
    const raw = spy.mock.calls[0]?.[0] as string;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["error", "event", "requestId"]);
    expect(parsed.event).toBe("interview_cohort_error");
    expect(raw).not.toContain("SENTINEL-BODY-VALUE");
    spy.mockRestore();
  });
});

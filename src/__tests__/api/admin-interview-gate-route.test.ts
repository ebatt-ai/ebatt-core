/**
 * EBATT-705 Sprint 3: GET|POST|DELETE /api/v1/admin/interviews/cohorts/[id]/gate with mocked auth,
 * tenant and query modules (SPEC §4.6, plan Sprint 3 Phase 3.4 cases 1–14). The auth-middleware,
 * tenant, cohort-queries and gate-queries modules are mocked so every step of the route's chain
 * (home site → session → literal platform role → cohort → body → versions → ticks → insert) is
 * asserted; the content modules and gate-rules stay real, so the checklist and derived gate are
 * the shipped ones.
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
  listGateConfirmations: vi.fn(),
  confirmGate: vi.fn(),
  revokeGate: vi.fn(),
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

vi.mock("@/lib/interviews/gate-queries", () => ({
  listGateConfirmations: hoisted.listGateConfirmations,
  confirmGate: hoisted.confirmGate,
  revokeGate: hoisted.revokeGate,
}));

const CF_CTX = Symbol.for("__cloudflare-context__");
const COHORT_ID = "icoh_fixture_1";
const URL_UNDER_TEST = `https://ebatt.ai/api/v1/admin/interviews/cohorts/${COHORT_ID}/gate`;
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

const superContext = { ...operatorContext, role: "super_admin" as const };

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

const revokedRow: InterviewGateConfirmation = {
  ...confirmedRow,
  revokedAt: "2026-11-14 10:10:00",
  revokedBy: "u-op-1",
  revokeReason: "RA-705 revoke",
};

type RouteHandler = (request: NextRequest, route: { params: Promise<{ id: string }> }) => Promise<Response>;
let GET: RouteHandler;
let POST: RouteHandler;
let DELETE: RouteHandler;

const allTicked = ["G-1", "G-2", "G-3", "G-4"];
const confirmBody = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  tickedItemIds: allTicked,
  checklistVersion: "A4-gate@1",
  consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  ...overrides,
});

const getRequest = (): NextRequest => new NextRequest(URL_UNDER_TEST);
const jsonRequest = (method: string, body: unknown): NextRequest =>
  new NextRequest(URL_UNDER_TEST, {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const rawRequest = (method: string): NextRequest =>
  new NextRequest(URL_UNDER_TEST, {
    method,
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

const authenticateAs = (context: typeof operatorContext | typeof superContext | typeof nonOperatorContext): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context, tenant: HOME_TENANT });
};

beforeEach(async () => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.getCohort.mockReset();
  hoisted.listGateConfirmations.mockReset();
  hoisted.confirmGate.mockReset();
  hoisted.revokeGate.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_TENANT);
  authenticateAs(operatorContext);
  hoisted.getCohort.mockResolvedValue(cohortFixture);
  hoisted.listGateConfirmations.mockResolvedValue([]);
  hoisted.confirmGate.mockResolvedValue({ kind: "confirmed", confirmation: confirmedRow });
  hoisted.revokeGate.mockResolvedValue(1);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  const route = await import("@/app/api/v1/admin/interviews/cohorts/[id]/gate/route");
  GET = route.GET;
  POST = route.POST;
  DELETE = route.DELETE;
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("GET|POST|DELETE /api/v1/admin/interviews/cohorts/[id]/gate (EBATT-705)", () => {
  it("1: GET as operator staff returns the A4 checklist, the approved consent and derived gate", async () => {
    const response = await GET(getRequest(), ROUTE);
    expect(response.status).toBe(200);
    const { result } = await asSuccess(response);
    const checklist = result.checklist as {
      guideId: string; version: string; contentStatus: string;
      items: { id: string; precondition: string; reason: string }[];
    };
    expect(checklist.guideId).toBe("A4");
    expect(checklist.version).toBe("A4-gate@1");
    expect(checklist.contentStatus).toBe("draft");
    expect(checklist.items.map((item) => item.id)).toEqual(allTicked);
    for (const item of checklist.items) expect(item.reason.length).toBeGreaterThan(0);
    expect(result.consentText).toEqual({
      version: INTERVIEW_ACTIVE_CONSENT_VERSION, legalStatus: "approved",
    });
    const gate = result.gate as { confirmed: boolean; reason: string | null };
    expect(gate.confirmed).toBe(false);
    expect(gate.reason).toBe("never_confirmed");
    expect(result.confirmations).toEqual([]);
    expect(hoisted.listGateConfirmations).toHaveBeenCalledWith(DB, COHORT_ID);
  });

  it("2: GET an unknown cohort returns 404 cohort_not_found", async () => {
    hoisted.getCohort.mockResolvedValue(null);
    const response = await GET(getRequest(), ROUTE);
    expect(response.status).toBe(404);
    const body = await asError(response);
    expect(body.error.details).toEqual({ code: "cohort_not_found" });
    expect(hoisted.listGateConfirmations).not.toHaveBeenCalled();
  });

  it("3: a GET by an admin outside the operator organisation is refused", async () => {
    authenticateAs(nonOperatorContext);
    const response = await GET(getRequest(), ROUTE);
    expect(response.status).toBe(403);
    const body = await asError(response);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(hoisted.getCohort).not.toHaveBeenCalled();
  });

  it("4: API key, failed authentication and a foreign host are each refused before any read", async () => {
    authenticateAs(operatorContext);
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: { ...operatorContext, authMethod: "api_key" },
      tenant: HOME_TENANT,
    });
    const apiKey = await GET(getRequest(), ROUTE);
    expect(apiKey.status).toBe(403);
    expect((await asError(apiKey)).error.details).toEqual({ code: "session_required" });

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
  });

  it("5: POST as an operator admin is refused with the requireRole message", async () => {
    authenticateAs(operatorContext);
    const response = await POST(jsonRequest("POST", confirmBody()), ROUTE);
    expect(response.status).toBe(403);
    const body = await asError(response);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(
      "This action requires super_admin role. Your current role is admin.",
    );
    expect(hoisted.confirmGate).not.toHaveBeenCalled();
  });

  it("6: POST missing G-4 names the unticked item and writes nothing", async () => {
    authenticateAs(superContext);
    const response = await POST(
      jsonRequest("POST", confirmBody({ tickedItemIds: ["G-1", "G-2", "G-3"] })),
      ROUTE,
    );
    expect(response.status).toBe(400);
    const body = await asError(response);
    expect(body.error.message).toBe("Unticked checklist item(s): G-4");
    expect(body.error.details).toEqual({ code: "gate_items_missing", missingItemIds: ["G-4"] });
    expect(hoisted.confirmGate).not.toHaveBeenCalled();
  });

  it("7: POST with G-5 on an A4 cohort is refused as unexpected", async () => {
    authenticateAs(superContext);
    const response = await POST(
      jsonRequest("POST", confirmBody({ tickedItemIds: [...allTicked, "G-5"] })),
      ROUTE,
    );
    expect(response.status).toBe(400);
    const body = await asError(response);
    expect(body.error.details).toEqual({
      code: "gate_items_unexpected", unexpectedItemIds: ["G-5"],
    });
    expect(hoisted.confirmGate).not.toHaveBeenCalled();
  });

  it("8: POST on a stale checklist version returns 409 with the current versions", async () => {
    authenticateAs(superContext);
    const response = await POST(
      jsonRequest("POST", confirmBody({ checklistVersion: "A4-gate@0" })),
      ROUTE,
    );
    expect(response.status).toBe(409);
    const body = await asError(response);
    expect(body.error.message).toBe("The checklist or consent text changed since it was shown; reload");
    expect(body.error.details).toEqual({
      code: "gate_version_changed", checklistVersion: "A4-gate@1",
      consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    });
    expect(hoisted.confirmGate).not.toHaveBeenCalled();
  });

  it("9: POST rejects an unknown key and a non-JSON body without writing", async () => {
    authenticateAs(superContext);
    const extraKey = await POST(
      jsonRequest("POST", confirmBody({ cohortId: "x" })),
      ROUTE,
    );
    expect(extraKey.status).toBe(400);
    expect((await asError(extraKey)).error.type).toBe("validation_error");

    const raw = await POST(rawRequest("POST"), ROUTE);
    expect(raw.status).toBe(400);
    expect((await asError(raw)).error.message.startsWith("Body must be JSON")).toBe(true);
    expect(hoisted.confirmGate).not.toHaveBeenCalled();
  });

  it("10: POST all four items as super_admin confirms and returns the derived gate", async () => {
    authenticateAs(superContext);
    hoisted.listGateConfirmations.mockResolvedValue([confirmedRow]);
    const response = await POST(jsonRequest("POST", confirmBody()), ROUTE);
    expect(response.status).toBe(200);
    const { result } = await asSuccess(response);
    const gate = result.gate as { confirmed: boolean; confirmation: InterviewGateConfirmation };
    expect(gate.confirmed).toBe(true);
    expect(gate.confirmation.id).toBe(confirmedRow.id);
    expect(hoisted.confirmGate).toHaveBeenCalledTimes(1);
    expect(hoisted.confirmGate).toHaveBeenCalledWith(DB, {
      cohortId: COHORT_ID,
      checklistVersion: "A4-gate@1",
      consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
      itemIds: allTicked,
      confirmedBy: "u-op-1",
    });
  });

  it("11: a second confirmation while one is current returns 409 gate_already_confirmed", async () => {
    authenticateAs(superContext);
    hoisted.confirmGate.mockResolvedValue({ kind: "already_confirmed" });
    const response = await POST(jsonRequest("POST", confirmBody()), ROUTE);
    expect(response.status).toBe(409);
    const body = await asError(response);
    expect(body.error.details).toEqual({ code: "gate_already_confirmed" });
  });

  it("12: DELETE without a reason is a 400 and never revokes", async () => {
    authenticateAs(superContext);
    const empty = await DELETE(jsonRequest("DELETE", {}), ROUTE);
    expect(empty.status).toBe(400);
    expect((await asError(empty)).error.type).toBe("validation_error");
    const blank = await DELETE(jsonRequest("DELETE", { reason: "   " }), ROUTE);
    expect(blank.status).toBe(400);
    expect(hoisted.revokeGate).not.toHaveBeenCalled();
  });

  it("13: DELETE refuses when nothing is confirmed and revokes with a reason otherwise", async () => {
    authenticateAs(superContext);
    hoisted.revokeGate.mockResolvedValue(0);
    const none = await DELETE(jsonRequest("DELETE", { reason: "RA-705 revoke" }), ROUTE);
    expect(none.status).toBe(409);
    expect((await asError(none)).error.details).toEqual({ code: "gate_not_confirmed" });

    hoisted.revokeGate.mockResolvedValue(1);
    hoisted.listGateConfirmations.mockResolvedValue([revokedRow]);
    const response = await DELETE(jsonRequest("DELETE", { reason: "RA-705 revoke" }), ROUTE);
    expect(response.status).toBe(200);
    const { result } = await asSuccess(response);
    expect(result.revokedCount).toBe(1);
    const gate = result.gate as { confirmed: boolean; reason: string | null };
    expect(gate.confirmed).toBe(false);
    expect(gate.reason).toBe("revoked");
    expect(hoisted.revokeGate).toHaveBeenCalledWith(DB, {
      cohortId: COHORT_ID, revokedBy: "u-op-1", reason: "RA-705 revoke",
    });
  });

  it("14: a thrown query is a 500 that logs no body content", async () => {
    authenticateAs(superContext);
    hoisted.getCohort.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await POST(
      jsonRequest("POST", confirmBody({ ticklistSentinel: "SENTINEL-BODY-VALUE" })),
      ROUTE,
    );
    expect(response.status).toBe(500);
    expect((await asError(response)).error.type).toBe("internal_error");
    expect(spy).toHaveBeenCalledTimes(1);
    const raw = spy.mock.calls[0]?.[0] as string;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["error", "event", "requestId"]);
    expect(parsed.event).toBe("interview_gate_error");
    expect(raw).not.toContain("SENTINEL-BODY-VALUE");
    spy.mockRestore();
  });
});

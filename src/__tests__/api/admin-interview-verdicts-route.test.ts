/**
 * EBATT-721 Sprint 4 cases 10-17, 16b and A8 (SPEC §4.9, §5 S4; plan §S4-6):
 * PUT /api/v1/admin/interviews/responses/[id]/verdicts. `route-context.ts`, `review-route.ts` and
 * `@/lib/api/response` are NOT mocked, so the real env → home site → cookie session chain, the real
 * envelope, the real `Cache-Control` header and the shipped `verdictBodySchema` are under test; the
 * guard's inputs, the tenant resolver and the write are. The library mock is an async factory with
 * `vi.importActual` so `verdictBodySchema` is the shipped one (defaults and the one-link refine)
 * while `recordVerdict` is a hoisted spy.
 *
 * A8: `Cache-Control: no-store` is asserted on the 200, the 404 **and** the 409; no refusal logs a
 * success line; the success line carries the six id/vocabulary keys only and never `evidenceText`;
 * the catch line is `{ event, requestId, errorName }` only — the throwing fixture's message holds an
 * address and answer text that must not reach it. Fixtures are synthetic (`ra721-*`, A1).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { InterviewVerdict } from "@/lib/interviews/response-types";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  recordVerdict: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

vi.mock("server-only", () => ({}));   // verdict-queries → response-detail → content/question-tags.ts

vi.mock("@/lib/interviews/verdict-queries", async () => {
  const actual = await vi.importActual<typeof import("@/lib/interviews/verdict-queries")>(
    "@/lib/interviews/verdict-queries",
  );
  return { verdictBodySchema: actual.verdictBodySchema, recordVerdict: hoisted.recordVerdict };
});

import * as route from "@/app/api/v1/admin/interviews/responses/[id]/verdicts/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const RESPONSE_ID = "iex-ra721-4";
const VERDICTS_URL = `https://ebatt.ai/api/v1/admin/interviews/responses/${RESPONSE_ID}/verdicts`;
const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };
const PARAMS = { params: Promise.resolve({ id: RESPONSE_ID }) };

const operatorActor = {
  org: null, membershipRole: null, projectAccess: null,
  canSeeCost: false, capabilities: [], isOperatorStaff: true,
};

const superAdminOperator = {
  authMethod: "session" as const,
  userId: "u-ra721-super",
  email: "ra721-operator@ebatt.ai",
  tenantId: "ebatt",
  role: "super_admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: operatorActor,
};

const adminOperator = { ...superAdminOperator, role: "admin" as const };
const plainAdmin = { ...superAdminOperator, actor: { ...operatorActor, isOperatorStaff: false } };
const plainUser = {
  ...adminOperator,
  role: "user" as const,
  actor: { ...operatorActor, isOperatorStaff: false },
};

/** A verdict with every field non-null, so the pass-through assertion is not over nulls. */
const FIXTURE_VERDICT: InterviewVerdict = {
  id: "iver-ra721-1",
  responseId: RESPONSE_ID,
  hypothesisId: "H5",
  verdict: "supports",
  evidenceText: "RA synthetic evidence text",
  evidenceAnswerId: "ians-ra721-1",
  evidenceArtefactId: null,
  recordedBy: "u-ra721-super",
  recordedAt: "2026-11-16 10:00:00",
};

const VALID_BODY = {
  hypothesisId: "H5",
  verdict: "supports",
  evidenceText: "RA synthetic evidence text",
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: { verdict: InterviewVerdict };
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;

/** A PUT with a JSON content type; a string body is sent verbatim (the non-JSON case). */
const put = (body: unknown): NextRequest => new NextRequest(VERDICTS_URL, {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

let consoleError: MockInstance;
let consoleLog: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenantById.mockReset();
  hoisted.recordVerdict.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.resolveTenantById.mockResolvedValue(HOME_SITE);
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: superAdminOperator, tenant: HOME_SITE,
  });
  hoisted.recordVerdict.mockResolvedValue({ kind: "recorded", verdict: FIXTURE_VERDICT });
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
  consoleLog.mockRestore();
});

describe("PUT /api/v1/admin/interviews/responses/[id]/verdicts (EBATT-721 Sprint 4)", () => {
  it("case 10: anonymous, API key and tenant host are refused before the library", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await route.PUT(put(VALID_BODY), PARAMS);
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: { ...superAdminOperator, authMethod: "api_key" }, tenant: HOME_SITE,
    });
    const apiKey = await route.PUT(put(VALID_BODY), PARAMS);
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });

    hoisted.resolveTenant.mockResolvedValueOnce({ id: "kereru", domain: "kereru.example" });
    const offSite = await route.PUT(put(VALID_BODY), PARAMS);
    expect(offSite.status).toBe(404);
    expect(offSite.headers.get("Cache-Control")).toContain("no-store");
    expect(hoisted.authenticateRequest).toHaveBeenCalledTimes(2);

    expect(hoisted.recordVerdict).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 11: role refusals precede the write, carry no-store and log nothing", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainUser, tenant: HOME_SITE,
    });
    const asUser = await route.PUT(put(VALID_BODY), PARAMS);
    expect(asUser.status).toBe(403);
    expect((await errorBody(asUser)).error.message).toBe(
      "This action requires super_admin role. Your current role is user.",
    );
    expect(asUser.headers.get("Cache-Control")).toContain("no-store");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: adminOperator, tenant: HOME_SITE,
    });
    const asAdmin = await route.PUT(put(VALID_BODY), PARAMS);
    expect(asAdmin.status).toBe(403);
    expect((await errorBody(asAdmin)).error.message).toBe(
      "This action requires super_admin role. Your current role is admin.",
    );
    expect(asAdmin.headers.get("Cache-Control")).toContain("no-store");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainAdmin, tenant: HOME_SITE,
    });
    const asPlainAdmin = await route.PUT(put(VALID_BODY), PARAMS);
    expect(asPlainAdmin.status).toBe(403);
    expect((await errorBody(asPlainAdmin)).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(asPlainAdmin.headers.get("Cache-Control")).toContain("no-store");

    expect(hoisted.recordVerdict).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 12: a non-JSON or invalid body is 400 invalid_body and reaches no write", async () => {
    const nonJson = await route.PUT(put("{not json"), PARAMS);
    expect(nonJson.status).toBe(400);
    expect((await errorBody(nonJson)).error.details?.code).toBe("invalid_body");

    const bothLinks = await route.PUT(put({
      ...VALID_BODY, evidenceAnswerId: "ians-ra721-1", evidenceArtefactId: "iart-ra721-1",
    }), PARAMS);
    expect(bothLinks.status).toBe(400);
    const bothLinksBody = await errorBody(bothLinks);
    expect(bothLinksBody.error.details?.code).toBe("invalid_body");
    expect(bothLinksBody.error.details?.fields).toContain("evidenceArtefactId");

    const badVerdict = await route.PUT(put({ ...VALID_BODY, verdict: "maybe" }), PARAMS);
    expect(badVerdict.status).toBe(400);
    expect((await errorBody(badVerdict)).error.details?.code).toBe("invalid_body");

    const serialised = JSON.stringify(bothLinksBody);
    expect(serialised).not.toContain("RA synthetic evidence text");
    expect(serialised).not.toContain("@");

    expect(hoisted.recordVerdict).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 13: hypothesis_not_in_guide is 400 with the guide's H-ids", async () => {
    hoisted.recordVerdict.mockResolvedValue({
      kind: "hypothesis_not_in_guide", goalHypotheses: ["H5", "H9"],
    });

    const response = await route.PUT(put({ ...VALID_BODY, hypothesisId: "H15" }), PARAMS);

    expect(response.status).toBe(400);
    const body = await errorBody(response);
    expect(body.error.details?.code).toBe("hypothesis_not_in_guide");
    expect(body.error.details?.goalHypotheses).toEqual(["H5", "H9"]);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 14: evidence_not_found is 400, not_found is a 404 with no-store, neither logs", async () => {
    hoisted.recordVerdict.mockResolvedValueOnce({ kind: "evidence_not_found" });
    const foreign = await route.PUT(put(VALID_BODY), PARAMS);
    expect(foreign.status).toBe(400);
    expect((await errorBody(foreign)).error.details?.code).toBe("evidence_not_found");

    hoisted.recordVerdict.mockResolvedValueOnce({ kind: "not_found" });
    const missing = await route.PUT(put(VALID_BODY), PARAMS);
    expect(missing.status).toBe(404);
    const missingBody = await errorBody(missing);
    expect(missingBody.error.details?.code).toBe("response_not_found");
    expect(missingBody.error.message).toBe("Response not found");
    expect(missing.headers.get("Cache-Control")).toContain("no-store");

    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 15: recorded is a 200 carrying the library's verdict unchanged", async () => {
    const response = await route.PUT(put(VALID_BODY), PARAMS);

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result).toEqual({ verdict: FIXTURE_VERDICT });
    expect(body.metadata.standard).toBe("EBATT-721");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(hoisted.recordVerdict).toHaveBeenCalledTimes(1);
    expect(hoisted.recordVerdict).toHaveBeenCalledWith(
      DB,
      RESPONSE_ID,
      {
        hypothesisId: "H5",
        verdict: "supports",
        evidenceText: "RA synthetic evidence text",
        evidenceAnswerId: null,
        evidenceArtefactId: null,
      },
      "u-ra721-super",
    );
  });

  it("case 16 (A8): exactly one success audit line carrying ids and the verdict value only", async () => {
    await route.PUT(put(VALID_BODY), PARAMS);

    expect(consoleLog).toHaveBeenCalledTimes(1);
    const line = consoleLog.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([
      "event", "hypothesisId", "operatorUserId", "requestId", "responseId", "verdict",
    ]);
    expect(parsed.event).toBe("interview_verdict_recorded");
    expect(parsed.operatorUserId).toBe("u-ra721-super");
    expect(parsed.responseId).toBe(RESPONSE_ID);
    expect(parsed.hypothesisId).toBe("H5");
    expect(parsed.verdict).toBe("supports");
    expect(line).not.toContain("@");
    expect(line).not.toContain(FIXTURE_VERDICT.evidenceText);
  });

  it("case 16b (A2): response_not_complete is a 409 with no-store and no success line", async () => {
    hoisted.recordVerdict.mockResolvedValue({ kind: "response_not_complete" });

    const response = await route.PUT(put(VALID_BODY), PARAMS);

    expect(response.status).toBe(409);
    const body = await errorBody(response);
    expect(body.error.details?.code).toBe("response_not_complete");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(JSON.stringify(body)).not.toContain("RA synthetic evidence text");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 17 (A8): a library throw is 500 with one error line, never the message", async () => {
    hoisted.recordVerdict.mockRejectedValue(
      new Error("ra721 fixture a@e2e.invalid answer text"),
    );

    const response = await route.PUT(put(VALID_BODY), PARAMS);

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(parsed.event).toBe("interview_verdict_error");
    expect(parsed.errorName).toBe("Error");
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
    expect(consoleLog).not.toHaveBeenCalled();
  });
});

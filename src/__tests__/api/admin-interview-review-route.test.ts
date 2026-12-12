/**
 * EBATT-721 Sprint 3 cases 9-15 and A8 (SPEC §4.7, §5 S3; plan §S3-6):
 * PUT /api/v1/admin/interviews/responses/[id]/review. `route-context.ts`, `review-route.ts` and
 * `@/lib/api/response` are NOT mocked, so the real env → home site → cookie session chain, the real
 * envelope, the real `Cache-Control` header and the shipped `reviewBodySchema` are under test; the
 * guard's inputs, the tenant resolver and the write are. The library mock is an async factory with
 * `vi.importActual` so `reviewBodySchema` is the shipped one (including A7) while `writeReview` is a
 * hoisted spy.
 *
 * A8: `Cache-Control: no-store` is asserted on the 200 **and** on the 404; the success line carries
 * the five id keys only and no body text; the catch line is `{ event, requestId, errorName }` only —
 * the throwing fixture's message holds an address and answer text that must not reach it. Fixtures
 * are synthetic (`ra721-*`, A1).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { InterviewReview } from "@/lib/interviews/response-types";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  writeReview: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

vi.mock("server-only", () => ({}));   // review-writer → response-detail → content/question-tags.ts

vi.mock("@/lib/interviews/review-writer", async () => {
  const actual = await vi.importActual<typeof import("@/lib/interviews/review-writer")>(
    "@/lib/interviews/review-writer",
  );
  return { reviewBodySchema: actual.reviewBodySchema, writeReview: hoisted.writeReview };
});

import * as route from "@/app/api/v1/admin/interviews/responses/[id]/review/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const REVIEW_URL = "https://ebatt.ai/api/v1/admin/interviews/responses/iex-ra721-1/review";
const RESPONSE_ID = "iex-ra721-1";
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

/** A review with every field non-null, so the pass-through assertion is not over nulls. */
const FIXTURE_REVIEW: InterviewReview = {
  id: "irev-ra721-1",
  responseId: RESPONSE_ID,
  callHeldAt: "2026-11-14",
  callHeldBy: "u-ra721-super",
  callMedium: "phone",
  callNotes: "RA synthetic call note",
  closingPaymentForm: "per_lead",
  closingNoNumber: "RA721-NO-1",
  surprisedText: "RA synthetic surprise",
  modelChangeOccurred: false,
  modelChangeNote: "RA synthetic model note",
  recordedBy: "u-ra721-super",
  createdAt: "2026-11-16 10:00:00",
  updatedAt: "2026-11-16 10:00:00",
};

const VALID_BODY = {
  call: { heldAt: "2026-11-14", medium: "phone", notes: "RA synthetic call note" },
  closingPaymentForm: "per_lead",
  closingNoNumber: "RA721-NO-1",
  surprised: "RA synthetic surprise",
  modelChangeOccurred: false,
  modelChangeNote: "RA synthetic model note",
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: { review: InterviewReview };
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;

/** A PUT with a JSON content type; a string body is sent verbatim (the non-JSON case). */
const put = (body: unknown): NextRequest => new NextRequest(REVIEW_URL, {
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
  hoisted.writeReview.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.resolveTenantById.mockResolvedValue(HOME_SITE);
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: superAdminOperator, tenant: HOME_SITE,
  });
  hoisted.writeReview.mockResolvedValue(FIXTURE_REVIEW);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
  consoleLog.mockRestore();
});

describe("PUT /api/v1/admin/interviews/responses/[id]/review (EBATT-721 Sprint 3)", () => {
  it("case 9: anonymous, API key and tenant host are refused before the library", async () => {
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

    expect(hoisted.writeReview).not.toHaveBeenCalled();
  });

  it("case 10: role refusals precede the write; an operator super_admin succeeds", async () => {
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

    expect(hoisted.writeReview).not.toHaveBeenCalled();

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: superAdminOperator, tenant: HOME_SITE,
    });
    const asOperator = await route.PUT(put(VALID_BODY), PARAMS);
    expect(asOperator.status).toBe(200);
    const body = await successBody(asOperator);
    expect(body.result).toEqual({ review: FIXTURE_REVIEW });
    expect(body.metadata.standard).toBe("EBATT-721");
    expect(asOperator.headers.get("Cache-Control")).toContain("no-store");
  });

  it("case 11: a non-JSON or invalid body is 400 invalid_body and reaches no write", async () => {
    const nonJson = await route.PUT(put("{not json"), PARAMS);
    expect(nonJson.status).toBe(400);
    expect((await errorBody(nonJson)).error.details?.code).toBe("invalid_body");

    const badDate = await route.PUT(put({
      ...VALID_BODY, call: { ...VALID_BODY.call, heldAt: "16/11/2026" },
    }), PARAMS);
    expect(badDate.status).toBe(400);
    const badDateBody = await errorBody(badDate);
    expect(badDateBody.error.details?.code).toBe("invalid_body");
    expect(badDateBody.error.details?.fields).toContain("call.heldAt");

    const futureDate = await route.PUT(put({
      ...VALID_BODY, call: { ...VALID_BODY.call, heldAt: "2999-12-31" },
    }), PARAMS);
    expect(futureDate.status).toBe(400);
    const futureDateBody = await errorBody(futureDate);
    expect(futureDateBody.error.details?.code).toBe("invalid_body");
    const serialised = JSON.stringify(futureDateBody);
    expect(serialised).not.toContain("2999-12-31");
    expect(serialised).not.toContain("RA synthetic call note");

    expect(hoisted.writeReview).not.toHaveBeenCalled();
  });

  it("case 12 (A8): a null write is 404 response_not_found with no-store", async () => {
    hoisted.writeReview.mockResolvedValue(null);

    const response = await route.PUT(put(VALID_BODY), PARAMS);

    expect(response.status).toBe(404);
    const body = await errorBody(response);
    expect(body.error.details?.code).toBe("response_not_found");
    expect(body.error.message).toBe("Response not found");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("case 13: the id, the parsed body and the session operator reach the library exactly", async () => {
    await route.PUT(put(VALID_BODY), PARAMS);

    expect(hoisted.writeReview).toHaveBeenCalledTimes(1);
    expect(hoisted.writeReview).toHaveBeenCalledWith(
      DB, RESPONSE_ID, expect.objectContaining({ closingNoNumber: "RA721-NO-1" }), "u-ra721-super",
    );
  });

  it("case 14 (A8): exactly one success audit line carrying ids only", async () => {
    hoisted.writeReview.mockResolvedValue(null);
    await route.PUT(put(VALID_BODY), PARAMS);
    expect(consoleLog).not.toHaveBeenCalled();
    consoleLog.mockClear();

    hoisted.writeReview.mockResolvedValue(FIXTURE_REVIEW);
    await route.PUT(put(VALID_BODY), PARAMS);

    expect(consoleLog).toHaveBeenCalledTimes(1);
    const line = consoleLog.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([
      "callRecorded", "event", "operatorUserId", "requestId", "responseId",
    ]);
    expect(parsed.event).toBe("interview_review_recorded");
    expect(parsed.operatorUserId).toBe("u-ra721-super");
    expect(parsed.responseId).toBe(RESPONSE_ID);
    expect(parsed.callRecorded).toBe(true);
    expect(line).not.toContain("@");
    expect(line).not.toContain("RA synthetic call note");
    expect(line).not.toContain("RA synthetic surprise");
  });

  it("case 15 (A8): a library throw is 500 with one error line, never the message", async () => {
    hoisted.writeReview.mockRejectedValue(
      new Error("ra721 fixture a@e2e.invalid answer text"),
    );

    const response = await route.PUT(put(VALID_BODY), PARAMS);

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(parsed.event).toBe("interview_review_error");
    expect(parsed.errorName).toBe("Error");
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
    expect(consoleLog).not.toHaveBeenCalled();
  });
});

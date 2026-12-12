/**
 * EBATT-721 Sprint 2 cases 9-13 and A8 (SPEC §4.5, §5 S2; plan §8), EBATT-868 Sprint 2 exports and
 * EBATT-875 JSON attachment headers:
 * GET /api/v1/admin/interviews/responses/[id]. `route-context.ts`, `review-route.ts` and
 * `@/lib/api/response` are NOT mocked, so the real env → home site → cookie session chain, the real
 * envelope and the real `Cache-Control` header are under test; the guard's inputs, the tenant
 * resolver and the library are.
 *
 * A8: `Cache-Control: no-store` is asserted on the 200 **and** on the 404 `response_not_found` (this
 * is the first EBATT-721 route that answers a machine-coded 404), and the catch line is
 * `{ event, requestId, errorName }` only — the throwing fixture's message holds an address and
 * answer text that must not reach it. Fixtures are synthetic (`ra721-*`, A1).
 *
 * EBATT-875: the `?format=json` export is an attachment (`interview-transcript.json`,
 * `private, no-store`, `nosniff`) with the same envelope body, and neither header leaks into the
 * CSV or default detail branches.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { ResponseDetail } from "@/lib/interviews/response-detail";
import type { InterviewMessageFlow } from "@/lib/interviews/ai/transcript-store";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  getResponseDetail: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

vi.mock("@/lib/interviews/response-detail", () => ({
  getResponseDetail: hoisted.getResponseDetail,
}));

import * as route from "@/app/api/v1/admin/interviews/responses/[id]/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const BASE_URL = "https://ebatt.ai/api/v1/admin/interviews/responses/iex-ra721-1";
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
const plainAdmin = { ...adminOperator, actor: { ...operatorActor, isOperatorStaff: false } };
const plainUser = {
  ...adminOperator,
  role: "user" as const,
  actor: { ...operatorActor, isOperatorStaff: false },
};

/** Three stored transcript rows: an ask, its answer, and a pre-0113 row with both flow cells null. */
const TRANSCRIPT_FIXTURE: InterviewMessageFlow[] = [
  {
    id: "imsg-ra721-1",
    responseId: RESPONSE_ID,
    seq: 1,
    role: "interviewer",
    content: "RA 721 synthetic question",
    modelId: null,
    toolCalls: null,
    createdAt: "2026-11-10 09:00:00",
    questionId: "A4.03",
    kind: "ask",
  },
  {
    id: "imsg-ra721-2",
    responseId: RESPONSE_ID,
    seq: 2,
    role: "respondent",
    content: "RA 721 synthetic answer",
    modelId: null,
    toolCalls: null,
    createdAt: "2026-11-10 09:01:00",
    questionId: "A4.03",
    kind: "answer",
  },
  {
    id: "imsg-ra721-3",
    responseId: RESPONSE_ID,
    seq: 3,
    role: "respondent",
    content: "RA 721 pre-0113 row",
    modelId: null,
    toolCalls: null,
    createdAt: "2026-11-10 09:02:00",
    questionId: null,
    kind: null,
  },
];

/** A detail with a non-empty answer and verdict, so the pass-through assertion is not over empties. */
const FIXTURE_DETAIL: ResponseDetail = {
  response: {
    id: RESPONSE_ID,
    respondentId: "irsp-ra721-1",
    cohortId: "icoh-ra721-1",
    kind: "interview",
    guideId: "A4",
    bankVersion: "A4@2",
    mode: "form",
    status: "complete",
    completionBasis: "respondent_submitted",
    startedAt: "2026-11-10 09:00:00",
    completedAt: "2026-11-10 09:30:00",
    respondentSource: "invitation",
    organisationName: "RA 721 Synthetic Firm",
    channelRole: "installer",
    answerCount: 1,
    callRecorded: true,
    verdictCount: 1,
  },
  respondent: {
    id: "irsp-ra721-1",
    cohortId: "icoh-ra721-1",
    source: "invitation",
    email: "irsp-ra721-1@e2e.invalid",
    personName: "RA 721 Synthetic Person",
    organisationName: "RA 721 Synthetic Firm",
    roleTitle: "Synthetic Engineer",
    channelRole: "installer",
    country: "GB",
    sectors: ["solar_hybrid"],
    sectorOther: null,
  },
  consent: null,
  bank: null,
  answers: [{
    id: "ians-ra721-1",
    responseId: RESPONSE_ID,
    questionId: "A4.01",
    questionRev: 1,
    disposition: "answered",
    answerText: "RA synthetic answer 1",
    structured: null,
    source: "form",
    sourceMessageSeqs: null,
    aiSummary: "RA synthetic summary 1",
    aiSummaryModel: "ra721-model",
    createdAt: "2026-11-10 09:01:00",
    updatedAt: "2026-11-10 09:01:00",
  }],
  transcript: TRANSCRIPT_FIXTURE,
  artefacts: [],
  review: null,
  verdicts: [{
    id: "iver-ra721-1",
    responseId: RESPONSE_ID,
    hypothesisId: "H5",
    verdict: "supports",
    evidenceText: "RA synthetic evidence",
    evidenceAnswerId: "ians-ra721-1",
    evidenceArtefactId: null,
    recordedBy: "u-ra721-operator",
    recordedAt: "2026-11-14 10:00:00",
  }],
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: ResponseDetail;
  metadata: { standard: string; requestId: string };
}

interface TranscriptExportBody {
  success: true;
  result: {
    columns: string[];
    rows: InterviewMessageFlow[];
    rowCount: number;
  };
  metadata: { standard: string; requestId: string };
}

const TRANSCRIPT_HEADER = "seq,role,questionId,kind,content,modelId,createdAt";

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;

const getRequest = (): NextRequest => new NextRequest(BASE_URL);

let consoleError: MockInstance;
let consoleLog: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenantById.mockReset();
  hoisted.getResponseDetail.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.resolveTenantById.mockResolvedValue(HOME_SITE);
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: adminOperator, tenant: HOME_SITE,
  });
  hoisted.getResponseDetail.mockResolvedValue(FIXTURE_DETAIL);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
  consoleLog.mockRestore();
});

describe("GET /api/v1/admin/interviews/responses/[id] (EBATT-721 Sprint 2)", () => {
  it("case 9: anonymous, API key and tenant host are refused before the library", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await route.GET(getRequest(), PARAMS);
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: { ...adminOperator, authMethod: "api_key" }, tenant: HOME_SITE,
    });
    const apiKey = await route.GET(getRequest(), PARAMS);
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });

    hoisted.resolveTenant.mockResolvedValueOnce({ id: "kereru", domain: "kereru.example" });
    const offSite = await route.GET(getRequest(), PARAMS);
    expect(offSite.status).toBe(404);
    expect(offSite.headers.get("Cache-Control")).toContain("no-store");
    expect(hoisted.authenticateRequest).toHaveBeenCalledTimes(2);

    expect(hoisted.getResponseDetail).not.toHaveBeenCalled();
  });

  it("case 10: a user role and a non-operator admin are refused; an operator admin gets the detail", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainUser, tenant: HOME_SITE,
    });
    const asUser = await route.GET(getRequest(), PARAMS);
    expect(asUser.status).toBe(403);
    expect((await errorBody(asUser)).error.message).toBe(
      "This action requires admin role. Your current role is user.",
    );
    expect(asUser.headers.get("Cache-Control")).toContain("no-store");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainAdmin, tenant: HOME_SITE,
    });
    const asPlainAdmin = await route.GET(getRequest(), PARAMS);
    expect(asPlainAdmin.status).toBe(403);
    expect((await errorBody(asPlainAdmin)).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(asPlainAdmin.headers.get("Cache-Control")).toContain("no-store");

    expect(hoisted.getResponseDetail).not.toHaveBeenCalled();

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: adminOperator, tenant: HOME_SITE,
    });
    const asOperator = await route.GET(getRequest(), PARAMS);
    expect(asOperator.status).toBe(200);
    const body = await successBody(asOperator);
    expect(body.result).toEqual(FIXTURE_DETAIL);
    expect(body.result.answers).toHaveLength(1);
    expect(body.result.verdicts).toHaveLength(1);
    expect(body.metadata.standard).toBe("EBATT-721");
    expect(asOperator.headers.get("Cache-Control")).toContain("no-store");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("A8: a missing response is 404 response_not_found with no-store", async () => {
    hoisted.getResponseDetail.mockResolvedValue(null);

    const response = await route.GET(getRequest(), PARAMS);

    expect(response.status).toBe(404);
    const body = await errorBody(response);
    expect(body.error.details?.code).toBe("response_not_found");
    expect(body.error.message).toBe("Response not found");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("case 12: the id reaches the library exactly", async () => {
    await route.GET(getRequest(), PARAMS);

    expect(hoisted.getResponseDetail).toHaveBeenCalledTimes(1);
    expect(hoisted.getResponseDetail).toHaveBeenCalledWith(DB, RESPONSE_ID);
  });

  it("case 13 (A8): a library throw is 500 with one error line, never the message", async () => {
    hoisted.getResponseDetail.mockRejectedValue(
      new Error("ra721 fixture a@e2e.invalid answer text"),
    );

    const response = await route.GET(getRequest(), PARAMS);

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(parsed.event).toBe("interview_response_read_error");
    expect(parsed.errorName).toBe("Error");
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
    expect(consoleLog).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/admin/interviews/responses/[id]?format= (EBATT-868 Sprint 2)", () => {
  const formatUrl = (format: string): string => `${BASE_URL}?format=${format}`;
  const getFormatRequest = (format: string): NextRequest => new NextRequest(formatUrl(format));

  const asSuperAdmin = (): void => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: superAdminOperator, tenant: HOME_SITE,
    });
  };

  it("?format=csv as super_admin returns the seven-column text/csv attachment", async () => {
    asSuperAdmin();
    const response = await route.GET(getFormatRequest("csv"), PARAMS);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="interview-transcript.csv"');
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const lines = (await response.text()).split("\r\n");
    expect(lines[0]).toBe(TRANSCRIPT_HEADER);
    expect(lines[1]).toBe("1,interviewer,A4.03,ask,RA 721 synthetic question,,2026-11-10 09:00:00");
    expect(lines[3]).toBe("3,respondent,,,RA 721 pre-0113 row,,2026-11-10 09:02:00");
  });

  it("?format=json as super_admin returns columns, rows and rowCount with both flow columns", async () => {
    asSuperAdmin();
    const response = await route.GET(getFormatRequest("json"), PARAMS);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="interview-transcript.json"');
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Type")).toMatch(/^application\/json/);
    const body = (await response.json()) as TranscriptExportBody;
    expect(body.result.columns).toEqual([
      "seq", "role", "questionId", "kind", "content", "modelId", "createdAt",
    ]);
    expect(body.result.rows).toHaveLength(3);
    expect(body.result.rowCount).toBe(3);
    expect(body.result.rows[0]).toMatchObject({ questionId: "A4.03", kind: "ask" });
    expect(body.result.rows[2]).toMatchObject({ questionId: null, kind: null });
    expect(body.metadata.standard).toBe("EBATT-868");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("?format=detail and no format as admin return the existing detail envelope", async () => {
    for (const request of [getRequest(), getFormatRequest("detail")]) {
      hoisted.authenticateRequest.mockResolvedValueOnce({
        success: true, context: adminOperator, tenant: HOME_SITE,
      });
      const response = await route.GET(request, PARAMS);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Disposition")).toBeNull();
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      const body = await successBody(response);
      expect(body.result).toEqual(FIXTURE_DETAIL);
      expect(body.metadata.standard).toBe("EBATT-721");
    }
    expect(hoisted.getResponseDetail).toHaveBeenCalledTimes(2);
  });

  it("A1: an admin is refused 403 on both export formats before the loader runs", async () => {
    for (const format of ["csv", "json"]) {
      hoisted.authenticateRequest.mockResolvedValueOnce({
        success: true, context: adminOperator, tenant: HOME_SITE,
      });
      const response = await route.GET(getFormatRequest(format), PARAMS);
      expect(response.status, format).toBe(403);
      const body = await errorBody(response);
      expect(body.error.type).toBe("authorization_error");
      expect(response.headers.get("Cache-Control")).toContain("no-store");
    }
    expect(hoisted.getResponseDetail).not.toHaveBeenCalled();
  });

  it("an unknown format as super_admin is 400 invalid_query", async () => {
    asSuperAdmin();
    const response = await route.GET(getFormatRequest("xml"), PARAMS);

    expect(response.status).toBe(400);
    expect((await errorBody(response)).error.details?.code).toBe("invalid_query");
    expect(hoisted.getResponseDetail).not.toHaveBeenCalled();
  });

  it("a missing id with ?format=csv as super_admin is still 404 response_not_found", async () => {
    hoisted.getResponseDetail.mockResolvedValue(null);
    asSuperAdmin();
    const response = await route.GET(getFormatRequest("csv"), PARAMS);

    expect(response.status).toBe(404);
    expect((await errorBody(response)).error.details?.code).toBe("response_not_found");
  });

  it("A2: the audit line is ids, format and count only; the CSV header carries no identity column", async () => {
    asSuperAdmin();
    const response = await route.GET(getFormatRequest("csv"), PARAMS);
    const bodyText = await response.text();

    expect(consoleLog).toHaveBeenCalledTimes(1);
    const line = consoleLog.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([
      "event", "format", "operatorUserId", "requestId", "responseId", "rowCount",
    ]);
    expect(parsed.event).toBe("interview_transcript_export");
    expect(parsed.format).toBe("csv");
    expect(parsed.rowCount).toBe(3);
    expect(line).not.toContain("@e2e.invalid");
    expect(line).not.toContain("RA 721 Synthetic");
    expect(bodyText.split("\r\n")[0]).toBe(TRANSCRIPT_HEADER);
    expect(bodyText.split("\r\n")[0]).not.toMatch(/email|person|organisation|name|cookie/i);
  });

  it("A2: the JSON export logs the same event line", async () => {
    asSuperAdmin();
    await route.GET(getFormatRequest("json"), PARAMS);

    expect(consoleLog).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(consoleLog.mock.calls[0][0] as string) as Record<string, unknown>;
    expect(parsed.event).toBe("interview_transcript_export");
    expect(parsed.format).toBe("json");
    expect(parsed.rowCount).toBe(3);
  });
});

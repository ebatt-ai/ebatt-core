/**
 * EBATT-721 Sprint 1 cases 10-16 and A6/A8 (SPEC §4.3, §5 S1; plan §6):
 * GET /api/v1/admin/interviews/responses. `route-context.ts` is NOT mocked, so the real env → home
 * site → cookie session chain is under test; the guard's inputs, the tenant resolver and the library
 * are. Every refusal asserts its status and that the library was never called.
 *
 * EBATT-726 Sprint 2 adds the POST cases (SPEC §5 S2, plan §16.8): the same real chain, the real
 * `operatorEntrySchema` and the real envelope/headers, with only the writer mocked. The seven GET
 * cases are untouched (SPEC S2 case 10).
 *
 * A8: the catch line is `{ event, requestId, errorName }` only — the throwing fixture's message holds
 * an address and answer text that must not reach it — and every answer carries `Cache-Control:
 * no-store`. A6: the page's `truncated` flag passes through unchanged. Fixtures are synthetic
 * (`ra721-*`/`ra726-*`, A1/A9).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import {
  INTERVIEW_ACTIVE_CONSENT_VERSION, INTERVIEW_CONSENT_TEXTS,
  INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
} from "@/lib/interviews/content/consent-texts";
import type { OperatorEntryResult } from "@/lib/interviews/operator-entry";
import { OPERATOR_ENTRY_MESSAGES } from "@/lib/interviews/operator-entry-schema";
import type { ReviewResponsePage } from "@/lib/interviews/review-queries";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  listReviewResponses: vi.fn(),
  recordOperatorEntry: vi.fn(),
  deliverInterviewCopy: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

// The real REVIEW_LIST_LIMIT stays in place, so the route's `limit` is the shipped constant.
vi.mock("@/lib/interviews/review-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/interviews/review-queries")>()),
  listReviewResponses: hoisted.listReviewResponses,
}));

// Only the writer is mocked: `operator-entry-schema.ts` imports only types from this module, so the
// real schema, the real envelope and the real headers stay under test.
vi.mock("@/lib/interviews/operator-entry", () => ({
  recordOperatorEntry: hoisted.recordOperatorEntry,
}));

// EBATT-851 Sprint 4: the copy seam only. The route's own send logic and every other import stay real.
vi.mock("@/lib/interviews/copy-email", () => ({
  deliverInterviewCopy: hoisted.deliverInterviewCopy,
}));

import * as route from "@/app/api/v1/admin/interviews/responses/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const BASE_URL = "https://ebatt.ai/api/v1/admin/interviews/responses";
const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };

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

const FIXTURE_PAGE: ReviewResponsePage = {
  responses: [{
    id: "iex-ra721-1",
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
    answerCount: 12,
    callRecorded: false,
    verdictCount: 0,
  }],
  truncated: false,
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: ReviewResponsePage & { limit: number };
  metadata: { standard: string; requestId: string };
}

interface EntrySuccessBody {
  success: true;
  result: OperatorEntryResult;
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;
const entryBody = async (response: Response): Promise<EntrySuccessBody> =>
  (await response.json()) as EntrySuccessBody;

const getRequest = (query = ""): NextRequest => new NextRequest(`${BASE_URL}${query}`);
const postRequest = (body: unknown): NextRequest =>
  new NextRequest(BASE_URL, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const rawPostRequest = (body: string): NextRequest =>
  new NextRequest(BASE_URL, {
    method: "POST",
    body,
    headers: { "content-type": "application/json" },
  });

/** A4@2's twelve core questions and a body the real schema accepts. */
const A4_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];

const validEntryBody = (): Record<string, unknown> => ({
  cohortId: "ra726-cohort-a4",
  guideId: "A4",
  consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  consentAttested: true,
  noticeGiven: { method: "read_aloud", date: "2026-11-09" },
  respondent: {
    channelRole: "installer",
    sectors: ["telecom_standby"],
    email: "ra726-respondent@e2e.invalid",
  },
  interview: {
    date: "2026-11-10",
    medium: "in_person",
    presentNames: ["RA Synthetic Person"],
  },
  answers: A4_IDS.map((questionId, index) => (index === 1
    ? { questionId, disposition: "declined" }
    : { questionId, disposition: "answered", answerText: `RA synthetic answer ${questionId}` })),
});

const FIXTURE_RESULT: OperatorEntryResult = {
  respondentId: "irsp-ra726-1",
  responseId: "ires-ra726-1",
  cohortId: "icoh-ra726-1",
  guideId: "A4",
  bankVersion: "A4@2",
  source: "operator_entry",
  consentMethod: "operator_attested",
  status: "complete",
  answerCount: 12,
};

let consoleError: MockInstance;
let consoleLog: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenantById.mockReset();
  hoisted.listReviewResponses.mockReset();
  hoisted.recordOperatorEntry.mockReset();
  hoisted.deliverInterviewCopy.mockReset();
  hoisted.deliverInterviewCopy.mockResolvedValue("sent");
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.resolveTenantById.mockResolvedValue(HOME_SITE);
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: adminOperator, tenant: HOME_SITE,
  });
  hoisted.listReviewResponses.mockResolvedValue(FIXTURE_PAGE);
  hoisted.recordOperatorEntry.mockResolvedValue({ kind: "recorded", result: FIXTURE_RESULT });
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
  consoleLog.mockRestore();
});

describe("GET /api/v1/admin/interviews/responses (EBATT-721 Sprint 1)", () => {
  it("case 10: anonymous, API key and tenant host are refused before the library", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await route.GET(getRequest());
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: { ...adminOperator, authMethod: "api_key" }, tenant: HOME_SITE,
    });
    const apiKey = await route.GET(getRequest());
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });
    expect(apiKey.headers.get("Cache-Control")).toContain("no-store");

    hoisted.resolveTenant.mockResolvedValueOnce({ id: "kereru", domain: "kereru.example" });
    const offSite = await route.GET(getRequest());
    expect(offSite.status).toBe(404);
    expect(offSite.headers.get("Cache-Control")).toContain("no-store");
    expect(hoisted.authenticateRequest).toHaveBeenCalledTimes(2);

    expect(hoisted.listReviewResponses).not.toHaveBeenCalled();
  });

  it("case 11: a user role and an admin outside the operator org are refused", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainUser, tenant: HOME_SITE,
    });
    const asUser = await route.GET(getRequest());
    expect(asUser.status).toBe(403);
    expect((await errorBody(asUser)).error.message).toBe(
      "This action requires admin role. Your current role is user.",
    );
    expect(asUser.headers.get("Cache-Control")).toContain("no-store");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainAdmin, tenant: HOME_SITE,
    });
    const asPlainAdmin = await route.GET(getRequest());
    expect(asPlainAdmin.status).toBe(403);
    expect((await errorBody(asPlainAdmin)).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(asPlainAdmin.headers.get("Cache-Control")).toContain("no-store");

    expect(hoisted.listReviewResponses).not.toHaveBeenCalled();
  });

  it("case 12 and 16: an operator admin gets the page, the limit and the spec standard", async () => {
    const response = await route.GET(getRequest());

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result).toEqual({ ...FIXTURE_PAGE, limit: 200 });
    expect(body.metadata.standard).toBe("EBATT-721");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 13: a bad guide, status, unknown key or empty cohortId is 400 invalid_query", async () => {
    for (const query of ["?guideId=A9", "?status=done", "?foo=1", "?cohortId="]) {
      const response = await route.GET(getRequest(query));
      expect(response.status, query).toBe(400);
      expect((await errorBody(response)).error.details?.code).toBe("invalid_query");
      expect(response.headers.get("Cache-Control")).toContain("no-store");
    }
    expect(hoisted.listReviewResponses).not.toHaveBeenCalled();
  });

  it("case 14: the parsed filter reaches the library exactly", async () => {
    await route.GET(getRequest("?cohortId=icoh-ra721-1&guideId=A4&status=complete"));
    expect(hoisted.listReviewResponses).toHaveBeenCalledWith(DB, {
      cohortId: "icoh-ra721-1", guideId: "A4", status: "complete",
    });

    await route.GET(getRequest());
    expect(hoisted.listReviewResponses).toHaveBeenLastCalledWith(DB, {});
  });

  it("case 15 and A8: a library throw is 500 with one error line, never the message", async () => {
    hoisted.listReviewResponses.mockRejectedValue(
      new Error("ra721 fixture a@e2e.invalid answer text"),
    );

    const response = await route.GET(getRequest());

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(parsed.event).toBe("interview_responses_list_error");
    expect(parsed.errorName).toBe("Error");
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("A6: the page's truncated flag passes through unchanged", async () => {
    hoisted.listReviewResponses.mockResolvedValue({ responses: [], truncated: true });

    const response = await route.GET(getRequest());

    expect(response.status).toBe(200);
    expect((await successBody(response)).result).toEqual({ responses: [], truncated: true, limit: 200 });
  });
});

describe("POST /api/v1/admin/interviews/responses (EBATT-726 Sprint 2)", () => {
  it("case 1: the session, site and role chain refuses before the writer", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await route.POST(postRequest(validEntryBody()));
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: { ...adminOperator, authMethod: "api_key" }, tenant: HOME_SITE,
    });
    const apiKey = await route.POST(postRequest(validEntryBody()));
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });

    hoisted.resolveTenant.mockResolvedValueOnce({ id: "kereru", domain: "kereru.example" });
    const offSite = await route.POST(postRequest(validEntryBody()));
    expect(offSite.status).toBe(404);
    expect(offSite.headers.get("Cache-Control")).toContain("no-store");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainUser, tenant: HOME_SITE,
    });
    const asUser = await route.POST(postRequest(validEntryBody()));
    expect(asUser.status).toBe(403);
    expect((await errorBody(asUser)).error.message).toBe(
      "This action requires admin role. Your current role is user.",
    );

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainAdmin, tenant: HOME_SITE,
    });
    const asPlainAdmin = await route.POST(postRequest(validEntryBody()));
    expect(asPlainAdmin.status).toBe(403);
    expect((await errorBody(asPlainAdmin)).error.message).toBe(OPERATOR_ONLY_ERROR);

    expect(hoisted.recordOperatorEntry).not.toHaveBeenCalled();
  });

  it("case 2: an invalid body is 400 invalid_body with paths only, never a value", async () => {
    const empty = await route.POST(postRequest({}));
    const emptyBody = await errorBody(empty);
    expect(empty.status).toBe(400);
    expect(emptyBody.error.details?.code).toBe("invalid_body");
    expect(emptyBody.error.details?.fields).toContain("cohortId");

    const nonJson = await route.POST(rawPostRequest("{not json"));
    expect(nonJson.status).toBe(400);
    expect((await errorBody(nonJson)).error.details?.code).toBe("invalid_body");

    const notAttested = await route.POST(postRequest({ ...validEntryBody(), consentAttested: false }));
    expect(notAttested.status).toBe(400);
    expect((await errorBody(notAttested)).error.details?.fields).toContain("consentAttested");

    const nsGuide = await route.POST(postRequest({ ...validEntryBody(), guideId: "NS" }));
    expect(nsGuide.status).toBe(400);
    expect((await errorBody(nsGuide)).error.details?.fields).toContain("guideId");

    const nested = validEntryBody();
    nested.interview = {
      ...(nested.interview as Record<string, unknown>), extra: "ra726-sentinel-value",
    };
    const sentinelResponse = await errorBody(await route.POST(postRequest(nested)));
    expect(sentinelResponse.error.details?.fields).toContain("interview");
    const serialised = JSON.stringify(sentinelResponse);
    expect(serialised).not.toContain("ra726-sentinel-value");
    expect(serialised).not.toContain("RA synthetic answer");

    const rootUnknown = await route.POST(postRequest({ ...validEntryBody(), extra: "ra726-sentinel-value" }));
    expect(rootUnknown.status).toBe(400);
    expect(JSON.stringify(await errorBody(rootUnknown))).not.toContain("ra726-sentinel-value");

    const badMethod = await route.POST(postRequest({
      ...validEntryBody(), noticeGiven: { method: "carrier_pigeon", date: "2026-11-09" },
    }));
    expect(badMethod.status).toBe(400);
    expect((await errorBody(badMethod)).error.details?.fields).toContain("noticeGiven.method");

    const badNoticeDate = await route.POST(postRequest({
      ...validEntryBody(), noticeGiven: { method: "read_aloud", date: "2999-12-31" },
    }));
    expect(badNoticeDate.status).toBe(400);
    expect((await errorBody(badNoticeDate)).error.details?.fields).toContain("noticeGiven.date");

    const noticeUnknown = await route.POST(postRequest({
      ...validEntryBody(), noticeGiven: { method: "read_aloud", date: "2026-11-09", extra: "ra726-sentinel-value" },
    }));
    expect(noticeUnknown.status).toBe(400);
    const noticeUnknownBody = await errorBody(noticeUnknown);
    expect(noticeUnknownBody.error.details?.fields).toContain("noticeGiven");
    expect(JSON.stringify(noticeUnknownBody)).not.toContain("ra726-sentinel-value");

    expect(hoisted.recordOperatorEntry).not.toHaveBeenCalled();
  });

  it("case 3: recorded is a 201 with the spec standard and no-store", async () => {
    const response = await route.POST(postRequest(validEntryBody()));

    expect(response.status).toBe(201);
    const body = await entryBody(response);
    expect(body.result).toEqual(FIXTURE_RESULT);
    expect(body.metadata.standard).toBe("EBATT-726");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("case 4: invalid_answers is the problem code, its sentence and the question ids", async () => {
    hoisted.recordOperatorEntry.mockResolvedValue({
      kind: "invalid_answers",
      problem: { code: "core_question_missing", questionIds: ["A4.05"] },
    });

    const response = await route.POST(postRequest(validEntryBody()));

    expect(response.status).toBe(400);
    const body = await errorBody(response);
    expect(body.error.details).toEqual({ code: "core_question_missing", questionIds: ["A4.05"] });
    expect(body.error.message).toBe(OPERATOR_ENTRY_MESSAGES.core_question_missing);
  });

  it("case 5: consent_text_changed is a 409 naming the active version", async () => {
    hoisted.recordOperatorEntry.mockResolvedValue({ kind: "consent_text_changed" });

    const response = await route.POST(postRequest(validEntryBody()));

    expect(response.status).toBe(409);
    expect((await errorBody(response)).error.details).toEqual({
      code: "consent_text_changed", activeVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    });
  });

  it("case 6 (A8): cohort_not_found is a 404 with no-store", async () => {
    hoisted.recordOperatorEntry.mockResolvedValue({ kind: "cohort_not_found" });

    const response = await route.POST(postRequest(validEntryBody()));

    expect(response.status).toBe(404);
    expect((await errorBody(response)).error.details?.code).toBe("cohort_not_found");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("case 7: cohort_not_invited is a 400 and cohort_closed a 409", async () => {
    hoisted.recordOperatorEntry.mockResolvedValueOnce({ kind: "cohort_not_invited" });
    const notInvited = await route.POST(postRequest(validEntryBody()));
    expect(notInvited.status).toBe(400);
    expect((await errorBody(notInvited)).error.details?.code).toBe("cohort_not_invited");

    hoisted.recordOperatorEntry.mockResolvedValueOnce({ kind: "cohort_closed" });
    const closed = await route.POST(postRequest(validEntryBody()));
    expect(closed.status).toBe(409);
    expect((await errorBody(closed)).error.details?.code).toBe("cohort_closed");
  });

  it("case 8 (A8): a recorded entry logs exactly the six audit keys, never a value", async () => {
    await route.POST(postRequest(validEntryBody()));

    expect(consoleLog).toHaveBeenCalledTimes(1);
    const line = consoleLog.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(
      ["answerCount", "event", "guideId", "operatorUserId", "requestId", "responseId"],
    );
    expect(parsed.event).toBe("interview_operator_entry_recorded");
    expect(parsed.operatorUserId).toBe(adminOperator.userId);
    expect(line).not.toContain("ra726-respondent@e2e.invalid");
    expect(line).not.toContain("RA synthetic answer");
  });

  it("case 9 (A8): a writer throw is a 500 with one error line, never a value", async () => {
    hoisted.recordOperatorEntry.mockRejectedValue(
      new Error("ra726 fixture a@e2e.invalid answer text"),
    );

    const response = await route.POST(postRequest(validEntryBody()));

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(parsed.event).toBe("interview_operator_entry_error");
    expect(parsed.errorName).toBe("Error");
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 10 (A8): a refusal logs nothing", async () => {
    hoisted.recordOperatorEntry.mockResolvedValue({ kind: "cohort_closed" });

    await route.POST(postRequest(validEntryBody()));

    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 11: the writer receives the parsed body, not the raw JSON", async () => {
    const body = validEntryBody();
    body.respondent = {
      ...(body.respondent as Record<string, unknown>),
      email: "  RA726-Respondent@E2E.Invalid  ",
    };

    await route.POST(postRequest(body));

    expect(hoisted.recordOperatorEntry).toHaveBeenCalledTimes(1);
    const [db, seen, operatorUserId] = hoisted.recordOperatorEntry.mock.calls[0] as [
      unknown, { interview: { date: string }; answers: unknown[]; respondent: { email: string } }, string,
    ];
    expect(db).toBe(DB);
    expect(operatorUserId).toBe(adminOperator.userId);
    expect(seen.interview.date).toBe("2026-11-10");
    expect(seen.answers).toHaveLength(12);
    expect(seen.respondent.email).toBe("ra726-respondent@e2e.invalid");
  });

  it("case 12 (A4): both contact refusals are 409 carrying a code and nothing else", async () => {
    for (const kind of ["contact_withdrawn", "respondent_exists"] as const) {
      hoisted.recordOperatorEntry.mockResolvedValueOnce({ kind });

      const response = await route.POST(postRequest(validEntryBody()));
      const raw = await response.text();
      const body = JSON.parse(raw) as ErrorBody;

      expect(response.status, kind).toBe(409);
      expect(body.error.details?.code).toBe(kind);
      expect(Object.keys(body.error.details ?? {})).toEqual(["code"]);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      expect(raw).not.toContain("@");
      expect(raw).not.toContain("ra726-respondent");
    }
  });

  it("case 13 (A4): a contact refusal writes no audit line and no error line", async () => {
    for (const kind of ["contact_withdrawn", "respondent_exists"] as const) {
      hoisted.recordOperatorEntry.mockResolvedValueOnce({ kind });
      const response = await route.POST(postRequest(validEntryBody()));
      expect(response.status, kind).toBe(409);
    }

    expect(consoleLog).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("T22: a recorded entry with an email sends exactly one copy after the 201 path", async () => {
    const response = await route.POST(postRequest(validEntryBody()));

    expect(response.status).toBe(201);
    expect((await entryBody(response)).result).toEqual(FIXTURE_RESULT);
    expect(hoisted.deliverInterviewCopy).toHaveBeenCalledTimes(1);
    const [db, input, sender] = hoisted.deliverInterviewCopy.mock.calls[0] as [
      unknown,
      {
        respondentId: string;
        to: string;
        content: {
          guides: { guideId: string; bankVersion: string; lines: unknown[] }[];
          fileNames: unknown[];
          noticeSections: unknown;
        };
      },
      { apiKey: string | undefined; apiBase: string | undefined; fromEmail: string | undefined },
    ];
    expect(db).toBe(DB);
    expect(input.respondentId).toBe(FIXTURE_RESULT.respondentId);
    expect(input.to).toBe("ra726-respondent@e2e.invalid");
    expect(input.content.guides).toHaveLength(1);
    expect(input.content.guides[0].guideId).toBe("A4");
    expect(input.content.guides[0].bankVersion).toBe("A4@2");
    expect(input.content.guides[0].lines).toHaveLength(A4_IDS.length);
    expect(input.content.fileNames).toEqual([]);
    expect(input.content.noticeSections)
      .toBe(INTERVIEW_CONSENT_TEXTS[INTERVIEW_LIVE_ENTRY_CONSENT_VERSION].sections);
    expect(sender.fromEmail).toBeUndefined();
  });

  it("T22b: the address is trimmed and lower-cased before the send", async () => {
    const body = validEntryBody();
    body.respondent = {
      ...(body.respondent as Record<string, unknown>),
      email: "  RA726-Respondent@E2E.Invalid  ",
    };

    const response = await route.POST(postRequest(body));

    expect(response.status).toBe(201);
    expect(hoisted.deliverInterviewCopy).toHaveBeenCalledTimes(1);
    expect((hoisted.deliverInterviewCopy.mock.calls[0][1] as { to: string }).to).toBe(
      "ra726-respondent@e2e.invalid",
    );
  });

  it("T23: a save without an email sends nothing", async () => {
    const body = validEntryBody();
    const respondent = { ...(body.respondent as Record<string, unknown>) };
    delete respondent.email;
    body.respondent = respondent;

    const response = await route.POST(postRequest(body));

    expect(response.status).toBe(201);
    expect((await entryBody(response)).result).toEqual(FIXTURE_RESULT);
    expect(hoisted.deliverInterviewCopy).not.toHaveBeenCalled();
  });

  it("T24: a copy failure never changes the 201 and logs no address or answer", async () => {
    hoisted.deliverInterviewCopy.mockRejectedValue(
      new Error("T24 ra726-respondent@e2e.invalid RA synthetic answer"),
    );

    const response = await route.POST(postRequest(validEntryBody()));

    expect(response.status).toBe(201);
    expect((await entryBody(response)).result).toEqual(FIXTURE_RESULT);
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["event", "requestId"]);
    expect(parsed.event).toBe("interview_copy_error");
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer");
  });
});

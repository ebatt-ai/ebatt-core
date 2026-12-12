/**
 * EBATT-723 Sprint 3, SPEC §5 S3 cases 1-9: `GET /api/v1/interviews/needs-survey`. The chain is
 * exercised for real except its two identity/D1 reads: `resolveSurveyAccount` and
 * `surveyOfferState` are PARTIALLY mocked (only those two exports replaced), so the real view,
 * route order, envelope and catch line are what the assertions see. `@/lib/api/tenant` is mocked
 * exactly as `src/__tests__/api/interviews-me-route.test.ts:42-45` does, so no D1 and no KV is
 * read for the host check. Fixtures are synthetic (`ra723-` ids, `e2e.invalid` addresses).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import type { SurveyAccount } from "@/lib/interviews/respondent-access";

const hoisted = vi.hoisted(() => ({
  resolveTenant: vi.fn(),
  resolveSurveyAccount: vi.fn(),
  surveyOfferState: vi.fn(),
  submitSurvey: vi.fn(),
  withdrawSurvey: vi.fn(),
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
}));

vi.mock("@/lib/interviews/respondent-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/interviews/respondent-access")>()),
  resolveSurveyAccount: hoisted.resolveSurveyAccount,
}));

vi.mock("@/lib/interviews/needs-survey", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/interviews/needs-survey")>()),
  surveyOfferState: hoisted.surveyOfferState,
  withdrawSurvey: hoisted.withdrawSurvey,
}));

vi.mock("@/lib/interviews/needs-survey-writer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/interviews/needs-survey-writer")>()),
  submitSurvey: hoisted.submitSurvey,
}));

import * as route from "@/app/api/v1/interviews/needs-survey/route";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import type { InterviewCohort } from "@/lib/interviews/types";
import type { NeedsSurveyOfferReason } from "@/lib/interviews/needs-survey-bodies";

const CF_CTX = Symbol.for("__cloudflare-context__");
const BASE = "https://ebatt.ai/api/v1/interviews/needs-survey";
const EVENT = "needs_survey_get_error";
const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };
const TENANT = { id: "pbox", domain: "kereru.example" };

const ACCOUNT: SurveyAccount = {
  audience: "user",
  userId: "ra723-u-1",
  email: "ra723-u1@e2e.invalid",
};

const COHORT: InterviewCohort = {
  id: "icoh-723",
  kind: "registration_users",
  guideId: "NS",
  name: "RA 723 synthetic users cohort",
  aiEnabled: false,
  status: "open",
  notes: null,
  createdBy: "ra723-u-1",
  createdAt: "2026-11-01 00:00:00",
  updatedAt: "2026-11-01 00:00:00",
  closedAt: null,
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { standard?: string; requestId: string };
}

interface ResultBody {
  success: true;
  result: {
    audience: string;
    offer: boolean;
    reason: string | null;
    answered: boolean;
    setVersion: string | null;
    questions: Record<string, unknown>[];
    choices: { roles: string[]; sectors: string[] } | null;
    consentText: { version: string; legalStatus: string } | null;
  };
  metadata: { standard: string; requestId: string };
}

const url = (query = "?audience=user"): string => `${BASE}${query}`;
const request = (query = "?audience=user"): NextRequest => new NextRequest(url(query));

const successBody = async (response: Response): Promise<ResultBody> =>
  (await response.json()) as ResultBody;

const errorBody = async (response: Response): Promise<ErrorBody> =>
  (await response.json()) as ErrorBody;

const offered = (): Record<string, unknown> => ({
  offer: true,
  reason: null,
  cohort: COHORT,
  respondent: null,
});

const SUBMIT_RESULT = {
  setVersion: "NS@1",
  recordedQuestionIds: ["NS.01", "NS.02", "NS.03", "NS.04", "NS.05"],
};

const WITHDRAW_RESULT = {
  withdrawnAt: "2026-11-01 00:00:00",
  deleted: {
    answers: 5, messages: 0, reviews: 0, verdicts: 0, artefactRows: 0, responses: 1, consents: 1,
  },
  artefactsPendingDeletion: 0,
  invitationWithdrawn: false,
};

const VALID_BODY = {
  consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  answers: [{ questionId: "NS.03", text: "RA synthetic answer 3" }],
};

const writeRequest = (
  method: "POST" | "DELETE" | "GET",
  init: { query?: string; body?: unknown; headers?: Record<string, string> } = {},
): NextRequest => new NextRequest(url(init.query ?? "?audience=user"), {
  method,
  body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body),
  headers: { "content-type": "application/json", ...init.headers },
});

let consoleError: MockInstance;

beforeEach(() => {
  hoisted.resolveTenant.mockReset();
  hoisted.resolveSurveyAccount.mockReset();
  hoisted.surveyOfferState.mockReset();
  hoisted.submitSurvey.mockReset();
  hoisted.withdrawSurvey.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.resolveSurveyAccount.mockResolvedValue({ kind: "account", account: ACCOUNT });
  hoisted.surveyOfferState.mockResolvedValue(offered());
  hoisted.submitSurvey.mockResolvedValue({ kind: "recorded", result: SUBMIT_RESULT });
  hoisted.withdrawSurvey.mockResolvedValue({ kind: "not_found" });
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
});

describe("GET /api/v1/interviews/needs-survey (EBATT-723 Sprint 3)", () => {
  it("case 1: no D1 binding is a 503 before the host check", async () => {
    delete (globalThis as Record<symbol, unknown>)[CF_CTX];

    const response = await route.GET(request());

    expect(response.status).toBe(503);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(hoisted.resolveTenant).not.toHaveBeenCalled();
    expect(hoisted.resolveSurveyAccount).not.toHaveBeenCalled();
  });

  it("case 2: an unknown audience is 400 invalid_audience before the host check", async () => {
    hoisted.resolveTenant.mockResolvedValue(TENANT);

    const response = await route.GET(request("?audience=admin"));

    expect(response.status).toBe(400);
    const body = await errorBody(response);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.details).toMatchObject({ code: "invalid_audience" });
    expect(hoisted.resolveTenant).not.toHaveBeenCalled();
    expect(hoisted.resolveSurveyAccount).not.toHaveBeenCalled();
  });

  it("case 3: a tenant host answers 200 with offer false and reason off_home_site", async () => {
    hoisted.resolveTenant.mockResolvedValue(TENANT);

    const response = await route.GET(request());

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result).toMatchObject({
      offer: false,
      reason: "off_home_site",
      questions: [],
      choices: null,
      consentText: null,
      setVersion: null,
      answered: false,
    });
    expect(body.metadata.standard).toBe("EBATT-723");
    expect(hoisted.resolveSurveyAccount).not.toHaveBeenCalled();
    expect(hoisted.surveyOfferState).not.toHaveBeenCalled();
  });

  it("case 4: a signed-out account and a user API key are 401 with their own code", async () => {
    hoisted.resolveSurveyAccount.mockResolvedValue({
      kind: "refused",
      status: 401,
      code: "signed_out",
      message: "Not signed in",
    });
    const signedOut = await route.GET(request());
    expect(signedOut.status).toBe(401);
    const signedOutBody = await errorBody(signedOut);
    expect(signedOutBody.error.type).toBe("authentication_error");
    expect(signedOutBody.error.message).toBe("Not signed in");
    expect(signedOutBody.error.details).toMatchObject({ code: "signed_out" });

    hoisted.resolveSurveyAccount.mockResolvedValue({
      kind: "refused",
      status: 401,
      code: "session_required",
      message: "The survey accepts a signed-in session only",
    });
    const apiKey = await route.GET(request());
    expect(apiKey.status).toBe(401);
    const apiKeyBody = await errorBody(apiKey);
    expect(apiKeyBody.error.type).toBe("authentication_error");
    expect(apiKeyBody.error.details).toMatchObject({ code: "session_required" });
    expect(hoisted.surveyOfferState).not.toHaveBeenCalled();
  });

  it("case 5: an offer carries the NS@1 questions, the choices and the approved consent text", async () => {
    const response = await route.GET(request());

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result.offer).toBe(true);
    expect(body.result.reason).toBeNull();
    expect(body.result.audience).toBe("user");
    expect(body.result.setVersion).toBe("NS@1");
    expect(body.result.answered).toBe(false);
    expect(body.result.questions).toHaveLength(5);
    expect(body.result.questions.map((question) => question.id)).toEqual([
      "NS.01", "NS.02", "NS.03", "NS.04", "NS.05",
    ]);
    expect(body.result.questions.map((question) => question.order)).toEqual([1, 2, 3, 4, 5]);
    for (const question of body.result.questions) {
      expect(Object.keys(question).sort()).toEqual(["answerKind", "id", "order", "rev", "text"]);
    }
    expect(body.result.questions.map((question) => question.answerKind)).toEqual([
      "role", "sectors", "text", "text", "text",
    ]);
    expect(body.result.choices?.roles).toHaveLength(8);
    expect(body.result.choices?.roles.at(-1)).toBe("other");
    expect(body.result.choices?.sectors).toHaveLength(7);
    expect(body.result.consentText?.version).toBe(INTERVIEW_ACTIVE_CONSENT_VERSION);
    expect(body.result.consentText?.legalStatus).toBe("approved");
    expect(body.metadata.standard).toBe("EBATT-723");
  });

  it("case 6: each closed reason is 200 with an empty view", async () => {
    const reasons: NeedsSurveyOfferReason[] = [
      "invited", "do_not_recontact", "no_open_cohort", "already_answered", "withdrawn", "gate_unconfirmed",
    ];
    for (const reason of reasons) {
      hoisted.surveyOfferState.mockResolvedValue({ offer: false, reason, cohort: COHORT, respondent: null });
      const response = await route.GET(request());
      expect(response.status, reason).toBe(200);
      const body = await successBody(response);
      expect(body.result, reason).toMatchObject({
        offer: false,
        reason,
        questions: [],
        choices: null,
        consentText: null,
        setVersion: null,
      });
    }
  });

  it("case 7: answered is true only for an active survey respondent", async () => {
    hoisted.surveyOfferState.mockResolvedValue({
      offer: false,
      reason: "already_answered",
      cohort: COHORT,
      respondent: { id: "irsp-1", status: "active" },
    });
    const active = await successBody(await route.GET(request()));
    expect(active.result.answered).toBe(true);

    hoisted.surveyOfferState.mockResolvedValue({
      offer: false,
      reason: "withdrawn",
      cohort: COHORT,
      respondent: { id: "irsp-1", status: "withdrawn" },
    });
    const withdrawn = await successBody(await route.GET(request()));
    expect(withdrawn.result.answered).toBe(false);
  });

  it("case 8: the audience reaches the account resolver, and absent means user", async () => {
    hoisted.resolveSurveyAccount.mockResolvedValue({
      kind: "account",
      account: { audience: "vendor", manufacturerUserId: "ra723-v-1", email: "ra723-v1@e2e.invalid" },
    });
    hoisted.surveyOfferState.mockResolvedValue({ offer: false, reason: "no_open_cohort", cohort: null, respondent: null });
    const vendor = await successBody(await route.GET(request("?audience=vendor")));
    expect(vendor.result.audience).toBe("vendor");
    expect(hoisted.resolveSurveyAccount.mock.calls[0][2]).toBe("vendor");

    hoisted.resolveSurveyAccount.mockResolvedValue({ kind: "account", account: ACCOUNT });
    const absent = await successBody(await route.GET(request("")));
    expect(absent.result.audience).toBe("user");
    expect(hoisted.resolveSurveyAccount.mock.calls[1][2]).toBe("user");
  });

  it("case 9: a failing D1 read is a 500 and one line with exactly three keys", async () => {
    hoisted.surveyOfferState.mockRejectedValue(new Error("d1 down"));

    const response = await route.GET(request());

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(consoleError.mock.calls[0][0] as string) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(parsed.event).toBe(EVENT);
    expect(parsed.errorName).toBe("Error");
  });
});

describe("POST / DELETE /api/v1/interviews/needs-survey (EBATT-723 Sprint 4)", () => {
  it("case 12: a tenant host is 404 on POST before any account resolution", async () => {
    hoisted.resolveTenant.mockResolvedValue(TENANT);

    const response = await route.POST(writeRequest("POST", { body: VALID_BODY }));

    expect(response.status).toBe(404);
    expect(hoisted.resolveSurveyAccount).not.toHaveBeenCalled();
    expect(hoisted.submitSurvey).not.toHaveBeenCalled();
  });

  it("case 13: bad JSON and a Zod failure are 400 invalid_body", async () => {
    const badJson = await route.POST(writeRequest("POST", { body: "{" }));
    expect(badJson.status).toBe(400);
    expect((await errorBody(badJson)).error.details).toMatchObject({ code: "invalid_body" });

    const zodFailure = await route.POST(writeRequest("POST", {
      body: { consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION, answers: [] },
    }));
    expect(zodFailure.status).toBe(400);
    const body = await errorBody(zodFailure);
    expect(body.error.details).toMatchObject({ code: "invalid_body" });
    expect(Array.isArray(body.error.details?.issues)).toBe(true);
    expect(hoisted.submitSurvey).not.toHaveBeenCalled();
  });

  it("case 14: a stale consent version is 409 consent_text_changed", async () => {
    const response = await route.POST(writeRequest("POST", {
      body: { ...VALID_BODY, consentTextVersion: "consent@1" },
    }));

    expect(response.status).toBe(409);
    expect((await errorBody(response)).error.details).toMatchObject({
      code: "consent_text_changed", activeVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    });
    expect(hoisted.submitSurvey).not.toHaveBeenCalled();
  });

  it("case 15: each closed offer reason is 409 with that reason as the code", async () => {
    const reasons: NeedsSurveyOfferReason[] = [
      "invited", "do_not_recontact", "no_open_cohort", "already_answered", "withdrawn", "gate_unconfirmed",
    ];
    for (const reason of reasons) {
      hoisted.surveyOfferState.mockResolvedValue({ offer: false, reason, cohort: COHORT, respondent: null });
      const response = await route.POST(writeRequest("POST", { body: VALID_BODY }));
      expect(response.status, reason).toBe(409);
      expect((await errorBody(response)).error.details, reason).toMatchObject({ code: reason });
    }
    expect(hoisted.submitSurvey).not.toHaveBeenCalled();
  });

  it("case 16: a refused write re-reads the state and answers with the fresh reason", async () => {
    hoisted.submitSurvey.mockResolvedValue({ kind: "not_writable" });
    hoisted.surveyOfferState
      .mockResolvedValueOnce(offered())
      .mockResolvedValueOnce({ offer: false, reason: "already_answered", cohort: COHORT, respondent: null });

    const answered = await route.POST(writeRequest("POST", { body: VALID_BODY }));

    expect(answered.status).toBe(409);
    expect((await errorBody(answered)).error.details).toMatchObject({ code: "already_answered" });

    hoisted.surveyOfferState
      .mockResolvedValueOnce(offered())
      .mockResolvedValueOnce({ offer: false, reason: null, cohort: COHORT, respondent: null });

    const anonymous = await route.POST(writeRequest("POST", { body: VALID_BODY }));

    expect(anonymous.status).toBe(409);
    expect((await errorBody(anonymous)).error.details).toMatchObject({ code: "not_writable" });
  });

  it("case 17: a recorded write is 201 with the writer's result verbatim", async () => {
    const response = await route.POST(writeRequest("POST", { body: VALID_BODY }));

    expect(response.status).toBe(201);
    const body = await successBody(response);
    expect(body.result).toEqual(SUBMIT_RESULT);
    expect(body.metadata.standard).toBe("EBATT-723");
  });

  it("case 18: a tenant host is 404 on DELETE before any account resolution", async () => {
    hoisted.resolveTenant.mockResolvedValue(TENANT);

    const response = await route.DELETE(writeRequest("DELETE", { body: { confirm: true } }));

    expect(response.status).toBe(404);
    expect(hoisted.resolveSurveyAccount).not.toHaveBeenCalled();
    expect(hoisted.withdrawSurvey).not.toHaveBeenCalled();
  });

  it("case 19: DELETE with {} and with no body is 400 invalid_body", async () => {
    for (const body of [{}, undefined]) {
      const response = await route.DELETE(writeRequest("DELETE", { body }));
      expect(response.status).toBe(400);
      expect((await errorBody(response)).error.details).toMatchObject({ code: "invalid_body" });
    }
    expect(hoisted.withdrawSurvey).not.toHaveBeenCalled();
  });

  it("case 20: DELETE is 404 when nothing is active and 200 with the result otherwise", async () => {
    const missing = await route.DELETE(writeRequest("DELETE", { body: { confirm: true } }));
    expect(missing.status).toBe(404);
    expect((await errorBody(missing)).error.details).toMatchObject({ code: "survey_response_not_found" });

    hoisted.withdrawSurvey.mockResolvedValue({ kind: "withdrawn", result: WITHDRAW_RESULT });
    const withdrawn = await route.DELETE(writeRequest("DELETE", { body: { confirm: true } }));
    expect(withdrawn.status).toBe(200);
    expect((await successBody(withdrawn)).result).toEqual(WITHDRAW_RESULT);
  });

  it("case 21: the success paths log nothing", async () => {
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      hoisted.withdrawSurvey.mockResolvedValue({ kind: "withdrawn", result: WITHDRAW_RESULT });
      await route.POST(writeRequest("POST", { body: VALID_BODY }));
      await route.DELETE(writeRequest("DELETE", { body: { confirm: true } }));

      expect(consoleError).not.toHaveBeenCalled();
      expect(consoleLog).not.toHaveBeenCalled();
    } finally {
      consoleLog.mockRestore();
    }
  });

  it("case 22 (A8): a vendor write from a foreign origin is 403; no Origin and a home origin pass", async () => {
    hoisted.resolveSurveyAccount.mockResolvedValue({
      kind: "account",
      account: { audience: "vendor", manufacturerUserId: "ra723-v-1", email: "ra723-v1@e2e.invalid" },
    });
    const foreign = { origin: "https://evil.example" };

    const refusedPost = await route.POST(writeRequest("POST", {
      query: "?audience=vendor", body: VALID_BODY, headers: foreign,
    }));
    expect(refusedPost.status).toBe(403);
    const refusedBody = await errorBody(refusedPost);
    expect(refusedBody.error.type).toBe("authorization_error");
    expect(refusedBody.error.details).toMatchObject({ code: "origin_refused" });
    expect(hoisted.resolveSurveyAccount).not.toHaveBeenCalled();

    const refusedDelete = await route.DELETE(writeRequest("DELETE", {
      query: "?audience=vendor", body: { confirm: true }, headers: foreign,
    }));
    expect(refusedDelete.status).toBe(403);
    expect(hoisted.withdrawSurvey).not.toHaveBeenCalled();

    const noOrigin = await route.POST(writeRequest("POST", { query: "?audience=vendor", body: VALID_BODY }));
    expect(noOrigin.status).toBe(201);

    const homeOrigin = await route.POST(writeRequest("POST", {
      query: "?audience=vendor", body: VALID_BODY, headers: { origin: "https://ebatt.ai" },
    }));
    expect(homeOrigin.status).toBe(201);

    hoisted.withdrawSurvey.mockResolvedValue({ kind: "withdrawn", result: WITHDRAW_RESULT });
    const deleteHomeOrigin = await route.DELETE(writeRequest("DELETE", {
      query: "?audience=vendor", body: { confirm: true }, headers: { origin: "https://ebatt.ai" },
    }));
    expect(deleteHomeOrigin.status).toBe(200);

    const getForeign = await route.GET(writeRequest("GET", { query: "?audience=vendor", headers: foreign }));
    expect(getForeign.status).toBe(200);
    expect((await successBody(getForeign)).result.offer).toBe(true);
  });
});

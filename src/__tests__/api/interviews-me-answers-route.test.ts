/**
 * EBATT-713 Sprint 5 cases 7-11 and A8 (SPEC §5, plan Phase 5.8): PUT
 * /api/v1/interviews/me/answers with the respondent chain mocked. The answer writer is partially
 * mocked, so `formAnswerProblem` stays real (the field rules are the route's 400 path) while
 * `recordFormAnswer` is a spy: these cases test the route's order and its refusal mapping, not the
 * SQL write (that is `answer-writer.test.ts` and the Sprint 5 probe).
 *
 * The state fixture is built from the real bank (pinned A4@2, and A3@1 + A4@2 for A8), so the
 * `remaining`/`total` arithmetic is the bank's, not a literal this test invents. The reloaded state
 * is a second `loadRespondentState` result: the route reports THAT `remaining`, which is what the
 * next GET would return (Claim ↔ Effect).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import type {
  InterviewAnswer, InterviewConsent, InterviewRespondent, InterviewResponse,
} from "@/lib/interviews/response-types";
import type { RespondentInvitation } from "@/lib/interviews/respondent-access";
import type { RespondentState } from "@/lib/interviews/respondent-state";
import type { FormAnswerOutcome } from "@/lib/interviews/answer-writer";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  findSentInvitation: vi.fn(),
  loadRespondentState: vi.fn(),
  recordFormAnswer: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
}));

vi.mock("@/lib/interviews/respondent-access", () => ({
  findSentInvitation: hoisted.findSentInvitation,
  markInvitationOpened: vi.fn(),
}));

vi.mock("@/lib/interviews/respondent-state", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/respondent-state")>();
  return { ...actual, loadRespondentState: hoisted.loadRespondentState };
});

vi.mock("@/lib/interviews/answer-writer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/answer-writer")>();
  return { ...actual, recordFormAnswer: hoisted.recordFormAnswer };
});

import * as route from "@/app/api/v1/interviews/me/answers/route";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { pinnedSets, remainingQuestionIds } from "@/lib/interviews/progress";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/interviews/me/answers";
const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };

const invitation: RespondentInvitation = {
  id: "iinv-1",
  cohortId: "icoh-1",
  email: "invited@example.com",
  personName: "Pat Example",
  organisationName: "Example Ltd",
  channelRole: "installer",
  firstOpenedAt: null,
};

const a4Response: InterviewResponse = {
  id: "ires-4",
  respondentId: "irsp-1",
  kind: "interview",
  guideId: "A4",
  bankVersion: "A4@2",
  mode: "form",
  status: "in_progress",
  completionBasis: null,
  enteredBy: null,
  liveMeta: null,
  startedAt: "2026-03-01 00:00:00",
  completedAt: null,
  updatedAt: "2026-03-01 00:00:00",
  copyEmailStatus: null,
  copyEmailAddress: null,
  copyEmailAt: null,
};

const a3Response: InterviewResponse = {
  ...a4Response,
  id: "ires-3",
  guideId: "A3",
  bankVersion: "A3@1",
};

const respondent: InterviewRespondent = {
  id: "irsp-1",
  invitationId: "iinv-1",
  cohortId: "icoh-1",
  source: "invitation",
  userId: "u-respondent-1",
  manufacturerUserId: null,
  email: "invited@example.com",
  personName: "Pat Example",
  organisationName: "Example Ltd",
  roleTitle: "Field engineer",
  channelRole: "installer",
  country: "PT",
  sectors: ["solar_hybrid"],
  sectorOther: null,
  status: "active",
  withdrawnAt: null,
  createdAt: "2026-03-01 00:00:00",
  updatedAt: "2026-03-01 00:00:00",
};

const consent: InterviewConsent = {
  id: "icons-1",
  respondentId: "irsp-1",
  consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  modes: ["form"],
  method: "self",
  recordedBy: null,
  acceptedAt: "2026-03-01 00:00:00",
  supersededAt: null,
  noticeGivenMethod: null,
  noticeGivenAt: null,
};

const a4Pinned = pinnedSets([a4Response]);
const twoGuidePinned = pinnedSets([a3Response, a4Response]);

const answerA401: InterviewAnswer = {
  id: "ians-1",
  responseId: "ires-4",
  questionId: "A4.01",
  questionRev: 1,
  disposition: "answered",
  answerText: "RA-713 answer 01",
  structured: null,
  source: "form",
  sourceMessageSeqs: null,
  aiSummary: null,
  aiSummaryModel: null,
  createdAt: "2026-03-01 00:00:00",
  updatedAt: "2026-03-01 00:00:00",
};

/** An answering state over the given pinned responses, with `answers` recorded. */
function answeringState(
  pinned: typeof a4Pinned, answers: InterviewAnswer[] = [],
): RespondentState {
  return {
    invitation,
    respondent,
    consent,
    responses: pinned.map((entry) => (
      entry.responseId === "ires-4" ? a4Response : a3Response
    )),
    pinned,
    answers,
    stage: "answering",
    remaining: remainingQuestionIds(pinned, answers),
  };
}

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: {
    questionId: string;
    disposition: string;
    remaining: string[];
    total: number;
  };
  metadata: { standard: string };
}

const sessionContext = (email: string): Record<string, unknown> => ({
  authMethod: "session",
  userId: "u-respondent-1",
  email,
  tenantId: "ebatt",
  role: "user",
  rateLimitTier: "free",
});

const putRequest = (body: unknown): NextRequest => new NextRequest(URL_UNDER_TEST, {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const successBody = async (responseUnderTest: Response): Promise<SuccessBody> =>
  (await responseUnderTest.json()) as SuccessBody;

const errorBody = async (responseUnderTest: Response): Promise<ErrorBody> =>
  (await responseUnderTest.json()) as ErrorBody;

/** A matched caller: signed in, home site, a sent invitation and a given first state read. */
function matchedCaller(first: RespondentState): void {
  hoisted.authenticateRequest.mockReset();
  hoisted.findSentInvitation.mockReset();
  hoisted.loadRespondentState.mockReset();
  hoisted.recordFormAnswer.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: sessionContext("invited@example.com"), tenant: HOME_SITE,
  });
  hoisted.findSentInvitation.mockResolvedValue(invitation);
  hoisted.loadRespondentState.mockResolvedValue(first);
  hoisted.recordFormAnswer.mockResolvedValue({ kind: "recorded", responseIds: ["ires-4"] });
}

let consoleError: MockInstance;

beforeEach(() => {
  hoisted.resolveTenant.mockReset();
  hoisted.loadRespondentState.mockReset();
  hoisted.recordFormAnswer.mockReset();
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
});

describe("PUT /api/v1/interviews/me/answers (EBATT-713 Sprint 5)", () => {
  it("case 7: records an answer and reports the reloaded remaining list and the total", async () => {
    matchedCaller(answeringState(a4Pinned));
    hoisted.loadRespondentState
      .mockResolvedValueOnce(answeringState(a4Pinned))
      .mockResolvedValueOnce(answeringState(a4Pinned, [answerA401]));

    const responseUnderTest = await route.PUT(
      putRequest({ questionId: "A4.01", disposition: "answered", answerText: "RA-713 answer 01" }),
    );

    expect(responseUnderTest.status).toBe(200);
    const body = await successBody(responseUnderTest);
    expect(body.result.questionId).toBe("A4.01");
    expect(body.result.disposition).toBe("answered");
    expect(body.result.remaining).toHaveLength(11);
    expect(body.result.remaining).not.toContain("A4.01");
    expect(body.result.total).toBe(12);
    expect(body.metadata.standard).toBe("EBATT-713");
    expect(hoisted.recordFormAnswer).toHaveBeenCalledTimes(1);
  });

  it("case 8: a question outside the set is question_not_in_set and a bad id is invalid_body", async () => {
    matchedCaller(answeringState(a4Pinned));
    hoisted.recordFormAnswer.mockResolvedValue({ kind: "question_not_in_set" } satisfies FormAnswerOutcome);

    const outside = await route.PUT(putRequest({ questionId: "A1.01", disposition: "declined" }));
    expect(outside.status).toBe(400);
    expect((await errorBody(outside)).error.details?.code).toBe("question_not_in_set");

    hoisted.recordFormAnswer.mockClear();
    const malformed = await route.PUT(putRequest({ questionId: "A4.1", disposition: "declined" }));
    expect(malformed.status).toBe(400);
    expect((await errorBody(malformed)).error.details?.code).toBe("invalid_body");
    expect(hoisted.recordFormAnswer).not.toHaveBeenCalled();
  });

  it("case 9: a consent or complete stage refuses before the writer runs", async () => {
    const consentState: RespondentState = {
      ...answeringState(a4Pinned),
      consent: { ...consent, supersededAt: "2026-03-02 00:00:00" },
      stage: "consent",
    };
    matchedCaller(consentState);

    const consentRefused = await route.PUT(
      putRequest({ questionId: "A4.01", disposition: "declined" }),
    );
    expect(consentRefused.status).toBe(409);
    expect((await errorBody(consentRefused)).error.details?.code).toBe("consent_required");

    const completeState: RespondentState = {
      ...answeringState(a4Pinned),
      responses: [{ ...a4Response, status: "complete", completedAt: "2026-03-02 00:00:00" }],
      stage: "complete",
    };
    matchedCaller(completeState);
    const completeRefused = await route.PUT(
      putRequest({ questionId: "A4.01", disposition: "declined" }),
    );
    expect(completeRefused.status).toBe(409);
    expect((await errorBody(completeRefused)).error.details?.code).toBe("response_complete");
    expect(hoisted.recordFormAnswer).not.toHaveBeenCalled();
  });

  it("case 10: a writer that changed 0 rows is a 409 response_not_writable", async () => {
    matchedCaller(answeringState(a4Pinned));
    hoisted.recordFormAnswer.mockResolvedValue({ kind: "not_writable" } satisfies FormAnswerOutcome);

    const responseUnderTest = await route.PUT(
      putRequest({ questionId: "A4.01", disposition: "declined" }),
    );

    expect(responseUnderTest.status).toBe(409);
    expect((await errorBody(responseUnderTest)).error.details?.code).toBe("response_not_writable");
  });

  it("case 11: an empty answered text and text on a declined answer refuse before the writer", async () => {
    matchedCaller(answeringState(a4Pinned));

    const emptyText = await route.PUT(
      putRequest({ questionId: "A4.01", disposition: "answered", answerText: "" }),
    );
    expect(emptyText.status).toBe(400);
    expect((await errorBody(emptyText)).error.details?.code).toBe("answer_text_required");

    const declinedWithText = await route.PUT(
      putRequest({ questionId: "A4.02", disposition: "declined", answerText: "why not" }),
    );
    expect(declinedWithText.status).toBe(400);
    expect((await errorBody(declinedWithText)).error.details?.code).toBe("answer_not_allowed");
    expect(hoisted.recordFormAnswer).not.toHaveBeenCalled();
  });

  it("A8: a closing answer names its guide (400 without one, 200 with it, passed through)", async () => {
    matchedCaller(answeringState(twoGuidePinned));
    hoisted.loadRespondentState
      .mockResolvedValueOnce(answeringState(twoGuidePinned))
      .mockResolvedValueOnce(answeringState(twoGuidePinned, []));
    hoisted.recordFormAnswer.mockResolvedValue({ kind: "guide_required" } satisfies FormAnswerOutcome);

    const ambiguous = await route.PUT(putRequest({ questionId: "CC.01", disposition: "declined" }));
    expect(ambiguous.status).toBe(400);
    expect((await errorBody(ambiguous)).error.details?.code).toBe("guide_required");

    hoisted.recordFormAnswer.mockResolvedValue({ kind: "recorded", responseIds: ["ires-4"] });
    const scoped = await route.PUT(
      putRequest({ questionId: "CC.01", disposition: "declined", guideId: "A4" }),
    );
    expect(scoped.status).toBe(200);
    expect(hoisted.recordFormAnswer).toHaveBeenLastCalledWith(
      DB,
      twoGuidePinned,
      expect.objectContaining({ questionId: "CC.01", guideId: "A4" }),
    );
  });
});

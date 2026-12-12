/**
 * EBATT-713 Sprint 4 cases 6-9 and Sprint 5 cases 1-6, 9 (SPEC §5, plan Phases 4.4 and 5.8):
 * GET and POST /api/v1/interviews/me with the chain mocked the way
 * `respondent-route.test.ts:19-36` does. The state module is PARTIALLY mocked: only
 * `loadRespondentState` is replaced, so the real `meView` builds the GET body and the POST's 201
 * body is read back from the reloaded state (Claim ↔ Effect), not echoed from the request.
 * `startResponses` is mocked at the query module, so the POST's guides argument and the renewal's
 * `guides []` are asserted without D1.
 *
 * The state fixtures are built from the real bank (pinned A4@2 / A3@1 responses), so `total` 12 and
 * the remaining lists are the bank's arithmetic, not literals this test invents.
 *
 * The real read over D1 is cases 1-5 and the Sprint 5 probe.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import type {
  InterviewConsent, InterviewRespondent, InterviewResponse,
} from "@/lib/interviews/response-types";
import type { RespondentInvitation } from "@/lib/interviews/respondent-access";
import type { RespondentState } from "@/lib/interviews/respondent-state";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  findSentInvitation: vi.fn(),
  findWithdrawnInvitation: vi.fn(),
  markInvitationOpened: vi.fn(),
  loadRespondentState: vi.fn(),
  startResponses: vi.fn(),
  getCohort: vi.fn(),
  interviewModesOnOffer: vi.fn(),
  ensureInterviewCompletionReward: vi.fn(),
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
  findWithdrawnInvitation: hoisted.findWithdrawnInvitation,
  markInvitationOpened: hoisted.markInvitationOpened,
}));

vi.mock("@/lib/interviews/respondent-state", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/respondent-state")>();
  return { ...actual, loadRespondentState: hoisted.loadRespondentState };
});

vi.mock("@/lib/interviews/response-queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/response-queries")>();
  return { ...actual, startResponses: hoisted.startResponses };
});

// EBATT-722 Sprint 5: the route reads the cohort on both handlers, and the suite's DB is a bare
// `{ prepare: vi.fn() }` (:62). The mocked `interviewModesOnOffer` is the released-branch double —
// the real function's `false` branch is pinned by chat-access.test.ts.
vi.mock("@/lib/interviews/cohort-queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/cohort-queries")>();
  return { ...actual, getCohort: hoisted.getCohort };
});

vi.mock("@/lib/interviews/ai/chat-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/ai/chat-access")>();
  return { ...actual, interviewModesOnOffer: hoisted.interviewModesOnOffer };
});

// EBATT-855 Sprint 2 / EBATT-BUGFIX-2781: only the reward helper is replaced; `meView` builds the
// real view. The GET now calls `ensure` (read, grant on null, read again), never the raw read.
vi.mock("@/lib/interviews/completion-reward", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/completion-reward")>();
  return { ...actual, ensureInterviewCompletionReward: hoisted.ensureInterviewCompletionReward };
});

import * as route from "@/app/api/v1/interviews/me/route";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { pinnedSets, remainingQuestionIds } from "@/lib/interviews/progress";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/interviews/me";
const EVENT = "interview_me_get_error";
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

const response: InterviewResponse = {
  id: "ires-1",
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

const pinned = pinnedSets([response]);
const state: RespondentState = {
  invitation,
  respondent,
  consent,
  responses: [response],
  pinned,
  answers: [],
  stage: "answering",
  remaining: remainingQuestionIds(pinned, []),
};

/** A pre-start state: no respondent, no consent, no response. */
const freshState: RespondentState = {
  invitation,
  respondent: null,
  consent: null,
  responses: [],
  pinned: [],
  answers: [],
  stage: "consent",
  remaining: [],
};

/** A finished interview: the stage, the completed response and the recorded date (EBATT-855 T13). */
const completedState: RespondentState = {
  ...state,
  responses: [{ ...response, status: "complete", completedAt: "2026-03-02 00:00:00" }],
  stage: "complete",
};

/** The reload after a start: the guides D1 stored are what the route must report (A5). */
function reloadedState(responses: InterviewResponse[]): RespondentState {
  const reloadedPinned = pinnedSets(responses);
  return {
    invitation,
    respondent,
    consent,
    responses,
    pinned: reloadedPinned,
    answers: [],
    stage: "answering",
    remaining: remainingQuestionIds(reloadedPinned, []),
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
    stage: string;
    modesOnOffer?: string[];
    guides: { guideId: string; bankVersion: string }[];
    progress: { total: number; remaining: string[] };
    completionRewardCredits?: number | null;
  };
  metadata: { standard: string; requestId: string };
}

const sessionContext = (email: string): Record<string, unknown> => ({
  authMethod: "session",
  userId: "u-respondent-1",
  email,
  tenantId: "ebatt",
  role: "user",
  rateLimitTier: "free",
});

const signedIn = (context: Record<string, unknown>): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context, tenant: HOME_SITE });
};

const request = (): NextRequest => new NextRequest(URL_UNDER_TEST);

const postRequest = (body: unknown): NextRequest => new NextRequest(URL_UNDER_TEST, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const successBody = async (responseUnderTest: Response): Promise<SuccessBody> =>
  (await responseUnderTest.json()) as SuccessBody;

const errorBody = async (responseUnderTest: Response): Promise<ErrorBody> =>
  (await responseUnderTest.json()) as ErrorBody;

const START_BODY = {
  consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  modes: ["form"],
  sectors: ["solar_hybrid"],
};

/** The cohort read's fixture; `aiEnabled: false` is the production default (A3). */
const COHORT = { id: "icoh-1", aiEnabled: false } as const;

/** The released-branch double for `interviewModesOnOffer`: the route's wiring, not the constant. */
function releaseModesMock(): void {
  hoisted.interviewModesOnOffer.mockImplementation(
    (aiEnabled: boolean) => (aiEnabled ? ["form", "upload", "ai"] : ["form", "upload"]),
  );
}

/** Resets both cohort spies to the disabled-cohort default and the released-branch double. */
function resetCohortMocks(): void {
  hoisted.getCohort.mockReset();
  hoisted.interviewModesOnOffer.mockReset();
  hoisted.getCohort.mockResolvedValue({ ...COHORT });
  releaseModesMock();
}

/** A matched caller: signed in, home site, a sent invitation and the fixture state. */
function matchedCaller(): void {
  hoisted.authenticateRequest.mockReset();
  hoisted.findSentInvitation.mockReset();
  hoisted.findWithdrawnInvitation.mockReset();
  hoisted.findWithdrawnInvitation.mockResolvedValue(null);
  hoisted.markInvitationOpened.mockReset();
  hoisted.loadRespondentState.mockReset();
  hoisted.startResponses.mockReset();
  hoisted.ensureInterviewCompletionReward.mockReset();
  hoisted.ensureInterviewCompletionReward.mockResolvedValue(null);
  resetCohortMocks();
  signedIn(sessionContext("invited@example.com"));
  hoisted.findSentInvitation.mockResolvedValue(invitation);
  hoisted.markInvitationOpened.mockResolvedValue(undefined);
  hoisted.loadRespondentState.mockResolvedValue(state);
  hoisted.startResponses.mockResolvedValue(undefined);
}

let consoleError: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.findSentInvitation.mockReset();
  hoisted.findWithdrawnInvitation.mockReset();
  hoisted.findWithdrawnInvitation.mockResolvedValue(null);
  hoisted.markInvitationOpened.mockReset();
  hoisted.loadRespondentState.mockReset();
  hoisted.startResponses.mockReset();
  hoisted.ensureInterviewCompletionReward.mockReset();
  hoisted.ensureInterviewCompletionReward.mockResolvedValue(null);
  resetCohortMocks();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
});

describe("GET /api/v1/interviews/me (EBATT-713 Sprint 4)", () => {
  it("case 6: answers 200 through the real meView, stamping the invitation before the read", async () => {
    matchedCaller();

    const responseUnderTest = await route.GET(request());

    expect(responseUnderTest.status).toBe(200);
    expect(hoisted.markInvitationOpened).toHaveBeenCalledTimes(1);
    expect(hoisted.markInvitationOpened).toHaveBeenCalledWith(DB, "iinv-1");
    expect(hoisted.markInvitationOpened.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.loadRespondentState.mock.invocationCallOrder[0],
    );

    const body = await successBody(responseUnderTest);
    expect(body.success).toBe(true);
    expect(body.result.stage).toBe("answering");
    expect(body.result.progress.total).toBe(12);
    expect(body.result.progress.remaining).toHaveLength(12);
    expect(body.result.guides[0].guideId).toBe("A4");
    expect(body.result.guides[0].bankVersion).toBe("A4@2");
    expect(body.metadata.standard).toBe("EBATT-713");
  });

  it("case 7: passes a 401 and a 404 through without reading or stamping anything", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false,
      error: "Not signed in",
      status: 401,
    });

    const unauthenticated = await route.GET(request());
    expect(unauthenticated.status).toBe(401);
    expect((await errorBody(unauthenticated)).error.message).toBe("Not signed in");
    expect(hoisted.markInvitationOpened).not.toHaveBeenCalled();
    expect(hoisted.loadRespondentState).not.toHaveBeenCalled();

    matchedCaller();
    hoisted.findSentInvitation.mockResolvedValue(null);
    const uninvited = await route.GET(request());
    expect(uninvited.status).toBe(404);
    const body = await errorBody(uninvited);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.details).toMatchObject({
      code: "invitation_not_found",
      signedInAs: "invited@example.com",
    });
    expect(hoisted.markInvitationOpened).not.toHaveBeenCalled();
    expect(hoisted.loadRespondentState).not.toHaveBeenCalled();
  });

  it("case 8: a failing state read is a 500 and one error line with no interview data", async () => {
    matchedCaller();
    hoisted.loadRespondentState.mockRejectedValue(new Error("store unavailable"));

    const responseUnderTest = await route.GET(request());

    expect(responseUnderTest.status).toBe(500);
    expect((await errorBody(responseUnderTest)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    expect(JSON.parse(line)).toEqual({
      event: EVENT,
      requestId: expect.any(String),
      errorName: "Error",
    });
    expect(line).not.toContain("invited@example.com");
    expect(line).not.toContain("store unavailable");
  });

  it("case 8 (EBATT-722 Sprint 5): GET /me reports the cohort's offer, one cohort read per request", async () => {
    matchedCaller();
    hoisted.getCohort.mockResolvedValue({ ...COHORT, aiEnabled: true });

    const enabled = await route.GET(request());
    expect(enabled.status).toBe(200);
    expect((await successBody(enabled)).result.modesOnOffer).toEqual(["form", "upload", "ai"]);
    expect(hoisted.getCohort).toHaveBeenCalledWith(DB, "icoh-1");

    hoisted.getCohort.mockResolvedValue({ ...COHORT });
    const disabled = await route.GET(request());
    expect((await successBody(disabled)).result.modesOnOffer).toEqual(["form", "upload"]);
    expect(hoisted.interviewModesOnOffer.mock.calls.map((call) => call[0])).toEqual([true, false]);
    expect(hoisted.getCohort).toHaveBeenCalledTimes(2);
  });

  it("case 9: the module is force-dynamic and exports both GET and POST", () => {
    expect(route.dynamic).toBe("force-dynamic");
    expect("GET" in route).toBe(true);
    expect("POST" in route).toBe(true);
  });

  it("EBATT-855 T13: a complete GET ensures the reward once and reports it", async () => {
    matchedCaller();
    hoisted.loadRespondentState.mockResolvedValue(completedState);
    hoisted.ensureInterviewCompletionReward.mockResolvedValue(3);

    const responseUnderTest = await route.GET(request());

    expect(responseUnderTest.status).toBe(200);
    expect(hoisted.ensureInterviewCompletionReward).toHaveBeenCalledTimes(1);
    expect(hoisted.ensureInterviewCompletionReward).toHaveBeenCalledWith({
      db: DB,
      userId: "u-respondent-1",
      respondentId: "irsp-1",
      requestId: expect.any(String),
    });
    expect((await successBody(responseUnderTest)).result.completionRewardCredits).toBe(3);
  });

  it("EBATT-855 T14: an answering GET reports null and never ensures the reward", async () => {
    matchedCaller();

    const responseUnderTest = await route.GET(request());

    expect(responseUnderTest.status).toBe(200);
    expect(hoisted.ensureInterviewCompletionReward).not.toHaveBeenCalled();
    expect((await successBody(responseUnderTest)).result.completionRewardCredits).toBeNull();
  });

  it("EBATT-BUGFIX-2781: a thrown retry still answers 200 with null credits", async () => {
    matchedCaller();
    hoisted.loadRespondentState.mockResolvedValue(completedState);
    hoisted.ensureInterviewCompletionReward.mockRejectedValue(new Error("insert exploded"));

    const responseUnderTest = await route.GET(request());

    expect(responseUnderTest.status).toBe(200);
    expect(hoisted.ensureInterviewCompletionReward).toHaveBeenCalledTimes(1);
    expect((await successBody(responseUnderTest)).result.completionRewardCredits).toBeNull();
  });

  it("EBATT-BUGFIX-2781: a non-complete respondent never gets a grant", async () => {
    matchedCaller();
    hoisted.loadRespondentState.mockResolvedValue(state);

    const responseUnderTest = await route.GET(request());

    expect(responseUnderTest.status).toBe(200);
    expect(hoisted.ensureInterviewCompletionReward).not.toHaveBeenCalled();
    expect((await successBody(responseUnderTest)).result.completionRewardCredits).toBeNull();
  });
});

describe("POST /api/v1/interviews/me (EBATT-713 Sprint 5)", () => {
  it("case 1: a first start answers 201 with the guides D1 stored, not the resolved ones", async () => {
    matchedCaller();
    // The stored row is pinned to A4@1 while the current set is A4@2: the body must report the
    // pinned version D1 holds (Claim ↔ Effect). A5 refuses a DIFFERENT guide id on a first start,
    // so the reload cannot carry A3 here — the bank version is the reload-only field.
    hoisted.loadRespondentState
      .mockResolvedValueOnce(freshState)
      .mockResolvedValueOnce(reloadedState([{ ...response, bankVersion: "A4@1" }]));

    const responseUnderTest = await route.POST(postRequest(START_BODY));

    expect(responseUnderTest.status).toBe(201);
    expect(hoisted.startResponses).toHaveBeenCalledTimes(1);
    expect(hoisted.startResponses.mock.calls[0][3]).toEqual(["A4"]);
    const body = await successBody(responseUnderTest);
    expect(body.result.stage).toBe("answering");
    expect(body.result.guides).toEqual([{ guideId: "A4", bankVersion: "A4@1" }]);
    expect(body.metadata.standard).toBe("EBATT-713");
  });

  it("case 2: the form is required and every mode must be on offer, before any write", async () => {
    matchedCaller();
    hoisted.loadRespondentState.mockResolvedValue(freshState);

    const formOnly = await route.POST(postRequest({ ...START_BODY, modes: ["ai"] }));
    expect(formOnly.status).toBe(400);
    expect((await errorBody(formOnly)).error.details?.code).toBe("form_mode_required");

    for (const modes of [["form", "ai"]]) {
      const refused = await route.POST(postRequest({ ...START_BODY, modes }));
      expect(refused.status).toBe(400);
      expect((await errorBody(refused)).error.details?.code).toBe("mode_not_offered");
    }
    expect(hoisted.startResponses).not.toHaveBeenCalled();
  });

  it("case 2b (EBATT-727 Sprint 6): [\"form\", \"upload\"] is on offer and starts with 201", async () => {
    matchedCaller();
    hoisted.loadRespondentState
      .mockResolvedValueOnce(freshState)
      .mockResolvedValueOnce(reloadedState([response]));

    const responseUnderTest = await route.POST(
      postRequest({ ...START_BODY, modes: ["form", "upload"] }),
    );

    expect(responseUnderTest.status).toBe(201);
    expect(hoisted.startResponses).toHaveBeenCalledTimes(1);
    expect(hoisted.startResponses.mock.calls[0][2]).toEqual(["form", "upload"]);
  });

  it("case 3: a stale consent text version is a 409 naming the active one", async () => {
    matchedCaller();

    const responseUnderTest = await route.POST(
      postRequest({ ...START_BODY, consentTextVersion: "consent@0" }),
    );

    expect(responseUnderTest.status).toBe(409);
    const body = await errorBody(responseUnderTest);
    expect(body.error.details).toMatchObject({
      code: "consent_text_changed", activeVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    });
    expect(hoisted.startResponses).not.toHaveBeenCalled();
  });

  it("case 4: no sector is a 400, an unknown key and malformed JSON are invalid_body", async () => {
    matchedCaller();

    const noSector = await route.POST(postRequest({ ...START_BODY, sectors: [] }));
    expect(noSector.status).toBe(400);
    expect((await errorBody(noSector)).error.details?.code).toBe("sector_required");

    const unknownKey = await route.POST(postRequest({ ...START_BODY, unexpected: true }));
    expect(unknownKey.status).toBe(400);
    expect((await errorBody(unknownKey)).error.details?.code).toBe("invalid_body");

    const malformed = await route.POST(postRequest("{not json"));
    expect(malformed.status).toBe(400);
    expect((await errorBody(malformed)).error.details?.code).toBe("invalid_body");
    expect(hoisted.startResponses).not.toHaveBeenCalled();
  });

  it("case 5: an answering or complete interview refuses the start without writing", async () => {
    matchedCaller();

    hoisted.loadRespondentState.mockResolvedValue(state);
    const started = await route.POST(postRequest(START_BODY));
    expect(started.status).toBe(409);
    expect((await errorBody(started)).error.details?.code).toBe("already_started");

    const completed = {
      ...state,
      responses: [{ ...response, status: "complete" as const, completedAt: "2026-03-02 00:00:00" }],
      stage: "complete" as const,
    };
    hoisted.loadRespondentState.mockResolvedValue(completed);
    const finished = await route.POST(postRequest(START_BODY));
    expect(finished.status).toBe(409);
    expect((await errorBody(finished)).error.details?.code).toBe("response_complete");
    expect(hoisted.startResponses).not.toHaveBeenCalled();
  });

  it("case 6: a renewal starts with guides [] and moves no pinned set", async () => {
    matchedCaller();
    const renewalPre = { ...state, stage: "consent" as const };
    hoisted.loadRespondentState
      .mockResolvedValueOnce(renewalPre)
      .mockResolvedValueOnce(reloadedState([response]));

    const responseUnderTest = await route.POST(postRequest(START_BODY));

    expect(responseUnderTest.status).toBe(201);
    expect(hoisted.startResponses).toHaveBeenCalledTimes(1);
    expect(hoisted.startResponses.mock.calls[0][3]).toEqual([]);
    const body = await successBody(responseUnderTest);
    expect(body.result.guides).toEqual([{ guideId: "A4", bankVersion: "A4@2" }]);
  });

  // A6(a): the reload after the start batch shows no live consent — the invitation was revoked or
  // withdrawn in between. The write happened; the route must still answer the chain's 404.
  it("A6(a): a post-batch lapsed consent is a 404 with the caller's signed-in address", async () => {
    matchedCaller();
    hoisted.loadRespondentState
      .mockResolvedValueOnce(freshState)
      .mockResolvedValueOnce({
        ...freshState, consent: { ...consent, supersededAt: "2026-03-05 05:06:07" },
      });

    const responseUnderTest = await route.POST(postRequest(START_BODY));

    expect(responseUnderTest.status).toBe(404);
    expect((await errorBody(responseUnderTest)).error.details).toEqual({
      code: "invitation_not_found",
      signedInAs: "invited@example.com",
    });
    expect(hoisted.startResponses).toHaveBeenCalledTimes(1);
  });

  it("case 9 (EBATT-722 Sprint 5): POST /me accepts only a mode the cohort offers", async () => {
    matchedCaller();
    hoisted.getCohort.mockResolvedValue({ ...COHORT, aiEnabled: true });
    hoisted.loadRespondentState
      .mockResolvedValueOnce(freshState)
      .mockResolvedValueOnce(reloadedState([response]));

    const accepted = await route.POST(postRequest({ ...START_BODY, modes: ["form", "ai"] }));
    expect(accepted.status).toBe(201);
    expect(hoisted.startResponses).toHaveBeenCalledTimes(1);
    expect(hoisted.interviewModesOnOffer).toHaveBeenCalledWith(true);

    hoisted.startResponses.mockClear();
    hoisted.getCohort.mockResolvedValue({ ...COHORT });
    const refused = await route.POST(postRequest({ ...START_BODY, modes: ["form", "ai"] }));
    expect(refused.status).toBe(400);
    expect((await errorBody(refused)).error.details).toEqual({
      code: "mode_not_offered", modes: ["ai"], offered: ["form", "upload"],
    });
    expect(hoisted.startResponses).not.toHaveBeenCalled();
    expect(hoisted.interviewModesOnOffer).toHaveBeenCalledWith(false);
  });

  // A6(b): a first start whose reloaded guides differ from the resolved ones is a 409 naming the
  // guides D1 stored. The write happened; A5 compares the stored set, never the resolved one.
  it("A6(b): a first start whose stored guides differ is a 409 already_started", async () => {
    matchedCaller();
    hoisted.loadRespondentState
      .mockResolvedValueOnce(freshState)
      .mockResolvedValueOnce(reloadedState([{ ...response, guideId: "A3", bankVersion: "A3@1" }]));

    const responseUnderTest = await route.POST(postRequest(START_BODY));

    expect(responseUnderTest.status).toBe(409);
    expect((await errorBody(responseUnderTest)).error.details).toEqual({
      code: "already_started",
      guides: ["A3"],
    });
    expect(hoisted.startResponses).toHaveBeenCalledTimes(1);
  });
});

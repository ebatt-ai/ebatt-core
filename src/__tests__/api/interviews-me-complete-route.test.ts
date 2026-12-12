/**
 * EBATT-713 Sprint 5 cases 12-14 and A6 (SPEC §5, plan Phase 5.8): POST
 * /api/v1/interviews/me/complete with the respondent chain mocked and the completion query a spy.
 * These cases test the route's order — readiness before any write — and A6's rule that a 0-row
 * UPDATE is a 409, never a 200.
 *
 * The readiness and reloaded states are built from the real bank (pinned A4@2), so the
 * `details.remaining` list and the guide entries are the bank's, and `stage`/`completedAt` are read
 * from the RELOADED view (Claim ↔ Effect), never hard-coded by the route.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import type {
  InterviewConsent, InterviewRespondent, InterviewResponse,
} from "@/lib/interviews/response-types";
import type { RespondentInvitation } from "@/lib/interviews/respondent-access";
import type { RespondentState } from "@/lib/interviews/respondent-state";
import { remainingQuestionIds, pinnedSets } from "@/lib/interviews/progress";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  findSentInvitation: vi.fn(),
  loadRespondentState: vi.fn(),
  completeInProgressResponses: vi.fn(),
  listOwnArtefacts: vi.fn(),
  deliverInterviewCopy: vi.fn(),
  grantInterviewCompletionReward: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

vi.mock("@/lib/interviews/artefact-queries", () => ({
  listOwnArtefacts: hoisted.listOwnArtefacts,
}));

vi.mock("@/lib/interviews/copy-email", () => ({
  deliverInterviewCopy: hoisted.deliverInterviewCopy,
}));

vi.mock("@/lib/interviews/completion-reward", () => ({
  grantInterviewCompletionReward: hoisted.grantInterviewCompletionReward,
}));

vi.mock("@/lib/interviews/respondent-access", () => ({
  findSentInvitation: hoisted.findSentInvitation,
  markInvitationOpened: vi.fn(),
}));

vi.mock("@/lib/interviews/respondent-state", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/respondent-state")>();
  return { ...actual, loadRespondentState: hoisted.loadRespondentState };
});

vi.mock("@/lib/interviews/response-queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/response-queries")>();
  return { ...actual, completeInProgressResponses: hoisted.completeInProgressResponses };
});

import * as route from "@/app/api/v1/interviews/me/complete/route";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/interviews/me/complete";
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

/** The readiness read: still answering, with the given remaining ids left. */
function answeringState(remaining: string[]): RespondentState {
  return {
    invitation,
    respondent,
    consent,
    responses: [response],
    pinned,
    answers: [],
    stage: "answering",
    remaining,
  };
}

/** The reload after completion: the responses are `complete` and the stage follows from D1. */
function completedState(): RespondentState {
  const completed: InterviewResponse = {
    ...response,
    status: "complete",
    completionBasis: "respondent_submitted",
    completedAt: "2026-03-05 10:00:00",
    updatedAt: "2026-03-05 10:00:00",
  };
  return {
    invitation,
    respondent,
    consent,
    responses: [completed],
    pinned: pinnedSets([completed]),
    answers: [],
    stage: "complete",
    remaining: remainingQuestionIds(pinnedSets([completed]), []),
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
    completedAt: string | null;
    guides: { guideId: string; bankVersion: string; status: string }[];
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

const postRequest = (): NextRequest => new NextRequest(URL_UNDER_TEST, { method: "POST" });

const successBody = async (responseUnderTest: Response): Promise<SuccessBody> =>
  (await responseUnderTest.json()) as SuccessBody;

const errorBody = async (responseUnderTest: Response): Promise<ErrorBody> =>
  (await responseUnderTest.json()) as ErrorBody;

/** A matched caller: signed in, home site, a sent invitation and a given readiness state. */
function matchedCaller(first: RespondentState): void {
  hoisted.authenticateRequest.mockReset();
  hoisted.findSentInvitation.mockReset();
  hoisted.loadRespondentState.mockReset();
  hoisted.completeInProgressResponses.mockReset();
  hoisted.listOwnArtefacts.mockReset();
  hoisted.deliverInterviewCopy.mockReset();
  hoisted.grantInterviewCompletionReward.mockReset();
  hoisted.grantInterviewCompletionReward.mockResolvedValue({ granted: true, failed: false });
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.resolveTenantById.mockResolvedValue({ fromEmail: "eBatt.ai <reports@ebatt.ai>" });
  hoisted.listOwnArtefacts.mockResolvedValue([]);
  hoisted.deliverInterviewCopy.mockResolvedValue("sent");
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: sessionContext("invited@example.com"), tenant: HOME_SITE,
  });
  hoisted.findSentInvitation.mockResolvedValue(invitation);
  hoisted.loadRespondentState.mockResolvedValue(first);
  hoisted.completeInProgressResponses.mockResolvedValue(1);
}

let consoleError: MockInstance;

beforeEach(() => {
  hoisted.resolveTenant.mockReset();
  hoisted.loadRespondentState.mockReset();
  hoisted.completeInProgressResponses.mockReset();
  hoisted.listOwnArtefacts.mockReset();
  hoisted.deliverInterviewCopy.mockReset();
  hoisted.grantInterviewCompletionReward.mockReset();
  hoisted.grantInterviewCompletionReward.mockResolvedValue({ granted: true, failed: false });
  hoisted.resolveTenantById.mockResolvedValue({ fromEmail: "eBatt.ai <reports@ebatt.ai>" });
  hoisted.listOwnArtefacts.mockResolvedValue([]);
  hoisted.deliverInterviewCopy.mockResolvedValue("sent");
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
});

describe("POST /api/v1/interviews/me/complete (EBATT-713 Sprint 5)", () => {
  it("case 12: open questions are a 409 with the remaining list and no write", async () => {
    const remaining = remainingQuestionIds(pinned, []);
    matchedCaller(answeringState(remaining));

    const responseUnderTest = await route.POST(postRequest());

    expect(responseUnderTest.status).toBe(409);
    const body = await errorBody(responseUnderTest);
    expect(body.error.details?.code).toBe("questions_remaining");
    expect(body.error.details?.remaining).toEqual(remaining);
    expect(hoisted.completeInProgressResponses).not.toHaveBeenCalled();
  });

  it("case 13: a complete interview answers 200 with the observed stage and the reloaded guides", async () => {
    matchedCaller(answeringState([]));
    hoisted.loadRespondentState
      .mockResolvedValueOnce(answeringState([]))
      .mockResolvedValueOnce(completedState());

    const responseUnderTest = await route.POST(postRequest());

    expect(responseUnderTest.status).toBe(200);
    const body = await successBody(responseUnderTest);
    expect(body.result.stage).toBe("complete");
    expect(body.result.completedAt).toBe("2026-03-05 10:00:00");
    expect(body.result.guides).toEqual([
      { guideId: "A4", bankVersion: "A4@2", status: "complete" },
    ]);
    expect(body.metadata.standard).toBe("EBATT-713");
    expect(hoisted.completeInProgressResponses).toHaveBeenCalledWith(DB, "irsp-1");
  });

  it("case 14: a complete or consent stage refuses before the write", async () => {
    matchedCaller(completedState());
    const finished = await route.POST(postRequest());
    expect(finished.status).toBe(409);
    expect((await errorBody(finished)).error.details?.code).toBe("response_complete");

    const consentOnly: RespondentState = {
      invitation,
      respondent: null,
      consent: null,
      responses: [],
      pinned: [],
      answers: [],
      stage: "consent",
      remaining: [],
    };
    matchedCaller(consentOnly);
    const notStarted = await route.POST(postRequest());
    expect(notStarted.status).toBe(409);
    expect((await errorBody(notStarted)).error.details?.code).toBe("consent_required");
    expect(hoisted.completeInProgressResponses).not.toHaveBeenCalled();
  });

  it("A6: a completion UPDATE that changed 0 rows is a 409, never a 200", async () => {
    matchedCaller(answeringState([]));
    hoisted.completeInProgressResponses.mockResolvedValue(0);

    const responseUnderTest = await route.POST(postRequest());

    expect(responseUnderTest.status).toBe(409);
    expect((await errorBody(responseUnderTest)).error.details?.code).toBe("response_not_writable");
  });
});

describe("EBATT-851 Sprint 2 — the copy is sent on submit (T11-T13)", () => {
  it("T11: a successful complete delivers one copy to the invitation address", async () => {
    matchedCaller(answeringState([]));
    hoisted.loadRespondentState
      .mockResolvedValueOnce(answeringState([]))
      .mockResolvedValueOnce(completedState());
    hoisted.listOwnArtefacts.mockResolvedValue([
      { id: "iart-1", fileName: "roof-plan.pdf", status: "stored" },
      { id: "iart-2", fileName: "pending.pdf", status: "pending" },
    ]);

    const responseUnderTest = await route.POST(postRequest());

    expect(responseUnderTest.status).toBe(200);
    expect(hoisted.listOwnArtefacts).toHaveBeenCalledWith(DB, "irsp-1");
    expect(hoisted.deliverInterviewCopy).toHaveBeenCalledTimes(1);
    const [dbArg, input, sender] = hoisted.deliverInterviewCopy.mock.calls[0];
    expect(dbArg).toBe(DB);
    expect(input).toMatchObject({ respondentId: "irsp-1", to: "invited@example.com" });
    expect(input.content.fileNames).toEqual(["roof-plan.pdf"]);
    expect(input.content.guides.map((guide: { guideId: string }) => guide.guideId)).toEqual(["A4"]);
    expect(sender).toMatchObject({ fromEmail: "eBatt.ai <reports@ebatt.ai>" });
  });

  it("T12: a failed delivery still answers 200", async () => {
    matchedCaller(answeringState([]));
    hoisted.loadRespondentState
      .mockResolvedValueOnce(answeringState([]))
      .mockResolvedValueOnce(completedState());
    hoisted.deliverInterviewCopy.mockResolvedValueOnce("failed");

    const responseUnderTest = await route.POST(postRequest());

    expect(responseUnderTest.status).toBe(200);
    expect(hoisted.deliverInterviewCopy).toHaveBeenCalledTimes(1);
    expect((await successBody(responseUnderTest)).result.stage).toBe("complete");
  });

  it("T12: a delivery that throws is swallowed, answers 200, and logs neither address nor answers", async () => {
    matchedCaller(answeringState([]));
    hoisted.loadRespondentState
      .mockResolvedValueOnce(answeringState([]))
      .mockResolvedValueOnce(completedState());
    hoisted.deliverInterviewCopy.mockRejectedValueOnce(new Error("resend exploded"));

    const responseUnderTest = await route.POST(postRequest());

    expect(responseUnderTest.status).toBe(200);
    const logged = consoleError.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("interview_copy_error");
    expect(logged).toContain("requestId");
    expect(logged).not.toContain("invited@example.com");
  });

  it("T13: a repeated POST is 409 response_complete and sends nothing", async () => {
    matchedCaller(answeringState([]));
    hoisted.loadRespondentState
      .mockResolvedValueOnce(answeringState([]))
      .mockResolvedValueOnce(completedState())
      .mockResolvedValueOnce(completedState());

    const first = await route.POST(postRequest());
    expect(first.status).toBe(200);
    expect(hoisted.deliverInterviewCopy).toHaveBeenCalledTimes(1);
    hoisted.deliverInterviewCopy.mockClear();

    const second = await route.POST(postRequest());

    expect(second.status).toBe(409);
    expect((await errorBody(second)).error.details?.code).toBe("response_complete");
    expect(hoisted.deliverInterviewCopy).not.toHaveBeenCalled();
  });
});

describe("EBATT-855 Sprint 1 — the completion reward grant (T5-T7)", () => {
  it("T5: a 200 calls the grant once with the caller's user, respondent and request", async () => {
    matchedCaller(answeringState([]));
    hoisted.loadRespondentState
      .mockResolvedValueOnce(answeringState([]))
      .mockResolvedValueOnce(completedState());

    const responseUnderTest = await route.POST(postRequest());

    expect(responseUnderTest.status).toBe(200);
    expect(hoisted.grantInterviewCompletionReward).toHaveBeenCalledTimes(1);
    expect(hoisted.grantInterviewCompletionReward).toHaveBeenCalledWith({
      db: DB,
      userId: "u-respondent-1",
      respondentId: "irsp-1",
      requestId: expect.any(String),
    });
  });

  it("T6: every refusal returns before the grant", async () => {
    // questions_remaining
    matchedCaller(answeringState(remainingQuestionIds(pinned, [])));
    expect((await route.POST(postRequest())).status).toBe(409);
    expect(hoisted.grantInterviewCompletionReward).not.toHaveBeenCalled();

    // response_complete
    matchedCaller(completedState());
    expect((await route.POST(postRequest())).status).toBe(409);
    expect(hoisted.grantInterviewCompletionReward).not.toHaveBeenCalled();

    // consent_required
    const consentOnly: RespondentState = {
      invitation,
      respondent: null,
      consent: null,
      responses: [],
      pinned: [],
      answers: [],
      stage: "consent",
      remaining: [],
    };
    matchedCaller(consentOnly);
    expect((await route.POST(postRequest())).status).toBe(409);
    expect(hoisted.grantInterviewCompletionReward).not.toHaveBeenCalled();

    // the 0-row response_not_writable
    matchedCaller(answeringState([]));
    hoisted.completeInProgressResponses.mockResolvedValue(0);
    const zeroRow = await route.POST(postRequest());
    expect(zeroRow.status).toBe(409);
    expect((await errorBody(zeroRow)).error.details?.code).toBe("response_not_writable");
    expect(hoisted.grantInterviewCompletionReward).not.toHaveBeenCalled();
  });

  it("T7: a failed grant still answers 200 after the completion UPDATE ran", async () => {
    matchedCaller(answeringState([]));
    hoisted.loadRespondentState
      .mockResolvedValueOnce(answeringState([]))
      .mockResolvedValueOnce(completedState());
    hoisted.grantInterviewCompletionReward.mockResolvedValueOnce({ granted: false, failed: true });

    const responseUnderTest = await route.POST(postRequest());

    expect(responseUnderTest.status).toBe(200);
    const body = await successBody(responseUnderTest);
    expect(body.result.stage).toBe("complete");
    expect(body.result.completedAt).toBe("2026-03-05 10:00:00");
    expect(hoisted.completeInProgressResponses).toHaveBeenCalledWith(DB, "irsp-1");
    expect(hoisted.grantInterviewCompletionReward).toHaveBeenCalledTimes(1);
  });
});

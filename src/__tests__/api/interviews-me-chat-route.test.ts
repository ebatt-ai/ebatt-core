/**
 * EBATT-722 Sprint 5 (SPEC §5 S5 cases 1-7, A5, A7) and EBATT-859 Sprint 2 (three bodies and the
 * scripted-turn envelope): POST /api/v1/interviews/me/chat with the respondent chain mocked the way
 * `interviews-me-withdraw-route.test.ts:1-60` does. The REAL `withRespondent` chain, the REAL
 * `chat-access` rules and the REAL `pickChatTarget` run; only the chain's dependencies, the D1
 * reads and the scripted turn are replaced.
 *
 * The point of every case is the ORDER the route promises (D5-1): a refused request writes no
 * message and records no rate hit, a typed message is stored BEFORE the keyless 503, and the model
 * is built only after the key check. `state` is built from the real bank (pinned A4@2), so
 * `remaining` is the bank's arithmetic, not a literal this test invents.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import type {
  InterviewConsent, InterviewRespondent, InterviewResponse,
} from "@/lib/interviews/response-types";
import type { RespondentInvitation } from "@/lib/interviews/respondent-access";
import type { RespondentState } from "@/lib/interviews/respondent-state";

const REPLY = {
  reply: "Question 1 of 12.\n\nFrom first call to signed quote.",
  kind: "ask",
  questionId: "A4.01",
  buttons: ["declined", "not_applicable"],
} as const;

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  findSentInvitation: vi.fn(),
  findWithdrawnInvitation: vi.fn(),
  markInvitationOpened: vi.fn(),
  loadRespondentState: vi.fn(),
  getCohort: vi.fn(),
  checkTurnRate: vi.fn(),
  recordTurn: vi.fn(),
  markResponseAiMode: vi.fn(),
  countRespondentTurns: vi.fn(),
  transcriptChars: vi.fn(),
  appendTypedMessage: vi.fn(),
  runChatTurn: vi.fn(),
  createAnthropic: vi.fn(),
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

vi.mock("@/lib/interviews/cohort-queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/cohort-queries")>();
  return { ...actual, getCohort: hoisted.getCohort };
});

vi.mock("@/lib/interviews/response-queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/response-queries")>();
  return { ...actual, markResponseAiMode: hoisted.markResponseAiMode };
});

vi.mock("@/lib/interviews/ai/limits", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/ai/limits")>();
  return { ...actual, checkTurnRate: hoisted.checkTurnRate, recordTurn: hoisted.recordTurn };
});

vi.mock("@/lib/interviews/ai/transcript-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/ai/transcript-store")>();
  return {
    ...actual,
    countRespondentTurns: hoisted.countRespondentTurns,
    transcriptChars: hoisted.transcriptChars,
  };
});

vi.mock("@/lib/interviews/ai/run-turn", () => ({
  appendTypedMessage: hoisted.appendTypedMessage,
  runChatTurn: hoisted.runChatTurn,
}));

vi.mock("@ai-sdk/anthropic", () => ({ createAnthropic: hoisted.createAnthropic }));

import * as route from "@/app/api/v1/interviews/me/chat/route";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { INTERVIEWER_MODEL } from "@/lib/ai/provider";
import { pinnedSets, remainingQuestionIds } from "@/lib/interviews/progress";
import { RESPONDENT_STANDARD } from "@/lib/interviews/respondent-route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/interviews/me/chat";
const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };
const COHORT = { id: "icoh-1", aiEnabled: true };

const invitation: RespondentInvitation = {
  id: "iinv-1",
  cohortId: "icoh-1",
  email: "ra722-r1@e2e.invalid",
  personName: "RA synthetic person",
  organisationName: "RA synthetic firm",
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
  email: "ra722-r1@e2e.invalid",
  personName: "RA synthetic person",
  organisationName: "RA synthetic firm",
  roleTitle: "RA synthetic role",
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
  modes: ["form", "ai"],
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

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: unknown;
  metadata: { standard: string };
}

const errorBody = async (responseUnderTest: Response): Promise<ErrorBody> =>
  (await responseUnderTest.json()) as ErrorBody;

const details = async (responseUnderTest: Response): Promise<Record<string, unknown>> =>
  (await errorBody(responseUnderTest)).error.details ?? {};

const successBody = async (responseUnderTest: Response): Promise<SuccessBody> =>
  (await responseUnderTest.json()) as SuccessBody;

const postRequest = (body: unknown): NextRequest => new NextRequest(URL_UNDER_TEST, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const sessionContext = (email: string): Record<string, unknown> => ({
  authMethod: "session",
  userId: "u-respondent-1",
  email,
  tenantId: "ebatt",
  role: "user",
  rateLimitTier: "free",
});

/** Signed in, home site, a sent invitation, the fixture state and every collaborator's default. */
function matchedCaller(): void {
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: sessionContext("ra722-r1@e2e.invalid"), tenant: HOME_SITE,
  });
  hoisted.findSentInvitation.mockResolvedValue(invitation);
  hoisted.loadRespondentState.mockResolvedValue(state);
  hoisted.getCohort.mockResolvedValue({ ...COHORT });
  hoisted.checkTurnRate.mockReturnValue(null);
  hoisted.appendTypedMessage.mockResolvedValue({ seq: 1 });
  hoisted.markResponseAiMode.mockResolvedValue(true);
  hoisted.countRespondentTurns.mockResolvedValue(2);
  hoisted.transcriptChars.mockResolvedValue(0);
  hoisted.runChatTurn.mockResolvedValue({ kind: "reply", reply: REPLY });
}

let consoleError: MockInstance;

beforeEach(() => {
  for (const spy of Object.values(hoisted)) spy.mockReset();
  hoisted.findWithdrawnInvitation.mockResolvedValue(null);
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.markInvitationOpened.mockResolvedValue(undefined);
  hoisted.recordTurn.mockReturnValue(undefined);
  hoisted.createAnthropic.mockImplementation(
    () => (modelId: string) => ({ modelId }),
  );
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
  vi.unstubAllEnvs();
});

describe("POST /api/v1/interviews/me/chat (EBATT-722 Sprint 5 / EBATT-859 Sprint 2)", () => {
  it("case 1: every chain refusal passes through without reading state or writing", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const signedOut = await route.POST(postRequest({ text: "hello" }));
    expect(signedOut.status).toBe(401);
    expect(hoisted.loadRespondentState).not.toHaveBeenCalled();
    expect(hoisted.appendTypedMessage).not.toHaveBeenCalled();

    matchedCaller();
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: { ...sessionContext("ra722-r1@e2e.invalid"), authMethod: "api_key" },
      tenant: HOME_SITE,
    });
    const withKey = await route.POST(postRequest({ text: "hello" }));
    expect(withKey.status).toBe(401);
    expect((await details(withKey)).code).toBe("session_required");
    expect(hoisted.loadRespondentState).not.toHaveBeenCalled();
    expect(hoisted.appendTypedMessage).not.toHaveBeenCalled();

    matchedCaller();
    hoisted.authenticateRequest.mockClear();
    hoisted.loadRespondentState.mockClear();
    hoisted.appendTypedMessage.mockClear();
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    const offSite = await route.POST(postRequest({ text: "hello" }));
    expect(offSite.status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
    expect(hoisted.appendTypedMessage).not.toHaveBeenCalled();

    matchedCaller();
    hoisted.findSentInvitation.mockResolvedValue(null);
    const uninvited = await route.POST(postRequest({ text: "hello" }));
    expect(uninvited.status).toBe(404);
    expect((await details(uninvited)).code).toBe("invitation_not_found");
    expect(hoisted.loadRespondentState).not.toHaveBeenCalled();
    expect(hoisted.appendTypedMessage).not.toHaveBeenCalled();
    expect(hoisted.markResponseAiMode).not.toHaveBeenCalled();
  });

  it("case 2: complete, disabled cohort and missing consent are refusals that write nothing", async () => {
    matchedCaller();
    hoisted.loadRespondentState.mockResolvedValue({ ...state, stage: "complete" });
    const complete = await route.POST(postRequest({ text: "hello" }));
    expect(complete.status).toBe(409);
    expect((await details(complete)).code).toBe("response_complete");

    matchedCaller();
    hoisted.getCohort.mockResolvedValue({ ...COHORT, aiEnabled: false });
    const disabled = await route.POST(postRequest({ text: "hello" }));
    expect(disabled.status).toBe(403);
    expect(await details(disabled)).toMatchObject({ code: "ai_not_enabled", fallback: "form" });

    matchedCaller();
    hoisted.loadRespondentState.mockResolvedValue({
      ...state, consent: { ...consent, modes: ["form"] },
    });
    const noAi = await route.POST(postRequest({ text: "hello" }));
    expect(noAi.status).toBe(403);
    expect(await details(noAi)).toMatchObject({ code: "ai_not_consented", fallback: "form" });

    expect(hoisted.appendTypedMessage).not.toHaveBeenCalled();
    expect(hoisted.markResponseAiMode).not.toHaveBeenCalled();
    expect(hoisted.recordTurn).not.toHaveBeenCalled();
    expect(hoisted.runChatTurn).not.toHaveBeenCalled();
  });

  it("case 3: the rate window, the turn budget and A7's transcript cap write nothing", async () => {
    matchedCaller();
    hoisted.checkTurnRate.mockReturnValue({ code: "turn_rate_exceeded", retryAfterSec: 12 });
    const rate = await route.POST(postRequest({ text: "hello" }));
    expect(rate.status).toBe(429);
    expect(await details(rate)).toMatchObject({ code: "turn_rate_exceeded", retryAfterSec: 12 });

    matchedCaller();
    hoisted.countRespondentTurns.mockResolvedValue(60);
    const budget = await route.POST(postRequest({ text: "hello" }));
    expect(budget.status).toBe(429);
    expect(await details(budget)).toMatchObject({ code: "turn_budget_spent", fallback: "form" });

    matchedCaller();
    hoisted.transcriptChars.mockResolvedValue(60_000);
    const transcript = await route.POST(postRequest({ text: "hello" }));
    expect(transcript.status).toBe(429);
    expect((await details(transcript)).code).toBe("turn_budget_spent");

    expect(hoisted.appendTypedMessage).not.toHaveBeenCalled();
    expect(hoisted.markResponseAiMode).not.toHaveBeenCalled();
    expect(hoisted.recordTurn).not.toHaveBeenCalled();
    expect(hoisted.runChatTurn).not.toHaveBeenCalled();
  });

  it("case 4: every body refusal answers its own code and writes nothing", async () => {
    matchedCaller();
    const bodies: { body: unknown; code: string }[] = [
      { body: { text: "x", messages: [{ role: "user", content: "y" }] }, code: "messages_not_accepted" },
      { body: { messages: [] }, code: "messages_not_accepted" },
      { body: { text: "x", choice: "declined" }, code: "invalid_body" },
      { body: { text: "x", role: "user" }, code: "invalid_body" },
      { body: { choice: "maybe" }, code: "invalid_body" },
      { body: "{not json", code: "invalid_body" },
      { body: { text: "   " }, code: "text_required" },
      { body: { text: "x".repeat(4_001) }, code: "message_too_long" },
    ];
    for (const { body, code } of bodies) {
      const refused = await route.POST(postRequest(body));
      expect(refused.status, code).toBe(400);
      expect((await details(refused)).code).toBe(code);
    }
    const tooLong = await route.POST(postRequest({ text: "x".repeat(4_001) }));
    expect((await details(tooLong)).maxChars).toBe(4_000);
    expect(hoisted.appendTypedMessage).not.toHaveBeenCalled();
    expect(hoisted.markResponseAiMode).not.toHaveBeenCalled();
    expect(hoisted.recordTurn).not.toHaveBeenCalled();
    expect(hoisted.runChatTurn).not.toHaveBeenCalled();
  });

  it("case 5: {} opens with no model and returns the reply envelope", async () => {
    matchedCaller();

    const responseUnderTest = await route.POST(postRequest({}));

    expect(responseUnderTest.status).toBe(200);
    const body = await successBody(responseUnderTest);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(REPLY);
    expect(body.metadata.standard).toBe(RESPONDENT_STANDARD);
    expect(hoisted.runChatTurn).toHaveBeenCalledTimes(1);
    const input = hoisted.runChatTurn.mock.calls[0][0] as Record<string, unknown>;
    expect(input.body).toEqual({ type: "open" });
    expect(input.model).toBeUndefined();
    expect(input.modelId).toBeUndefined();
    expect(hoisted.createAnthropic).not.toHaveBeenCalled();
    expect(hoisted.appendTypedMessage).not.toHaveBeenCalled();
    expect(hoisted.markResponseAiMode).toHaveBeenCalledTimes(1);
    expect(hoisted.markResponseAiMode).toHaveBeenCalledWith(DB, "ires-1");
    expect(hoisted.runChatTurn.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.markResponseAiMode.mock.invocationCallOrder[0],
    );
  });

  it("case 6: each choice is a tap with no model and returns the reply envelope", async () => {
    for (const choice of ["declined", "not_applicable", "that_is_my_answer"] as const) {
      matchedCaller();
      hoisted.runChatTurn.mockClear();
      hoisted.createAnthropic.mockClear();
      hoisted.markResponseAiMode.mockClear();

      const responseUnderTest = await route.POST(postRequest({ choice }));

      expect(responseUnderTest.status, choice).toBe(200);
      expect((await successBody(responseUnderTest)).result, choice).toEqual(REPLY);
      const input = hoisted.runChatTurn.mock.calls[0][0] as Record<string, unknown>;
      expect(input.body, choice).toEqual({ type: "tap", choice });
      expect(input.model, choice).toBeUndefined();
      expect(hoisted.createAnthropic, choice).not.toHaveBeenCalled();
      expect(hoisted.appendTypedMessage, choice).not.toHaveBeenCalled();
      expect(hoisted.markResponseAiMode, choice).toHaveBeenCalledWith(DB, "ires-1");
    }
  });

  it("case 7: typed without a key appends first, then 503 ai_unavailable with its seq", async () => {
    matchedCaller();
    hoisted.runChatTurn.mockResolvedValue({ kind: "unread", seq: 1 });

    const responseUnderTest = await route.POST(postRequest({ text: " I've fitted hybrids. " }));

    expect(responseUnderTest.status).toBe(503);
    expect(await details(responseUnderTest)).toEqual({
      code: "ai_unavailable", fallback: "form", seq: 1,
    });
    expect(hoisted.appendTypedMessage).toHaveBeenCalledTimes(1);
    expect(hoisted.appendTypedMessage).toHaveBeenCalledWith(
      DB, expect.objectContaining({ responseId: "ires-1" }), " I've fitted hybrids. ",
    );
    expect(hoisted.appendTypedMessage.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.markResponseAiMode.mock.invocationCallOrder[0],
    );
    expect(hoisted.markResponseAiMode).toHaveBeenCalledWith(DB, "ires-1");
    expect(hoisted.markResponseAiMode.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.recordTurn.mock.invocationCallOrder[0],
    );
    expect(hoisted.recordTurn.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.runChatTurn.mock.invocationCallOrder[0],
    );
    const input = hoisted.runChatTurn.mock.calls[0][0] as Record<string, unknown>;
    expect(input.body).toEqual({ type: "typed", text: " I've fitted hybrids. ", seq: 1 });
    expect(input.model).toBeUndefined();
    expect(input.modelId).toBeUndefined();
    expect(hoisted.createAnthropic).not.toHaveBeenCalled();
  });

  it("case 8: typed with a key builds one model and returns the reply envelope", async () => {
    matchedCaller();
    vi.stubEnv("ANTHROPIC_API_KEY", "ra722-test-key");

    const responseUnderTest = await route.POST(postRequest({ text: "hello" }));

    expect(responseUnderTest.status).toBe(200);
    expect((await successBody(responseUnderTest)).result).toEqual(REPLY);
    expect(hoisted.createAnthropic).toHaveBeenCalledTimes(1);
    expect(hoisted.createAnthropic).toHaveBeenCalledWith({ apiKey: "ra722-test-key" });
    expect(hoisted.runChatTurn).toHaveBeenCalledTimes(1);
    const input = hoisted.runChatTurn.mock.calls[0][0] as Record<string, unknown>;
    expect(input.body).toEqual({ type: "typed", text: "hello", seq: 1 });
    expect(input.model).toEqual({ modelId: INTERVIEWER_MODEL });
    expect(input.modelId).toBe(INTERVIEWER_MODEL);
  });

  it("case 9: no_cursor is chat_closed and not_writable is response_not_writable, with no model", async () => {
    matchedCaller();
    hoisted.runChatTurn.mockResolvedValue({ kind: "no_cursor" });
    const closed = await route.POST(postRequest({}));
    expect(closed.status).toBe(409);
    expect((await details(closed)).code).toBe("chat_closed");

    matchedCaller();
    hoisted.runChatTurn.mockResolvedValue({ kind: "not_writable", reason: "guard_refused" });
    const notWritable = await route.POST(postRequest({}));
    expect(notWritable.status).toBe(409);
    expect((await details(notWritable)).code).toBe("response_not_writable");

    matchedCaller();
    hoisted.appendTypedMessage.mockResolvedValue({ kind: "no_cursor" });
    hoisted.runChatTurn.mockClear();
    const appendClosed = await route.POST(postRequest({ text: "hello" }));
    expect(appendClosed.status).toBe(409);
    expect((await details(appendClosed)).code).toBe("chat_closed");
    expect(hoisted.runChatTurn).not.toHaveBeenCalled();
    expect(hoisted.createAnthropic).not.toHaveBeenCalled();

    matchedCaller();
    hoisted.appendTypedMessage.mockResolvedValue({ kind: "not_writable" });
    hoisted.runChatTurn.mockClear();
    const appendNotWritable = await route.POST(postRequest({ text: "hello" }));
    expect(appendNotWritable.status).toBe(409);
    expect((await details(appendNotWritable)).code).toBe("response_not_writable");
    expect(hoisted.runChatTurn).not.toHaveBeenCalled();
    expect(hoisted.createAnthropic).not.toHaveBeenCalled();
  });

  it("case 10: a typed refusal and a non-reply outcome never mark the response ai", async () => {
    matchedCaller();
    hoisted.appendTypedMessage.mockResolvedValue({ kind: "no_cursor" });
    await route.POST(postRequest({ text: "hello" }));
    expect(hoisted.markResponseAiMode).not.toHaveBeenCalled();

    matchedCaller();
    hoisted.runChatTurn.mockResolvedValue({ kind: "not_writable", reason: "guard_refused" });
    await route.POST(postRequest({}));
    expect(hoisted.markResponseAiMode).not.toHaveBeenCalled();
  });
});

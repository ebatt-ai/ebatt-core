// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 2, SPEC §5 cases 6-10 as rewritten by amendment A4 (plan §21.2).
 *
 * The fetch stub is installed with `vi.stubGlobal` before `renderHook`, typed as `typeof fetch`
 * (EBATT-669: an untyped mock gives `calls: [][]` and `tsc` fails at the destructure). Every state
 * transition is awaited inside `act` or under `waitFor`, so React 19 never warns that an update
 * landed outside it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useInterview, type UseInterview } from "@/hooks/useInterview";
import {
  answerBody, type AnswerCall, type CompleteCall, type StartCall,
} from "@/lib/interviews/interview-api";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { bankSet } from "@/lib/interviews/content/question-bank";
import type { RespondentMeView } from "@/lib/interviews/respondent-state";
import type {
  RespondentAnswerBody, RespondentAnswerResult, RespondentCompleteResult,
  RespondentStartBody, RespondentStartResult,
} from "@/lib/interviews/respondent-bodies";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";
import { respondentBankView } from "@/lib/interviews/respondent-view";

interface Recorded {
  method: string;
  path: string;
  body: string | null;
}

type Handler = (record: Recorded) => Promise<Response>;

const ME_PATH = "/api/v1/interviews/me";
const recorded: Recorded[] = [];
let handler: Handler = async () => okResponse(meView());

function jsonHeaders(): Record<string, string> {
  return { "content-type": "application/json" };
}

function okResponse(result: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, result, metadata: {} }), {
    status,
    headers: jsonHeaders(),
  });
}

function failResponse(
  status: number,
  code: string,
  details: Record<string, unknown> = {},
  message = "refused",
): Response {
  return new Response(JSON.stringify({
    success: false,
    error: { message, details: { code, ...details } },
  }), { status, headers: jsonHeaders() });
}

function installFetch(): void {
  recorded.length = 0;
  const mock = vi.fn<typeof fetch>(async (input: RequestInfo | URL, init?: RequestInit) => {
    const record: Recorded = {
      method: init?.method ?? "GET",
      path: String(input),
      body: typeof init?.body === "string" ? init.body : null,
    };
    recorded.push(record);
    return handler(record);
  });
  vi.stubGlobal("fetch", mock);
}

function count(method: string): number {
  return recorded.filter((record) => record.method === method).length;
}

function meView(over: Partial<RespondentMeView> = {}): RespondentMeView {
  const set = bankSet("A4");
  if (set === null) throw new Error("the bank cannot serve A4");
  return {
    stage: "answering",
    consent: { text: activeConsentText(), accepted: null, current: true },
    modesOnOffer: ["form"],
    sectors: { options: INTERVIEW_SECTORS, picked: [], other: null },
    profile: { organisationName: null, roleTitle: null, country: null },
    guides: [{
      guideId: "A4",
      bankVersion: set.version,
      status: "in_progress",
      questions: respondentBankView(set).questions,
    }],
    answers: [],
    progress: { total: 12, remaining: [] },
    completedAt: null,
    copyEmail: null,
    completionRewardCredits: null,
    ...over,
  };
}

const START_BODY: RespondentStartBody = {
  consentTextVersion: activeConsentText().version,
  modes: ["form"],
  sectors: [],
};
const START_RESULT: RespondentStartResult = {
  stage: "answering",
  guides: [{ guideId: "A4", bankVersion: bankSet("A4")!.version }],
};
const ANSWER_BODY: RespondentAnswerBody = answerBody("A4", "A4.01", "a recorded answer");
const ANSWER_RESULT: RespondentAnswerResult = {
  questionId: "A4.01",
  disposition: "answered",
  remaining: [],
  total: 12,
};
const COMPLETE_RESULT: RespondentCompleteResult = {
  stage: "answering",
  completedAt: null,
  guides: [{ guideId: "A4", bankVersion: bankSet("A4")!.version, status: "complete" }],
};

async function renderReady(): Promise<{ current: UseInterview }> {
  const { result } = renderHook(() => useInterview());
  expect(result.current.load).toEqual({ kind: "loading" });
  await waitFor(() => expect(result.current.load.kind).toBe("ready"));
  return result;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EBATT-716 Sprint 2 — useInterview", () => {
  it("renders loading, then ready from exactly one GET /me", async () => {
    installFetch();
    const result = await renderReady();
    expect(result.current.load.kind).toBe("ready");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ method: "GET", path: ME_PATH });
  });

  it("start after a 201 reloads GET /me exactly once and returns the POST call", async () => {
    installFetch();
    handler = async (record) =>
      record.method === "GET" ? okResponse(meView()) : okResponse(START_RESULT, 201);
    const result = await renderReady();
    let call: StartCall | undefined;
    await act(async () => {
      call = await result.current.start(START_BODY);
    });
    expect(call).toMatchObject({ ok: true, status: 201 });
    expect(count("GET")).toBe(2);
    expect(count("POST")).toBe(1);
  });

  it("start after a 400 sector_required reloads nothing and returns the failure call", async () => {
    installFetch();
    handler = async (record) =>
      record.method === "GET"
        ? okResponse(meView())
        : failResponse(400, "sector_required", {}, "Pick a sector");
    const result = await renderReady();
    let call: StartCall | undefined;
    await act(async () => {
      call = await result.current.start(START_BODY);
    });
    expect(call).toMatchObject({ ok: false, status: 400, code: "sector_required" });
    expect(count("GET")).toBe(1);
  });

  it("saveAnswer after a 200 reloads once and returns the PUT call", async () => {
    installFetch();
    handler = async (record) =>
      record.method === "GET" ? okResponse(meView()) : okResponse(ANSWER_RESULT);
    const result = await renderReady();
    let call: Awaited<ReturnType<UseInterview["saveAnswer"]>> | undefined;
    await act(async () => {
      call = await result.current.saveAnswer(ANSWER_BODY);
    });
    expect(call).toMatchObject({ ok: true, status: 200 });
    expect(count("GET")).toBe(2);
    expect(count("PUT")).toBe(1);
  });

  it("saveAnswer after a 400 question_not_in_set reloads nothing", async () => {
    installFetch();
    handler = async (record) =>
      record.method === "GET"
        ? okResponse(meView())
        : failResponse(400, "question_not_in_set");
    const result = await renderReady();
    let call: Awaited<ReturnType<UseInterview["saveAnswer"]>> | undefined;
    await act(async () => {
      call = await result.current.saveAnswer(ANSWER_BODY);
    });
    expect(call).toMatchObject({ ok: false, status: 400, code: "question_not_in_set" });
    expect(count("GET")).toBe(1);
  });

  it("keeps the ready view when a reload fails with status 0, and moves to signed_out on 401", async () => {
    installFetch();
    const result = await renderReady();
    const ready = result.current.load;
    handler = async () => {
      throw new Error("offline");
    };
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.load).toBe(ready);
    handler = async () => failResponse(401, "session_required");
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.load).toEqual({ kind: "signed_out" });
  });

  it("complete reads stage from the reloaded GET, not from the POST result", async () => {
    installFetch();
    let reloads = 0;
    handler = async (record) => {
      if (record.method !== "GET") return okResponse(COMPLETE_RESULT);
      reloads += 1;
      return okResponse(reloads === 1 ? meView() : meView({
        stage: "complete",
        completedAt: "2026-11-15T01:00:00Z",
      }));
    };
    const result = await renderReady();
    await act(async () => {
      await result.current.complete();
    });
    expect(count("GET")).toBe(2);
    expect(result.current.load.kind).toBe("ready");
    if (result.current.load.kind === "ready") {
      expect(result.current.load.me.stage).toBe("complete");
      expect(result.current.load.me.completedAt).toBe("2026-11-15T01:00:00Z");
    }
  });
});

interface RefusalCase {
  name: string;
  write: "start" | "saveAnswer" | "complete";
  status: number;
  code: string;
  reloadKind: "ready" | "no_invitation";
}

const REFUSAL_CASES: readonly RefusalCase[] = [
  { name: "401 session_required via saveAnswer", write: "saveAnswer", status: 401, code: "session_required", reloadKind: "ready" },
  { name: "404 invitation_not_found via complete", write: "complete", status: 404, code: "invitation_not_found", reloadKind: "no_invitation" },
  { name: "409 already_started via start", write: "start", status: 409, code: "already_started", reloadKind: "ready" },
  { name: "409 response_complete via complete", write: "complete", status: 409, code: "response_complete", reloadKind: "ready" },
  { name: "409 consent_required via saveAnswer", write: "saveAnswer", status: 409, code: "consent_required", reloadKind: "ready" },
  { name: "409 consent_text_changed via start", write: "start", status: 409, code: "consent_text_changed", reloadKind: "ready" },
];

describe("EBATT-716 Sprint 2 — A4 refused writes reload once", () => {
  it.each(REFUSAL_CASES)("$name", async (refusal) => {
    installFetch();
    let gets = 0;
    handler = async (record) => {
      if (record.method !== "GET") return failResponse(refusal.status, refusal.code);
      gets += 1;
      if (gets > 1 && refusal.reloadKind === "no_invitation") {
        return failResponse(404, "invitation_not_found", { signedInAs: "person@example.com" });
      }
      return okResponse(meView());
    };
    const result = await renderReady();
    const write = refusal.write;
    let call: StartCall | AnswerCall | CompleteCall | undefined;
    await act(async () => {
      if (write === "start") call = await result.current.start(START_BODY);
      else if (write === "saveAnswer") call = await result.current.saveAnswer(ANSWER_BODY);
      else call = await result.current.complete();
    });
    expect(call).toMatchObject({ ok: false, status: refusal.status, code: refusal.code });
    expect(count("GET")).toBe(2);
    if (refusal.reloadKind === "no_invitation") {
      expect(result.current.load.kind).toBe("no_invitation");
    }
  });
});

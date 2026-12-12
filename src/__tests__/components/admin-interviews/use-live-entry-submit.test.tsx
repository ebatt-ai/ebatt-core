// @vitest-environment jsdom
/**
 * EBATT-731 Sprint 4 — the live-entry form's drafts and its POST (spec §4.5, plan S4B.5 cases
 * 1-13, amendments A2, A5, A6, A7).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module (the
 * use-live-entry-sources.test.tsx:18-23 shape), so every asserted request is the shipped builder's
 * output. Each call returns a hand-resolved promise: a test decides when the server answers, and
 * there are no timers. Both hooks run together, as the S5 form mounts them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import {
  LIVE_ENTRY_UNCERTAIN_TEXT,
  LIVE_ENTRY_UNCONFIRMED_TEXT,
  liveEntryOutcomeText,
  liveEntrySubmitBody,
  useLiveEntryDrafts,
  useLiveEntrySubmit,
} from "@/components/admin-interviews/useLiveEntrySubmit";
import type { LiveEntrySources } from "@/components/admin-interviews/useLiveEntrySources";
import {
  LIVE_ENTRY_CONSENT_VERSION,
  emptyLiveEntryRespondent,
  liveEntryBody,
  liveEntryRecordedText,
  liveEntryRequest,
  type GateViewConsentText,
  type LiveEntryAnswerDraft,
  type LiveEntryBank,
  type LiveEntryRespondentDraft,
  type LiveEntryResult,
  type OperatorCall,
} from "@/lib/interviews/operator-api";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

const COHORT = "icoh_t";
const GUIDE = "A4";
const TODAY = "2026-11-17";
const BANK_A4: LiveEntryBank = {
  view: "respondent",
  guideId: "A4",
  version: "A4@2",
  artefacts: null,
  contentStatus: "draft",
  questions: [
    { id: "A4.01", order: 1, rev: 1, text: "Which brands do you stock?", core: true },
    { id: "A4.02", order: 2, rev: 1, text: "How many installs a year?", core: false },
  ],
};
const CONSENT: GateViewConsentText = { version: "consent@1", legalStatus: "draft" };
const RESPONDENT: LiveEntryRespondentDraft = {
  ...emptyLiveEntryRespondent(),
  channelRole: "installer",
  sectors: ["solar_hybrid"],
  email: "  Ra731-Respondent@E2E.Invalid  ",
  date: "2026-11-01",
  medium: "phone",
  presentNames: "Ann",
  noticeGivenMethod: "read_aloud",
  noticeGivenDate: "2026-11-01",
  attested: true,
};
const ANSWERS: Record<string, LiveEntryAnswerDraft> = {
  "A4.01": { disposition: "answered", text: "  Solar  " },
  "A4.02": { disposition: "declined", text: "" },
};
const preventDefault = vi.fn();
const EVENT = { preventDefault } as unknown as React.FormEvent<HTMLFormElement>;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const pending: Deferred<OperatorCall<unknown>>[] = [];

function sourcesOf(overrides: Partial<LiveEntrySources> = {}): LiveEntrySources {
  return {
    bank: BANK_A4,
    consentText: CONSENT,
    error: null,
    reloadGate: vi.fn(),
    ...overrides,
  };
}

function result(): LiveEntryResult {
  return {
    respondentId: "r1", responseId: "s1", cohortId: COHORT, guideId: GUIDE, bankVersion: "A4@2",
    source: "operator_entry", consentMethod: "operator_attested", status: "complete", answerCount: 2,
  };
}

function created(): OperatorCall<LiveEntryResult> {
  return { ok: true, status: 201, result: result() };
}

function refused(status: number, code: string, message: string,
  details: Readonly<Record<string, unknown>> = {}): OperatorCall<LiveEntryResult> {
  return { ok: false, status, code, message, details: { code, ...details } };
}

interface Props {
  sources: LiveEntrySources;
}

function renderForm(sources: LiveEntrySources) {
  return renderHook(({ sources: current }: Props) => {
    const drafts = useLiveEntryDrafts(current.consentText?.version ?? null);
    const submit = useLiveEntrySubmit({
      cohortId: COHORT, guideId: GUIDE, today: TODAY, sources: current, drafts,
    });
    return { drafts, submit };
  }, { initialProps: { sources } });
}

type Form = ReturnType<typeof renderForm>;

function fill(view: Form, respondent: LiveEntryRespondentDraft = RESPONDENT): void {
  act(() => {
    view.result.current.drafts.setRespondent(respondent);
    view.result.current.drafts.setAnswers(ANSWERS);
  });
}

/** Start a submit without resolving its POST; returns the promise the caller can await later. */
function launch(view: Form): Promise<void> {
  let submission: Promise<void> = Promise.resolve();
  act(() => {
    submission = view.result.current.submit.submit(EVENT);
  });
  return submission;
}

async function settle(index: number, call: OperatorCall<LiveEntryResult>): Promise<void> {
  const entry = pending[index];
  await act(async () => {
    entry.resolve(call as OperatorCall<unknown>);
  });
}

beforeEach(() => {
  pending.length = 0;
  api.send.mockReset();
  api.send.mockImplementation(() => {
    const next = deferred<OperatorCall<unknown>>();
    pending.push(next);
    return next.promise;
  });
  preventDefault.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("EBATT-731 Sprint 4 — the POST's sentence", () => {
  it("case 1: a 201 is null; 0, 5xx and non-201 answers read as A6 says", () => {
    expect(liveEntryOutcomeText(created())).toBeNull();
    expect(liveEntryOutcomeText({ ok: true, status: 200, result: result() }))
      .toBe(LIVE_ENTRY_UNCONFIRMED_TEXT);
    expect(liveEntryOutcomeText(refused(0, "network", "The request failed")))
      .toBe(LIVE_ENTRY_UNCERTAIN_TEXT);
    expect(liveEntryOutcomeText(refused(503, "unavailable", "Service unavailable")))
      .toBe(LIVE_ENTRY_UNCERTAIN_TEXT);
    expect(liveEntryOutcomeText(refused(400, "core_question_missing",
      "Every core question of the guide needs a disposition", { questionIds: ["A4.05"] })))
      .toBe("Every core question of the guide needs a disposition: A4.05");
    expect(liveEntryOutcomeText(refused(409, "cohort_closed", "The cohort is closed")))
      .toBe("The cohort is closed");
  });
});

describe("EBATT-731 Sprint 4 — the drafts (A2)", () => {
  it("case 2: a different non-null consent version unticks; null and the same version keep the tick", () => {
    const view = renderForm(sourcesOf());
    expect(view.result.current.drafts.respondent.attested).toBe(false);

    act(() => {
      view.result.current.drafts.setRespondent((draft) => ({ ...draft, attested: true }));
    });
    expect(view.result.current.drafts.respondent.attested).toBe(true);

    act(() => {
      view.rerender({ sources: sourcesOf({ consentText: { version: "consent@2", legalStatus: "draft" } }) });
    });
    expect(view.result.current.drafts.respondent.attested).toBe(false);

    act(() => {
      view.result.current.drafts.setRespondent((draft) => ({ ...draft, attested: true }));
    });
    act(() => {
      view.rerender({ sources: sourcesOf({ consentText: null }) });
    });
    expect(view.result.current.drafts.respondent.attested).toBe(true);
    act(() => {
      view.rerender({ sources: sourcesOf({ consentText: { version: "consent@2", legalStatus: "draft" } }) });
    });
    expect(view.result.current.drafts.respondent.attested).toBe(true);
  });
});

describe("EBATT-731 Sprint 4 — what submit sends", () => {
  it("case 3: while either read is missing, submit sends nothing and sets no error", () => {
    const unanswered = renderForm(sourcesOf({ bank: null }));
    void launch(unanswered);
    expect(api.send).not.toHaveBeenCalled();
    expect(unanswered.result.current.submit.error).toBeNull();
    expect(unanswered.result.current.submit.busy).toBe(false);
    cleanup();

    const unconsented = renderForm(sourcesOf({ consentText: null }));
    void launch(unconsented);
    expect(api.send).not.toHaveBeenCalled();
    expect(unconsented.result.current.submit.error).toBeNull();
  });

  it("case 4: an unset channel role is the form's refusal and sends no POST", async () => {
    const view = renderForm(sourcesOf());
    fill(view, { ...RESPONDENT, channelRole: null });
    await act(async () => {
      await view.result.current.submit.submit(EVENT);
    });

    expect(api.send).not.toHaveBeenCalled();
    expect(view.result.current.submit.error).toBe("Choose the person's channel role.");
  });

  it("case 4b: C5 — an unset notice method is the form's refusal and sends no POST", async () => {
    const view = renderForm(sourcesOf());
    fill(view, { ...RESPONDENT, noticeGivenMethod: null });
    await act(async () => {
      await view.result.current.submit.submit(EVENT);
    });

    expect(api.send).not.toHaveBeenCalled();
    expect(view.result.current.submit.error).toBe("Choose how you gave the consent notice.");
  });

  it("case 5: complete drafts send exactly liveEntryBody's body, busy while the POST is pending", () => {
    const view = renderForm(sourcesOf());
    fill(view, RESPONDENT);
    const expected = liveEntryBody({
      cohortId: COHORT,
      guideId: GUIDE,
      consentTextVersion: LIVE_ENTRY_CONSENT_VERSION,
      today: TODAY,
      respondent: RESPONDENT,
      questionIds: BANK_A4.questions.map((question) => question.id),
      answers: ANSWERS,
    });
    expect(expected.ok).toBe(true);
    if (!expected.ok) return;

    const submission = launch(view);

    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0][0]).toEqual(liveEntryRequest(expected.body));
    const sentBody = api.send.mock.calls[0][0] as { init: { body: string } };
    expect(JSON.parse(sentBody.init.body).respondent.email).toBe("ra731-respondent@e2e.invalid");
    expect(view.result.current.submit.busy).toBe(true);
    expect(view.result.current.submit.recorded).toBeNull();

    void settle(0, created());
    void submission;
  });

  it("T14: the POST cites the live variant while the gate view names the active one", async () => {
    const view = renderForm(sourcesOf());
    fill(view, RESPONDENT);
    const submission = launch(view);

    expect(api.send).toHaveBeenCalledTimes(1);
    const sent = api.send.mock.calls[0][0] as { init: { body: string } };
    const body = JSON.parse(sent.init.body) as { consentTextVersion: string };
    expect(CONSENT.version).toBe("consent@1");
    expect(body.consentTextVersion).toBe(LIVE_ENTRY_CONSENT_VERSION);

    await settle(0, created());
    await act(async () => {
      await submission;
    });
  });
});

describe("EBATT-731 Sprint 4 — the answer's effect", () => {
  it("case 6: only a 201 shows Recorded, and it clears the drafts", async () => {
    const view = renderForm(sourcesOf());
    fill(view, RESPONDENT);
    const submission = launch(view);
    await settle(0, created());
    await act(async () => {
      await submission;
    });

    expect(view.result.current.submit.recorded).toBe(liveEntryRecordedText(result()));
    expect(view.result.current.submit.error).toBeNull();
    expect(view.result.current.drafts.respondent).toEqual(emptyLiveEntryRespondent());
    expect(view.result.current.drafts.answers).toEqual({});
    expect(view.result.current.submit.busy).toBe(false);
  });

  it("case 7: a 400 answer-rule refusal names the id and keeps every draft", async () => {
    const view = renderForm(sourcesOf());
    fill(view, RESPONDENT);
    const submission = launch(view);
    await settle(0, refused(400, "core_question_missing",
      "Every core question of the guide needs a disposition", { questionIds: ["A4.05"] }));
    await act(async () => {
      await submission;
    });

    expect(view.result.current.submit.error)
      .toBe("Every core question of the guide needs a disposition: A4.05");
    expect(view.result.current.submit.recorded).toBeNull();
    expect(view.result.current.drafts.respondent).toEqual(RESPONDENT);
    expect(view.result.current.drafts.answers).toEqual(ANSWERS);
  });

  it("case 8: a 2xx that is not 201 is never shown as recorded", async () => {
    const view = renderForm(sourcesOf());
    fill(view, RESPONDENT);
    const submission = launch(view);
    await settle(0, { ok: true, status: 200, result: result() });
    await act(async () => {
      await submission;
    });

    expect(view.result.current.submit.error).toBe(LIVE_ENTRY_UNCONFIRMED_TEXT);
    expect(view.result.current.submit.recorded).toBeNull();
    expect(view.result.current.drafts.respondent).toEqual(RESPONDENT);
  });

  it("case 9: status 0 and a 503 both say the entry may have been recorded", async () => {
    const zero = renderForm(sourcesOf());
    fill(zero, RESPONDENT);
    const zeroSubmit = launch(zero);
    await settle(0, refused(0, "network", "The request failed"));
    await act(async () => {
      await zeroSubmit;
    });
    expect(zero.result.current.submit.error).toBe(LIVE_ENTRY_UNCERTAIN_TEXT);
    expect(zero.result.current.submit.recorded).toBeNull();
    expect(zero.result.current.drafts.respondent).toEqual(RESPONDENT);
    cleanup();

    const down = renderForm(sourcesOf());
    fill(down, RESPONDENT);
    const downSubmit = launch(down);
    await settle(1, refused(503, "unavailable", "Service unavailable"));
    await act(async () => {
      await downSubmit;
    });
    expect(down.result.current.submit.error).toBe(LIVE_ENTRY_UNCERTAIN_TEXT);
    expect(down.result.current.submit.recorded).toBeNull();
    expect(down.result.current.drafts.respondent).toEqual(RESPONDENT);
  });
});

describe("EBATT-731 Sprint 4 — A6 busy guard and A7 gate re-read", () => {
  it("case 10: two submits in one tick send one POST; the next submit after it sends again", async () => {
    const view = renderForm(sourcesOf());
    fill(view, RESPONDENT);
    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = view.result.current.submit.submit(EVENT);
      void view.result.current.submit.submit(EVENT);
    });
    expect(api.send).toHaveBeenCalledTimes(1);

    await settle(0, refused(400, "core_question_missing",
      "Every core question of the guide needs a disposition", { questionIds: ["A4.05"] }));
    await act(async () => {
      await first;
    });

    const third = launch(view);
    expect(api.send).toHaveBeenCalledTimes(2);
    await settle(1, refused(400, "core_question_missing",
      "Every core question of the guide needs a disposition", { questionIds: ["A4.05"] }));
    await act(async () => {
      await third;
    });
  });

  it("case 11: 409 consent_text_changed re-reads the gate only and unticks the attestation", async () => {
    const sources = sourcesOf();
    const view = renderForm(sources);
    fill(view, RESPONDENT);
    const submission = launch(view);
    await settle(0, refused(409, "consent_text_changed", "The consent notice has changed"));
    await act(async () => {
      await submission;
    });

    expect(view.result.current.submit.error).toBe("The consent notice has changed");
    expect(sources.reloadGate).toHaveBeenCalledTimes(1);
    expect(view.result.current.drafts.respondent.attested).toBe(false);
    expect(view.result.current.drafts.respondent).toEqual({ ...RESPONDENT, attested: false });
    expect(view.result.current.drafts.answers).toEqual(ANSWERS);
  });

  it("case 12: 409 cohort_closed keeps the attestation and every draft, and re-reads nothing", async () => {
    const sources = sourcesOf();
    const view = renderForm(sources);
    fill(view, RESPONDENT);
    const submission = launch(view);
    await settle(0, refused(409, "cohort_closed", "The cohort is closed"));
    await act(async () => {
      await submission;
    });

    expect(view.result.current.submit.error).toBe("The cohort is closed");
    expect(sources.reloadGate).not.toHaveBeenCalled();
    expect(view.result.current.drafts.respondent).toEqual(RESPONDENT);
    expect(view.result.current.drafts.answers).toEqual(ANSWERS);
  });

  it("case 13: A5 end to end — an invalid_body field path reads its sentence", async () => {
    const view = renderForm(sourcesOf());
    fill(view, RESPONDENT);
    const submission = launch(view);
    await settle(0, refused(400, "invalid_body", "Invalid request body",
      { fields: ["respondent.sectors"] }));
    await act(async () => {
      await submission;
    });

    expect(view.result.current.submit.error).toBe("Name at least one sector or the other sector.");
  });
});

describe("EBATT-837 — a refusal clears on the operator's correction", () => {
  it("case 14: an operator edit clears the refusal, and the corrected draft is what the next submit sends", async () => {
    const view = renderForm(sourcesOf());
    fill(view, { ...RESPONDENT, channelRole: null });
    await act(async () => {
      await view.result.current.submit.submit(EVENT);
    });

    expect(view.result.current.submit.error).toBe("Choose the person's channel role.");
    expect(api.send).not.toHaveBeenCalled();

    act(() => {
      view.result.current.drafts.setRespondent({ ...RESPONDENT });
    });
    expect(view.result.current.submit.error).toBeNull();
    expect(view.result.current.drafts.respondent.channelRole).toBe("installer");

    const expected = liveEntrySubmitBody({
      cohortId: COHORT, guideId: GUIDE, today: TODAY, sources: sourcesOf(),
      drafts: view.result.current.drafts,
    });
    if (expected === null || !expected.ok) throw new Error("the corrected drafts build no body");

    const submission = launch(view);
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0][0]).toEqual(liveEntryRequest(expected.body));

    await settle(0, created());
    await act(async () => {
      await submission;
    });
    expect(view.result.current.submit.recorded).toBe(liveEntryRecordedText(result()));
  });

  it("case 15: a 409's own untick keeps its refusal; the operator's re-tick clears it", async () => {
    const view = renderForm(sourcesOf());
    fill(view, RESPONDENT);
    const submission = launch(view);
    await settle(0, refused(409, "consent_text_changed", "The consent notice has changed"));
    await act(async () => {
      await submission;
    });

    expect(view.result.current.submit.error).toBe("The consent notice has changed");
    expect(view.result.current.drafts.respondent.attested).toBe(false);
    expect(view.result.current.drafts.answers).toEqual(ANSWERS);

    act(() => {
      view.result.current.drafts.setRespondent((draft) => ({ ...draft, attested: true }));
    });
    expect(view.result.current.submit.error).toBeNull();
    expect(view.result.current.drafts.respondent).toEqual(RESPONDENT);
    expect(view.result.current.drafts.answers).toEqual(ANSWERS);
  });

  it("case 16: the gate re-read after a 409 does not clear its refusal", async () => {
    const view = renderForm(sourcesOf());
    fill(view, RESPONDENT);
    const submission = launch(view);
    await settle(0, refused(409, "consent_text_changed", "The consent notice has changed"));
    await act(async () => {
      await submission;
    });

    act(() => {
      view.rerender({
        sources: sourcesOf({ consentText: { version: "consent@2", legalStatus: "draft" } }),
      });
    });
    expect(view.result.current.drafts.respondent.attested).toBe(false);
    expect(view.result.current.submit.error).toBe("The consent notice has changed");

    act(() => {
      view.result.current.drafts.setRespondent((draft) => ({ ...draft, attested: true }));
    });
    expect(view.result.current.submit.error).toBeNull();
  });
});

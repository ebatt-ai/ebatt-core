// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 5, amendment A5 + SPEC §5 S5 test cases 2-7 (plan §56.1): the draft hook's seed
 * rule, its one-PUT rule and the "Saved means what D1 holds" state machine.
 *
 * The `onSave` stub is typed (EBATT-669: an untyped `vi.fn()` gives `calls: [][]` and `tsc` fails
 * at the destructure). Fixtures derive from the real bank (`bankSet`, `respondentBankView`,
 * `interviewScreens`), as `interview-screens.test.ts` does, so a bank edit fails here rather than
 * in a hand-typed question.
 */
import { describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAnswerDraft } from "@/hooks/useAnswerDraft";
import type { AnswerDraftProps } from "@/hooks/useAnswerDraft";
import { answerBody, skipBody } from "@/lib/interviews/interview-api";
import type { AnswerCall } from "@/lib/interviews/interview-api";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { interviewScreens } from "@/lib/interviews/interview-screens";
import type { InterviewScreen } from "@/lib/interviews/interview-screens";
import type { RespondentMeView } from "@/lib/interviews/respondent-state";
import type { RespondentAnswerBody } from "@/lib/interviews/respondent-bodies";
import { respondentBankView } from "@/lib/interviews/respondent-view";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

type AnswerRow = RespondentMeView["answers"][number];
type SaveHandler = (body: RespondentAnswerBody) => Promise<AnswerCall>;
type SaveMock = Mock<SaveHandler>;

const OK_SAVED: AnswerCall = {
  ok: true,
  status: 200,
  result: { questionId: "A4.01", disposition: "answered", remaining: [], total: 12 },
};

/** The A4 screen model the page builds: twelve screens, A4.01 first. */
function screens(): InterviewScreen[] {
  return interviewScreens(meView());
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

function answerRow(
  questionId: string,
  disposition: AnswerRow["disposition"] = "answered",
  answerText = "recorded",
): AnswerRow {
  return {
    questionId,
    guideId: "A4",
    disposition,
    answerText: disposition === "answered" ? answerText : null,
    structured: null,
    updatedAt: "2026-11-15T00:00:00Z",
  };
}

function saveMock(impl?: SaveHandler): SaveMock {
  const mock = vi.fn<SaveHandler>();
  if (impl) mock.mockImplementation(impl);
  else mock.mockResolvedValue(OK_SAVED);
  return mock;
}

function deferredSave(): { mock: SaveMock; resolve: (call: AnswerCall) => void } {
  let release: (call: AnswerCall) => void = () => undefined;
  const mock = saveMock(() => new Promise<AnswerCall>((resolve) => {
    release = resolve;
  }));
  return { mock, resolve: (call) => release(call) };
}

describe("EBATT-716 Sprint 5 — useAnswerDraft seeding (A5)", () => {
  it("seeds an answered row's text, an empty field for a no-text disposition, and nothing for no row", () => {
    const list = screens();
    const answered = renderHook(() => useAnswerDraft({
      screen: list[0], answer: answerRow("A4.01", "answered", "stored words"), onSave: saveMock(),
    }));
    expect(answered.result.current.draft).toBe("stored words");
    expect(answered.result.current.skipped).toBeNull();
    expect(answered.result.current.saveState).toBe("idle");

    const declined = renderHook(() => useAnswerDraft({
      screen: list[1], answer: answerRow("A4.02", "declined"), onSave: saveMock(),
    }));
    expect(declined.result.current.draft).toBe("");
    expect(declined.result.current.skipped).toBe("declined");

    const notApplicable = renderHook(() => useAnswerDraft({
      screen: list[2], answer: answerRow("A4.03", "not_applicable"), onSave: saveMock(),
    }));
    expect(notApplicable.result.current.draft).toBe("");
    expect(notApplicable.result.current.skipped).toBe("not_applicable");

    const empty = renderHook(() => useAnswerDraft({
      screen: list[3], answer: null, onSave: saveMock(),
    }));
    expect(empty.result.current.draft).toBe("");
    expect(empty.result.current.skipped).toBeNull();
  });

  it("keeps the typed draft when the same screen's answer object is replaced (reload during typing)", () => {
    const list = screens();
    const props: AnswerDraftProps = { screen: list[0], answer: null, onSave: saveMock() };
    const { result, rerender } = renderHook((p) => useAnswerDraft(p), { initialProps: props });
    act(() => result.current.onChange("half typed"));
    rerender({ ...props, answer: answerRow("A4.01", "answered", "an older stored answer") });
    expect(result.current.draft).toBe("half typed");
  });

  it("reseeds from the answer row when the screen key changes", () => {
    const list = screens();
    const props: AnswerDraftProps = { screen: list[0], answer: null, onSave: saveMock() };
    const { result, rerender } = renderHook((p) => useAnswerDraft(p), { initialProps: props });
    act(() => result.current.onChange("screen one text"));
    rerender({ ...props, screen: list[1], answer: answerRow("A4.02", "answered", "screen two stored") });
    expect(result.current.draft).toBe("screen two stored");
    expect(result.current.saveState).toBe("idle");
  });
});

describe("EBATT-716 Sprint 5 — useAnswerDraft writes (A5, SPEC S5)", () => {
  it("sends one PUT with answerBody when the draft differs, then reports saved", async () => {
    const onSave = saveMock();
    const list = screens();
    const { result } = renderHook(() => useAnswerDraft({ screen: list[0], answer: null, onSave }));
    act(() => result.current.onChange("a recorded answer"));
    let saved = false;
    await act(async () => {
      saved = await result.current.saveIfChanged();
    });
    expect(saved).toBe(true);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toEqual(answerBody("A4", "A4.01", "a recorded answer"));
    expect(result.current.saveState).toBe("saved");
  });

  it("sends nothing for a blank field and nothing when the draft equals the saved text", async () => {
    const onSave = saveMock();
    const list = screens();
    const { result } = renderHook(() => useAnswerDraft({ screen: list[0], answer: null, onSave }));
    await act(async () => {
      expect(await result.current.saveIfChanged()).toBe(true);
    });
    expect(onSave).not.toHaveBeenCalled();

    const seeded = renderHook(() => useAnswerDraft({
      screen: list[0], answer: answerRow("A4.01", "answered", "same"), onSave,
    }));
    await act(async () => {
      expect(await seeded.result.current.saveIfChanged()).toBe(true);
    });
    expect(onSave).not.toHaveBeenCalled();
  });

  it("sends nothing when a saved answer is cleared, and reports clearedSaved (A5)", async () => {
    const onSave = saveMock();
    const list = screens();
    const { result } = renderHook(() => useAnswerDraft({
      screen: list[0], answer: answerRow("A4.01", "answered", "recorded"), onSave,
    }));
    act(() => result.current.onChange(""));
    await act(async () => {
      expect(await result.current.saveIfChanged()).toBe(true);
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(result.current.clearedSaved).toBe(true);
  });

  it("keeps the text that was SENT as the saved text when typing during a pending PUT (A5)", async () => {
    const pending = deferredSave();
    const list = screens();
    const { result } = renderHook(() => useAnswerDraft({
      screen: list[0], answer: null, onSave: pending.mock,
    }));
    act(() => result.current.onChange("first text"));
    let inFlight: Promise<boolean> = Promise.resolve(true);
    act(() => {
      inFlight = result.current.saveIfChanged();
    });
    act(() => result.current.onChange("typed while saving"));
    await act(async () => {
      pending.resolve(OK_SAVED);
      await inFlight;
    });
    expect(result.current.saveState).toBe("unsaved");
    pending.mock.mockResolvedValue(OK_SAVED);
    await act(async () => {
      expect(await result.current.saveIfChanged()).toBe(true);
    });
    expect(pending.mock).toHaveBeenCalledTimes(2);
    expect(pending.mock.mock.calls[1][0])
      .toEqual(answerBody("A4", "A4.01", "typed while saving"));
  });

  it("returns one in-flight PUT to every caller (SPEC case 4)", async () => {
    const pending = deferredSave();
    const list = screens();
    const { result } = renderHook(() => useAnswerDraft({
      screen: list[0], answer: null, onSave: pending.mock,
    }));
    act(() => result.current.onChange("one write"));
    let first: Promise<boolean> = Promise.resolve(false);
    let second: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = result.current.saveIfChanged();
      second = result.current.saveIfChanged();
    });
    await act(async () => {
      pending.resolve(OK_SAVED);
      expect(await Promise.all([first, second])).toEqual([true, true]);
    });
    expect(pending.mock).toHaveBeenCalledTimes(1);
  });

  it("reports the server's refusal and retries on the next save", async () => {
    const onSave = saveMock();
    onSave.mockResolvedValueOnce({
      ok: false, status: 409, code: "response_complete", message: "The interview is closed.",
      details: {},
    });
    const list = screens();
    const { result } = renderHook(() => useAnswerDraft({ screen: list[0], answer: null, onSave }));
    act(() => result.current.onChange("a recorded answer"));
    await act(async () => {
      expect(await result.current.saveIfChanged()).toBe(false);
    });
    expect(result.current.saveState).toBe("failed");
    expect(result.current.failure).toEqual({ status: 409, message: "The interview is closed." });
    await act(async () => {
      expect(await result.current.saveIfChanged()).toBe(true);
    });
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("skips a decline with no answerText and clears the field after the 200", async () => {
    const onSave = saveMock();
    const list = screens();
    const { result } = renderHook(() => useAnswerDraft({ screen: list[0], answer: null, onSave }));
    act(() => result.current.onChange("some words"));
    let done = false;
    await act(async () => {
      done = await result.current.skip("declined");
    });
    expect(done).toBe(true);
    const body = onSave.mock.calls[0][0];
    expect(body).toEqual(answerBody("A4", "A4.01", null));
    expect(Object.prototype.hasOwnProperty.call(body, "answerText")).toBe(false);
    expect(result.current.draft).toBe("");
    expect(result.current.skipped).toBe("declined");
  });

  it("EBATT-854: skips not_applicable with no answerText, one PUT, then reports saved", async () => {
    const onSave = saveMock();
    const list = screens();
    const { result } = renderHook(() => useAnswerDraft({ screen: list[0], answer: null, onSave }));
    act(() => result.current.onChange("some words"));
    let done = false;
    await act(async () => {
      done = await result.current.skip("not_applicable");
    });
    expect(done).toBe(true);
    expect(onSave).toHaveBeenCalledTimes(1);
    const body = onSave.mock.calls[0][0];
    expect(body).toEqual(skipBody("A4", "A4.01", "not_applicable"));
    expect(Object.prototype.hasOwnProperty.call(body, "answerText")).toBe(false);
    expect(result.current.draft).toBe("");
    expect(result.current.skipped).toBe("not_applicable");
    expect(result.current.saveState).toBe("saved");
  });

  it("EBATT-854: a 409 on skip leaves skipped unchanged and sets the failure", async () => {
    const onSave = saveMock();
    onSave.mockResolvedValueOnce({
      ok: false, status: 409, code: "response_complete", message: "The interview is closed.",
      details: {},
    });
    const list = screens();
    const { result } = renderHook(() => useAnswerDraft({ screen: list[0], answer: null, onSave }));
    let done = true;
    await act(async () => {
      done = await result.current.skip("not_applicable");
    });
    expect(done).toBe(false);
    expect(result.current.saveState).toBe("failed");
    expect(result.current.failure).toEqual({ status: 409, message: "The interview is closed." });
    expect(result.current.skipped).toBeNull();
    expect(result.current.draft).toBe("");
  });
});

/**
 * EBATT-716 Sprint 2, SPEC §5 cases 1-5 (plan §21.1). Fixtures derive from the real bank
 * (`bankSet`, `respondentBankView`), never hand-typed question text, so a bank edit that changes a
 * set's order or size fails here rather than in a component.
 */
import { describe, expect, it } from "vitest";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { bankSet } from "@/lib/interviews/content/question-bank";
import {
  answerFor, firstOpenScreen, interviewScreens, loadFromCall, screenLabel, storedAnswerText,
} from "@/lib/interviews/interview-screens";
import type { InterviewCall } from "@/lib/interviews/interview-api";
import type { RespondentMeView } from "@/lib/interviews/respondent-state";
import { INTERVIEW_SECTORS, type InterviewAnswerDisposition } from "@/lib/interviews/vocab";
import { respondentBankView } from "@/lib/interviews/respondent-view";

function guideEntry(guideId: string, version?: string): RespondentMeView["guides"][number] {
  const set = bankSet(guideId, version);
  if (set === null) throw new Error(`the bank cannot serve ${guideId}${version ? ` ${version}` : ""}`);
  return {
    guideId,
    bankVersion: set.version,
    status: "in_progress",
    questions: respondentBankView(set).questions,
  };
}

function answerRow(
  guideId: string,
  questionId: string,
  disposition: InterviewAnswerDisposition = "answered",
  answerText = "recorded",
): RespondentMeView["answers"][number] {
  return {
    questionId,
    guideId,
    disposition,
    answerText: disposition === "answered" ? answerText : null,
    structured: null,
    updatedAt: "2026-11-15T00:00:00Z",
  };
}

function meView(over: Partial<RespondentMeView> = {}): RespondentMeView {
  return {
    stage: "answering",
    consent: { text: activeConsentText(), accepted: null, current: true },
    modesOnOffer: ["form"],
    sectors: { options: INTERVIEW_SECTORS, picked: [], other: null },
    profile: { organisationName: null, roleTitle: null, country: null },
    guides: [guideEntry("A4")],
    answers: [],
    progress: { total: 12, remaining: [] },
    completedAt: null,
    copyEmail: null,
    completionRewardCredits: null,
    ...over,
  };
}

function failure(
  status: number,
  code: string | null,
  details: Record<string, unknown> = {},
  message = "refused",
): InterviewCall<RespondentMeView> {
  return { ok: false, status, code, message, details };
}

describe("EBATT-716 Sprint 2 — interview-screens", () => {
  it("gives one screen per question of A4@2, in set order, CC.01 last", () => {
    const set = bankSet("A4")!;
    const screens = interviewScreens(meView());
    expect(screens).toHaveLength(12);
    expect(screens[0].guideId).toBe("A4");
    expect(screens.map((screen) => screen.question.id)).toEqual(
      respondentBankView(set).questions.map((question) => question.id),
    );
    expect(screens.map((screen) => screen.question)).toEqual(
      respondentBankView(set).questions,
    );
    expect(screens[11].question.id).toBe("CC.01");
  });

  it("asks the common closing question once per guide, at the end of each guide's run", () => {
    const screens = interviewScreens(meView({ guides: [guideEntry("A3"), guideEntry("A4")] }));
    expect(screens).toHaveLength(19);
    expect(screens.filter((screen) => screen.question.id === "CC.01")).toHaveLength(2);
    expect(screens[6].question.id).toBe("CC.01");
    expect(screens[6].guideId).toBe("A3");
    expect(screens[18].question.id).toBe("CC.01");
    expect(screens[18].guideId).toBe("A4");
  });

  it("matches an answer on guide AND question id: an A3 CC.01 answer is not the A4 screen's", () => {
    const a3Closing = answerRow("A3", "CC.01");
    const me = meView({
      guides: [guideEntry("A3"), guideEntry("A4")],
      answers: [a3Closing],
    });
    const screens = interviewScreens(me);
    expect(screens[6].question.id).toBe("CC.01");
    expect(screens[18].question.id).toBe("CC.01");
    expect(answerFor(me, screens[6])).toBe(a3Closing);
    expect(answerFor(me, screens[18])).toBeNull();
  });

  it("opens on the first screen with no answer row, or the screen count when none is open", () => {
    const screens = interviewScreens(meView());
    expect(firstOpenScreen(meView(), screens)).toBe(0);
    const twoRecorded = meView({
      answers: [answerRow("A4", "A4.01"), answerRow("A4", "A4.02", "declined")],
    });
    expect(firstOpenScreen(twoRecorded, screens)).toBe(2);
    const allRecorded = meView({
      answers: screens.map((screen) => answerRow(screen.guideId, screen.question.id)),
    });
    expect(firstOpenScreen(allRecorded, screens)).toBe(12);
  });

  it("labels a screen 1-based over the screen count", () => {
    expect(screenLabel(0, 12)).toBe("1 of 12");
    expect(screenLabel(11, 12)).toBe("12 of 12");
  });

  it("maps a 200 call to ready, a 401 to signed_out and a 404 to no_invitation or error", () => {
    const view = meView();
    expect(loadFromCall({ ok: true, status: 200, result: view }))
      .toEqual({ kind: "ready", me: view });
    expect(loadFromCall(failure(401, "session_required"))).toEqual({ kind: "signed_out" });
    expect(loadFromCall(failure(404, "invitation_not_found", {
      code: "invitation_not_found",
      signedInAs: "person@example.com",
    }))).toEqual({ kind: "no_invitation", signedInAs: "person@example.com" });
    expect(loadFromCall(failure(404, "invitation_not_found", {
      code: "invitation_not_found",
      signedInAs: 42,
    }))).toEqual({ kind: "no_invitation", signedInAs: null });
    expect(loadFromCall(failure(404, "something_else", {}, "no invitation here")))
      .toEqual({ kind: "error", message: "no invitation here" });
  });
});

describe("EBATT-850 — storedAnswerText", () => {
  it("returns the exact stored words of an answered row, untrimmed", () => {
    expect(storedAnswerText(answerRow("A4", "A4.01", "answered", "I'd prefer not to say.")))
      .toBe("I'd prefer not to say.");
    expect(storedAnswerText(answerRow("A4", "A4.01", "answered", "  spaced  ")))
      .toBe("  spaced  ");
  });

  it("returns null for a decline, a does-not-apply, and no row", () => {
    expect(storedAnswerText(answerRow("A4", "A4.01", "declined"))).toBeNull();
    expect(storedAnswerText(answerRow("A4", "A4.01", "not_applicable"))).toBeNull();
    expect(storedAnswerText(null)).toBeNull();
  });

  it("returns null for an answered row whose text is empty or only whitespace", () => {
    expect(storedAnswerText(answerRow("A4", "A4.01", "answered", ""))).toBeNull();
    expect(storedAnswerText(answerRow("A4", "A4.01", "answered", "   "))).toBeNull();
  });
});

describe("EBATT-742 Sprint 2 — the withdrawn 404 (cases 11-14)", () => {
  const withdrawnDetails = {
    code: "invitation_not_found",
    signedInAs: "person@example.com",
    withdrawn: true,
    withdrawnAt: "2026-11-19 09:30:00",
    artefactsPendingDeletion: 2,
  };

  it("case 11: details.withdrawn true maps the 404 to withdrawn_earlier with the server's date and count", () => {
    expect(loadFromCall(failure(404, "invitation_not_found", withdrawnDetails)))
      .toEqual({
        kind: "withdrawn_earlier",
        withdrawnAt: "2026-11-19 09:30:00",
        artefactsPendingDeletion: 2,
      });
  });

  it("case 12: no date and no pending files keep the same screen", () => {
    expect(loadFromCall(failure(404, "invitation_not_found", {
      ...withdrawnDetails,
      withdrawnAt: null,
      artefactsPendingDeletion: 0,
    }))).toEqual({ kind: "withdrawn_earlier", withdrawnAt: null, artefactsPendingDeletion: 0 });
  });

  it("case 13: a malformed date reads as none and a malformed count as 0", () => {
    expect(loadFromCall(failure(404, "invitation_not_found", {
      ...withdrawnDetails,
      withdrawnAt: 42,
    }))).toEqual({
      kind: "withdrawn_earlier",
      withdrawnAt: null,
      artefactsPendingDeletion: 2,
    });
    for (const pending of ["3", -1, 1.5]) {
      expect(loadFromCall(failure(404, "invitation_not_found", {
        ...withdrawnDetails,
        artefactsPendingDeletion: pending,
      }))).toEqual({
        kind: "withdrawn_earlier",
        withdrawnAt: "2026-11-19 09:30:00",
        artefactsPendingDeletion: 0,
      });
    }
  });

  it("case 14: a string 'true' or an absent withdrawn flag is still no_invitation", () => {
    const { withdrawn: _withdrawn, ...withoutFlag } = withdrawnDetails;
    expect(loadFromCall(failure(404, "invitation_not_found", {
      ...withdrawnDetails,
      withdrawn: "true",
    }))).toEqual({ kind: "no_invitation", signedInAs: "person@example.com" });
    expect(loadFromCall(failure(404, "invitation_not_found", withoutFlag)))
      .toEqual({ kind: "no_invitation", signedInAs: "person@example.com" });
  });
});

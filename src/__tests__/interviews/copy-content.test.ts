/**
 * EBATT-851 Sprint 1 — the pure copy@1 content assembly (SPEC §4.4, T4–T6).
 * No database and no mocks: every input here is a plain literal or a real `bankSet`.
 */
import { describe, expect, it } from "vitest";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { INTERVIEW_CONSENT_TEXTS } from "@/lib/interviews/content/consent-texts";
import {
  COPY_DECLINED_TEXT,
  COPY_NO_ANSWER_TEXT,
  COPY_NOT_APPLICABLE_TEXT,
  copyAnswerText,
  copyContentFromOperatorEntry,
  copyContentFromState,
} from "@/lib/interviews/copy-content";
import type { RespondentState } from "@/lib/interviews/respondent-state";
import type { InterviewResponse } from "@/lib/interviews/response-types";

const A3 = bankSet("A3")!;
const A4 = bankSet("A4")!;

function response(over: Partial<InterviewResponse>): InterviewResponse {
  return {
    id: "ires-1",
    respondentId: "irsp-1",
    kind: "interview",
    guideId: "A4",
    bankVersion: "A4@2",
    mode: "form",
    status: "complete",
    completionBasis: "respondent_submitted",
    enteredBy: null,
    liveMeta: null,
    startedAt: "2026-03-01 00:00:00",
    completedAt: "2026-03-05 10:00:00",
    updatedAt: "2026-03-05 10:00:00",
    copyEmailStatus: null,
    copyEmailAddress: null,
    copyEmailAt: null,
    ...over,
  };
}

function state(over: Partial<RespondentState> = {}): RespondentState {
  return {
    invitation: {
      id: "iinv-1",
      cohortId: "icoh-1",
      email: "invited@example.com",
      personName: "Pat Example",
      organisationName: "Example Ltd",
      channelRole: "installer",
      firstOpenedAt: null,
    },
    respondent: null,
    consent: {
      id: "icons-1",
      respondentId: "irsp-1",
      consentTextVersion: "consent@1",
      modes: ["form"],
      method: "self",
      recordedBy: null,
      acceptedAt: "2026-03-01 00:00:00",
      supersededAt: null,
      noticeGivenMethod: null,
      noticeGivenAt: null,
    },
    responses: [],
    pinned: [],
    answers: [],
    stage: "complete",
    remaining: [],
    ...over,
  };
}

describe("EBATT-851 Sprint 1 — copyAnswerText (T4, dispositions render truthfully)", () => {
  it("returns the respondent's words for an answered question", () => {
    expect(copyAnswerText({ questionId: "A4.01", disposition: "answered", answerText: " Roof " }))
      .toBe("Roof");
  });

  it("labels declined and not_applicable with the pinned wording", () => {
    expect(copyAnswerText({ questionId: "A4.01", disposition: "declined", answerText: null }))
      .toBe(COPY_DECLINED_TEXT);
    expect(copyAnswerText({ questionId: "A4.01", disposition: "not_applicable", answerText: null }))
      .toBe(COPY_NOT_APPLICABLE_TEXT);
    expect(COPY_DECLINED_TEXT).toBe("Prefer not to say");
    expect(COPY_NOT_APPLICABLE_TEXT).toBe("Doesn't apply");
  });

  it("falls back to no-answer for an undefined or blank answer", () => {
    expect(copyAnswerText(undefined)).toBe(COPY_NO_ANSWER_TEXT);
    expect(copyAnswerText({ questionId: "A4.01", disposition: "answered", answerText: null }))
      .toBe(COPY_NO_ANSWER_TEXT);
    expect(copyAnswerText({ questionId: "A4.01", disposition: "answered", answerText: "   " }))
      .toBe(COPY_NO_ANSWER_TEXT);
    expect(COPY_NO_ANSWER_TEXT).toBe("No answer recorded");
  });
});

describe("EBATT-851 Sprint 1 — copyContentFromState (T5)", () => {
  it("emits one section per pinned guide in bank order and the accepted notice, not the active one", () => {
    const a4First = A4.questions[0];
    const a4Second = A4.questions[1];
    const a3First = A3.questions[0];
    const content = copyContentFromState(
      state({
        respondent: {
          id: "irsp-1",
          invitationId: "iinv-1",
          cohortId: "icoh-1",
          source: "invitation",
          userId: "u-1",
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
        },
        pinned: [
          { responseId: "ires-3", status: "complete", set: A3 },
          { responseId: "ires-4", status: "complete", set: A4 },
        ],
        responses: [
          response({ id: "ires-3", guideId: "A3", bankVersion: "A3@1", completedAt: "2026-03-05 09:00:00" }),
          response({ id: "ires-4", guideId: "A4", bankVersion: "A4@2", completedAt: "2026-03-05 10:00:00" }),
        ],
        answers: [
          { id: "ians-1", responseId: "ires-3", questionId: a3First.id, questionRev: 1,
            disposition: "not_applicable", answerText: null, structured: null, source: "form",
            sourceMessageSeqs: null, aiSummary: null, aiSummaryModel: null,
            createdAt: "2026-03-05 09:00:00", updatedAt: "2026-03-05 09:00:00" },
          { id: "ians-2", responseId: "ires-4", questionId: a4First.id, questionRev: 1,
            disposition: "answered", answerText: "Roof-mounted", structured: null, source: "form",
            sourceMessageSeqs: null, aiSummary: null, aiSummaryModel: null,
            createdAt: "2026-03-05 10:00:00", updatedAt: "2026-03-05 10:00:00" },
          { id: "ians-3", responseId: "ires-4", questionId: a4Second.id, questionRev: 1,
            disposition: "declined", answerText: null, structured: null, source: "form",
            sourceMessageSeqs: null, aiSummary: null, aiSummaryModel: null,
            createdAt: "2026-03-05 10:00:00", updatedAt: "2026-03-05 10:00:00" },
        ],
      }),
      ["roof-plan.pdf"],
    );

    expect(content.guides.map((guide) => guide.guideId)).toEqual(["A3", "A4"]);
    expect(content.guides.map((guide) => guide.bankVersion)).toEqual(["A3@1", "A4@2"]);
    expect(content.guides[0].lines[0]).toEqual({
      question: a3First.text, answer: COPY_NOT_APPLICABLE_TEXT,
    });
    expect(content.guides[1].lines[0]).toEqual({ question: a4First.text, answer: "Roof-mounted" });
    expect(content.guides[1].lines[1]).toEqual({
      question: a4Second.text, answer: COPY_DECLINED_TEXT,
    });
    expect(content.fileNames).toEqual(["roof-plan.pdf"]);
    expect(content.recipientName).toBe("Pat Example");
    expect(content.organisationName).toBe("Example Ltd");
    expect(content.completedAt).toBe("2026-03-05 10:00:00");

    // The accepted consent@1 notice, not the active consent@2.
    expect(content.noticeSections).toEqual(INTERVIEW_CONSENT_TEXTS["consent@1"].sections);
    expect(content.noticeSections).not.toEqual(INTERVIEW_CONSENT_TEXTS["consent@2"].sections);
  });

  it("reports no notice when the respondent accepted none", () => {
    const content = copyContentFromState(state({ consent: null }), []);
    expect(content.noticeSections).toBeNull();
    expect(content.guides).toEqual([]);
    expect(content.completedAt).toBeNull();
  });
});

describe("EBATT-851 Sprint 1 — copyContentFromOperatorEntry (T6)", () => {
  it("emits one guide with no files and the notice it is given", () => {
    const first = A4.questions[0];
    const content = copyContentFromOperatorEntry({
      guideId: "A4",
      bankVersion: "A4@2",
      questions: A4.questions,
      answers: [{ questionId: first.id, disposition: "declined", answerText: null }],
      recipientName: "Operator Person",
      organisationName: "Operator Ltd",
      noticeSections: INTERVIEW_CONSENT_TEXTS["consent@2-live"].sections,
      completedAt: "2026-03-05 10:00:00",
    });

    expect(content.guides).toHaveLength(1);
    expect(content.guides[0].guideId).toBe("A4");
    expect(content.guides[0].bankVersion).toBe("A4@2");
    expect(content.guides[0].lines[0]).toEqual({ question: first.text, answer: COPY_DECLINED_TEXT });
    expect(content.fileNames).toEqual([]);
    expect(content.noticeSections).toEqual(INTERVIEW_CONSENT_TEXTS["consent@2-live"].sections);
    expect(content.recipientName).toBe("Operator Person");
    expect(content.organisationName).toBe("Operator Ltd");
    expect(content.completedAt).toBe("2026-03-05 10:00:00");
  });
});

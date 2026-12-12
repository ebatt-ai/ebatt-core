/**
 * EBATT-713 Sprint 3 cases 1-6 (SPEC §5, plan Phase 3.3): `src/lib/interviews/progress.ts` is pure,
 * so these run without a database. Case 2 is amendment A8's replacement for the SPEC's dedupe:
 * `remainingQuestionIds` lists `CC.01` once per pinned set that lacks it, so a two-guide
 * respondent's `remaining.length` is `coreQuestionCount + 1`. Case 6 pins the per-response half of
 * that rule: an answer recorded on one guide's response does not mark the other guide's copy
 * recorded. Does NOT prove: the route layer (Sprints 4-5) or the §8.A probe (Sprint 5).
 */
import { describe, expect, it } from "vitest";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { bankSet } from "@/lib/interviews/content/question-bank";
import {
  coreQuestionCount,
  pinnedSets,
  remainingQuestionIds,
  respondentStage,
  type PinnedSet,
} from "@/lib/interviews/progress";
import type { InterviewConsent, InterviewResponse } from "@/lib/interviews/response-types";

const A3_IDS = ["A3.01", "A3.02", "A3.03", "A3.04", "A3.05", "A3.06"];
const A4_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11",
];

/** Every field a fixed literal: a missing column would be a compile error, not a silent default. */
const response = (over: Partial<InterviewResponse> = {}): InterviewResponse => ({
  id: "ires-a4",
  respondentId: "irsp-1",
  kind: "interview",
  guideId: "A4",
  bankVersion: "A4@2",
  mode: "form",
  status: "in_progress",
  completionBasis: null,
  enteredBy: null,
  liveMeta: null,
  startedAt: "2026-11-15 10:00:00",
  completedAt: null,
  updatedAt: "2026-11-15 10:00:00",
  copyEmailStatus: null,
  copyEmailAddress: null,
  copyEmailAt: null,
  ...over,
});

const consent = (over: Partial<InterviewConsent> = {}): InterviewConsent => ({
  id: "icons-1",
  respondentId: "irsp-1",
  consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  modes: ["form"],
  method: "self",
  recordedBy: null,
  acceptedAt: "2026-11-15 10:00:00",
  supersededAt: null,
  noticeGivenMethod: null,
  noticeGivenAt: null,
  ...over,
});

/** The two-guide fixture both A8 cases use: A3@1 and A4@2 on one respondent. */
const twoGuides = (): PinnedSet[] =>
  pinnedSets([
    response({ id: "ires-a3", guideId: "A3", bankVersion: "A3@1" }),
    response({}),
  ]);

describe("EBATT-713 Sprint 3 case 1 — remaining ids for one A4@2 response", () => {
  it("lists the 12 core ids in set order when nothing is answered", () => {
    const pinned = pinnedSets([response()]);
    const remaining = remainingQuestionIds(pinned, []);
    expect(remaining).toEqual([...A4_IDS, "CC.01"]);
    expect(remaining).toHaveLength(12);
  });

  it("drops a recorded id whatever its disposition, and ignores another response's rows", () => {
    const pinned = pinnedSets([response()]);
    const declined = remainingQuestionIds(pinned, [
      { responseId: "ires-a4", questionId: "A4.01" },
    ]);
    expect(declined).toHaveLength(11);
    expect(declined).not.toContain("A4.01");

    const otherResponse = remainingQuestionIds(pinned, [
      { responseId: "ires-other", questionId: "A4.01" },
    ]);
    expect(otherResponse).toEqual([...A4_IDS, "CC.01"]);
    expect(otherResponse).toHaveLength(12);
  });
});

describe("EBATT-713 Sprint 3 case 2 (amendment A8) — the common question per pinned set", () => {
  it("lists CC.01 once per guide and counts distinct core ids separately", () => {
    const pinned = twoGuides();
    const remaining = remainingQuestionIds(pinned, []);
    expect(remaining).toEqual([...A3_IDS, ...A4_IDS, "CC.01", "CC.01"]);
    expect(remaining).toHaveLength(19);
    expect(coreQuestionCount(pinned)).toBe(18);
  });

  it("leaves one CC.01 when only the A3 response has it, none when both do", () => {
    const pinned = twoGuides();
    const oneRecorded = remainingQuestionIds(pinned, [
      { responseId: "ires-a3", questionId: "CC.01" },
    ]);
    expect(oneRecorded).toEqual([...A3_IDS, ...A4_IDS, "CC.01"]);
    expect(oneRecorded).toHaveLength(18);

    const bothRecorded = remainingQuestionIds(pinned, [
      { responseId: "ires-a3", questionId: "CC.01" },
      { responseId: "ires-a4", questionId: "CC.01" },
    ]);
    expect(bothRecorded).toEqual([...A3_IDS, ...A4_IDS]);
    expect(bothRecorded).toHaveLength(17);
  });
});

describe("EBATT-713 Sprint 3 case 3 — the stage table, first match wins", () => {
  it("is consent with no live consent or with no response", () => {
    expect(respondentStage(null, [])).toBe("consent");
    expect(respondentStage(null, [response()])).toBe("consent");
    expect(respondentStage(consent({ consentTextVersion: "consent@0" }), [response()])).toBe("consent");
    expect(respondentStage(consent({ supersededAt: "2026-11-15 11:00:00" }), [response()])).toBe("consent");
    expect(respondentStage(consent(), [])).toBe("consent");
  });

  it("is answering with a live consent and at least one response open", () => {
    expect(respondentStage(consent(), [response()])).toBe("answering");
    expect(respondentStage(consent(), [response(), response({ id: "ires-a3", status: "complete" })])).toBe("answering");
  });

  it("is complete once every response is complete, even when the consent has lapsed", () => {
    expect(respondentStage(consent(), [response({ status: "complete" })])).toBe("complete");
    expect(respondentStage(consent({ consentTextVersion: "consent@0" }), [
      response({ status: "complete" }),
      response({ id: "ires-a3", status: "complete" }),
    ])).toBe("complete");
    expect(respondentStage(null, [response({ status: "complete" })])).toBe("complete");
  });
});

describe("EBATT-713 Sprint 3 case 4 — an unservable pin throws", () => {
  it("raises the module's error naming the version instead of returning an empty set", () => {
    expect(bankSet("A4", "A4@9")).toBeNull();
    expect(() => pinnedSets([response({ bankVersion: "A4@9" })])).toThrow(/A4@9/);
  });
});

describe("EBATT-713 Sprint 3 case 5 — the pinned A4@1 set", () => {
  it("serves 8 core questions, A4.01-A4.07 then CC.01", () => {
    const pinned = pinnedSets([response({ bankVersion: "A4@1" })]);
    expect(pinned[0].set.version).toBe("A4@1");
    expect(pinned[0].set.questions).toHaveLength(8);
    expect(pinned[0].set.questions.map((question) => question.id)).toEqual([...A4_IDS.slice(0, 7), "CC.01"]);
    for (const question of pinned[0].set.questions) expect(question.core).toBe(true);
  });
});

describe("EBATT-713 Sprint 3 case 6 (amendment A8) — recorded is per response", () => {
  it("keeps one CC.01 when the other guide's response carries the answer", () => {
    const pinned = twoGuides();
    const remaining = remainingQuestionIds(pinned, [
      { responseId: "ires-a3", questionId: "CC.01" },
    ]);
    expect(remaining.filter((id) => id === "CC.01")).toHaveLength(1);
    expect(remaining[remaining.length - 1]).toBe("CC.01");
  });
});

/**
 * EBATT-723 Sprint 1, plan §7.2 cases 7-14 plus 14b: the registration survey's route contracts.
 * Every fixture is a plain synthetic literal (amendment A6: no snapshots, no real addresses). Case
 * 14b pins amendment A2's `do_not_recontact` reason at its position in the evaluation order.
 */
import { describe, expect, it } from "vitest";
import { NS_QUESTIONS } from "@/lib/interviews/content/bank-ns";
import {
  NEEDS_SURVEY_MAX_ANSWERS, NEEDS_SURVEY_OFFER_REASONS, NEEDS_SURVEY_ROLE_CHOICES,
  NEEDS_SURVEY_TEXT_MAX_CHARS, needsSurveyAnswerSchema, needsSurveyAudienceSchema,
  needsSurveySubmitSchema, type NeedsSurveySubmitBody,
} from "@/lib/interviews/needs-survey-bodies";
import { INTERVIEW_CHANNEL_ROLES, INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

const FULL_BODY = {
  consentTextVersion: "consent@1",
  answers: [
    { questionId: "NS.01", role: "buyer" },
    { questionId: "NS.02", sectors: ["data_centre_ups", "solar_hybrid"] },
    { questionId: "NS.03", text: "Looking for sizing help" },
    { questionId: "NS.04", text: "A spreadsheet" },
    { questionId: "NS.05", text: "Faster quotes" },
  ],
};

function parsed(value: unknown): NeedsSurveySubmitBody {
  const result = needsSurveySubmitSchema.safeParse(value);
  if (!result.success) throw new Error(`expected a valid body: ${JSON.stringify(result.error.issues)}`);
  return result.data;
}

function issueMessages(value: unknown): string[] {
  const result = needsSurveySubmitSchema.safeParse(value);
  expect(result.success, "expected the body to be refused").toBe(false);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe("EBATT-723 Sprint 1 — needs-survey submit body", () => {
  it("should parse a body with all five answers and cap the array at the question count", () => {
    const body = parsed(FULL_BODY);
    expect(body.answers).toHaveLength(5);
    expect(body.consentTextVersion).toBe("consent@1");
    expect(NEEDS_SURVEY_MAX_ANSWERS).toBe(NS_QUESTIONS.length);
  });

  it("should refuse an unknown key at the top level or inside an answer", () => {
    issueMessages({ ...FULL_BODY, extra: true });
    issueMessages({ ...FULL_BODY, answers: [{ questionId: "NS.03", text: "Hello", extra: true }] });
  });

  it("should refuse no answers, more than five, and two answers for one question", () => {
    issueMessages({ consentTextVersion: "consent@1", answers: [] });
    issueMessages({
      consentTextVersion: "consent@1",
      answers: [...FULL_BODY.answers, { questionId: "NS.03", text: "Again" }],
    });
    expect(issueMessages({
      consentTextVersion: "consent@1",
      answers: [{ questionId: "NS.03", text: "One" }, { questionId: "NS.03", text: "Two" }],
    })).toContain("Each question may be answered once");
  });

  it("should accept NS.01's other role and refuse an unknown role or a stray key", () => {
    expect(needsSurveyAnswerSchema.safeParse({ questionId: "NS.01", role: "other" }).success).toBe(true);
    expect(needsSurveyAnswerSchema.safeParse({ questionId: "NS.01", role: "wholesaler" }).success).toBe(false);
    expect(needsSurveyAnswerSchema.safeParse({ questionId: "NS.01", role: "buyer", text: "x" }).success).toBe(false);
  });

  it("should require a sector or an other on NS.02 and stay inside the vocabulary", () => {
    expect(needsSurveyAnswerSchema.safeParse({ questionId: "NS.02", sectors: [] }).success).toBe(false);
    expect(needsSurveyAnswerSchema.safeParse({ questionId: "NS.02", sectors: [], other: "Ports" }).success).toBe(true);
    expect(needsSurveyAnswerSchema.safeParse({ questionId: "NS.02", sectors: ["ports"] }).success).toBe(false);
    expect(needsSurveyAnswerSchema.safeParse({
      questionId: "NS.02", sectors: [...INTERVIEW_SECTORS, "solar_hybrid"],
    }).success).toBe(false);
  });

  it("should bound text answers at 2,000 trimmed characters", () => {
    const answer = (text: string) => needsSurveyAnswerSchema.safeParse({ questionId: "NS.03", text });
    expect(answer("   ").success).toBe(false);
    expect(answer("a".repeat(NEEDS_SURVEY_TEXT_MAX_CHARS + 1)).success).toBe(false);
    const ok = answer("a".repeat(NEEDS_SURVEY_TEXT_MAX_CHARS));
    expect(ok.success).toBe(true);
    const trimmed = answer("  Looking for sizing help  ");
    expect(trimmed.success).toBe(true);
    expect(trimmed.success && trimmed.data.questionId === "NS.03" ? trimmed.data.text : null)
      .toBe("Looking for sizing help");
  });
});

describe("EBATT-723 Sprint 1 — needs-survey vocabularies", () => {
  it("should default ?audience= to user and accept only user or vendor", () => {
    const absent = needsSurveyAudienceSchema.safeParse(undefined);
    expect(absent.success && absent.data).toBe("user");
    expect(needsSurveyAudienceSchema.safeParse("vendor").success).toBe(true);
    expect(needsSurveyAudienceSchema.safeParse("admin").success).toBe(false);
    expect(needsSurveyAudienceSchema.safeParse("").success).toBe(false);
  });

  it("should list the seven channel roles in order, then other, with no duplicate", () => {
    expect(NEEDS_SURVEY_ROLE_CHOICES).toEqual([...INTERVIEW_CHANNEL_ROLES, "other"]);
    expect(NEEDS_SURVEY_ROLE_CHOICES).toHaveLength(8);
    expect(new Set(NEEDS_SURVEY_ROLE_CHOICES).size).toBe(NEEDS_SURVEY_ROLE_CHOICES.length);
  });

  it("should pin amendment A2's do_not_recontact in the offer evaluation order", () => {
    expect(NEEDS_SURVEY_OFFER_REASONS).toEqual([
      "off_home_site", "invited", "do_not_recontact", "no_open_cohort",
      "already_answered", "withdrawn", "gate_unconfirmed",
    ]);
  });
});

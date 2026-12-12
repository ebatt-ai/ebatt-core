/**
 * Registration-survey route contracts (EBATT-723 Sprint 1; PRD §7.11, §9.4). Route contracts, not
 * stored records (the respondent-bodies.ts rule): no `$def`, no table row, and every result names
 * its fields so a column added later cannot leak. Zod and types only, so the client library and
 * the card may `import type` from here.
 */
import { z } from "zod";
import type { InterviewConsentText } from "./content/consent-texts";
import type { NeedsSurveyAnswerKind } from "./content/bank-ns";
import { INTERVIEW_CHANNEL_ROLES, INTERVIEW_SECTORS, type InterviewSector } from "./vocab";

export const NEEDS_SURVEY_AUDIENCES = ["user", "vendor"] as const;
export type NeedsSurveyAudience = (typeof NEEDS_SURVEY_AUDIENCES)[number];
/** `?audience=`; absent means user (SPEC §2 decision 2). */
export const needsSurveyAudienceSchema = z.enum(NEEDS_SURVEY_AUDIENCES).default("user");

/** NS.01's choices: the seven channel roles (vocab.ts:20-23) or other. */
export const NEEDS_SURVEY_ROLE_CHOICES = [...INTERVIEW_CHANNEL_ROLES, "other"] as const;
export type NeedsSurveyRoleChoice = (typeof NEEDS_SURVEY_ROLE_CHOICES)[number];

export const NEEDS_SURVEY_TEXT_MAX_CHARS = 2_000;
export const NEEDS_SURVEY_OTHER_MAX_CHARS = 200;
/** Equals NS_QUESTIONS.length; a unit test pins it. */
export const NEEDS_SURVEY_MAX_ANSWERS = 5;
const CONSENT_VERSION_MAX_CHARS = 40;

/** Why `offer` is false, in evaluation order (SPEC §2 decision 3, amendment A2). */
export const NEEDS_SURVEY_OFFER_REASONS = [
  "off_home_site", "invited", "do_not_recontact", "no_open_cohort",
  "already_answered", "withdrawn", "gate_unconfirmed",
] as const;
export type NeedsSurveyOfferReason = (typeof NEEDS_SURVEY_OFFER_REASONS)[number];

const other = z.string().trim().min(1).max(NEEDS_SURVEY_OTHER_MAX_CHARS).optional();
const roleAnswer = z.object({
  questionId: z.literal("NS.01"), role: z.enum(NEEDS_SURVEY_ROLE_CHOICES), other,
}).strict();
const sectorsAnswer = z.object({
  questionId: z.literal("NS.02"),
  sectors: z.array(z.enum(INTERVIEW_SECTORS)).max(INTERVIEW_SECTORS.length),
  other,
}).strict().refine((a) => a.sectors.length > 0 || a.other !== undefined, {
  message: "Pick a sector or describe one",
});
const textAnswer = z.object({
  questionId: z.enum(["NS.03", "NS.04", "NS.05"]),
  text: z.string().trim().min(1).max(NEEDS_SURVEY_TEXT_MAX_CHARS),
}).strict();
export const needsSurveyAnswerSchema = z.union([roleAnswer, sectorsAnswer, textAnswer]);
export type NeedsSurveyAnswer = z.infer<typeof needsSurveyAnswerSchema>;

/** POST body: at least one answer, each question at most once. */
export const needsSurveySubmitSchema = z.object({
  consentTextVersion: z.string().min(1).max(CONSENT_VERSION_MAX_CHARS),
  answers: z.array(needsSurveyAnswerSchema).min(1).max(NEEDS_SURVEY_MAX_ANSWERS),
}).strict().refine(
  (body) => new Set(body.answers.map((a) => a.questionId)).size === body.answers.length,
  { message: "Each question may be answered once", path: ["answers"] },
);
export type NeedsSurveySubmitBody = z.infer<typeof needsSurveySubmitSchema>;

export interface NeedsSurveyQuestionView {
  id: string; order: number; rev: number; text: string; answerKind: NeedsSurveyAnswerKind;
}

/** GET result. Questions, choices and the notice travel only while offer is true. */
export interface NeedsSurveyView {
  audience: NeedsSurveyAudience;
  offer: boolean;
  reason: NeedsSurveyOfferReason | null;
  /** An active survey respondent exists for this account, so withdrawal is available. */
  answered: boolean;
  setVersion: string | null;
  questions: readonly NeedsSurveyQuestionView[];
  choices: { roles: readonly NeedsSurveyRoleChoice[]; sectors: readonly InterviewSector[] } | null;
  consentText: InterviewConsentText | null;
}

/** POST 201 result: the ids D1 returned from the answer INSERTs, never the ids that were sent. */
export interface NeedsSurveySubmitResult {
  setVersion: string;
  recordedQuestionIds: string[];
}

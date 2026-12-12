/**
 * The operator live-entry request body (EBATT-726 Sprint 2, SPEC §4.2, §5 S2). A route contract,
 * not a stored record (SPEC §6): nothing here is a schema `$def`. Amendment A5 refuses an interview
 * date after UTC tomorrow. The full-set, duplicate and text rules stay in `operatorEntryProblem`
 * (operator-entry.ts), which returns the codes this module only turns into sentences. Nothing here
 * logs, reads a database or echoes an answer value.
 */
import { z } from "zod";
import { ANSWER_TEXT_MAX_CHARS } from "./answer-writer";
import { INTERVIEW_BANK_GUIDE_IDS } from "./content/question-bank";
import type { OperatorEntryInput, OperatorEntryProblemCode } from "./operator-entry";
import { PROFILE_TEXT_MAX_CHARS } from "./respondent-bodies";
import {
  INTERVIEW_ANSWER_DISPOSITIONS, INTERVIEW_CALL_MEDIA, INTERVIEW_CHANNEL_ROLES,
  INTERVIEW_NOTICE_GIVEN_METHODS, INTERVIEW_SECTORS,
} from "./vocab";

export const OPERATOR_ENTRY_STANDARD = "EBATT-726";
/** A4 asks 12 core questions; the cap leaves room for a guide that grows, not for a second set. */
export const OPERATOR_ENTRY_ANSWERS_MAX = 40;
export const PRESENT_NAMES_MAX = 10;

const ID_MAX = 64;
const EMAIL_MAX = 254;
const CONSENT_VERSION_MAX_CHARS = 40;
/** The bank's id shape; `A4.1` must be a 400 `invalid_body` before the writer ever sees it. */
const QUESTION_ID = /^(A[1-7]|CC)\.\d{2}$/;
const profileText = z.string().trim().min(1).max(PROFILE_TEXT_MAX_CHARS);

/** The last accepted interview date: UTC today + 1 day, as YYYY-MM-DD (A5, as EBATT-721 A7). */
function interviewDateLimit(): string {
  return new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
}

/** True for YYYY-MM-DD that round-trips through Date: 2026-02-30 parses as 2026-03-02 and fails here. */
function isCalendarDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** YYYY-MM-DD that round-trips through Date; no deadline yet (the two below add their own). */
const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  // The ISO parser returns an Invalid Date for month 13, and `toISOString()` throws on one, so the
  // NaN guard must come first: `2026-13-01` is a 400, never a 500.
  .refine((value) => isCalendarDate(value), { message: "not a calendar date" });

/** A real calendar date that is not after UTC tomorrow (A5). */
const calendarDate = calendarDay
  .refine((value) => value <= interviewDateLimit(), { message: "interview date is in the future" });

/** The notice date carries its own message, so a 400 names the notice field (SPEC §4.3). */
const noticeGivenDate = calendarDay
  .refine((value) => value <= interviewDateLimit(), { message: "notice given date is in the future" });

/**
 * SPEC §5 S2's body with A5's rule folded into `calendarDate`. The annotation is the compile-time
 * proof that this contract and §4.1's `OperatorEntryInput` are one shape, and what `readReviewBody`
 * accepts; if TypeScript refuses it, fix a field here, never the interface S1 ships.
 *
 * The one-argument `ZodType<T>` also requires the input type to equal the output type. It holds
 * because this schema has no default, coerce, transform or preprocess, and the form is valid on zod
 * 3 and zod 4 (EBATT-744).
 *
 * EBATT-852: `noticeGiven` is required here (Sprint 3) and in `OperatorEntryInput` (Sprint 4), so
 * every live-entry consent row stores the operator's notice method and date.
 */
export const operatorEntrySchema: z.ZodType<OperatorEntryInput> = z.object({
  cohortId: z.string().min(1).max(ID_MAX),
  guideId: z.enum(INTERVIEW_BANK_GUIDE_IDS),
  consentTextVersion: z.string().min(1).max(CONSENT_VERSION_MAX_CHARS),
  consentAttested: z.literal(true),
  noticeGiven: z.object({
    method: z.enum(INTERVIEW_NOTICE_GIVEN_METHODS),
    date: noticeGivenDate,
  }).strict(),
  respondent: z.object({
    channelRole: z.enum(INTERVIEW_CHANNEL_ROLES),
    sectors: z.array(z.enum(INTERVIEW_SECTORS)).max(INTERVIEW_SECTORS.length),
    sectorOther: profileText.optional(),
    personName: profileText.optional(),
    organisationName: profileText.optional(),
    email: z.string().trim().toLowerCase().email().max(EMAIL_MAX).optional(),
    roleTitle: profileText.optional(),
    country: profileText.optional(),
  }).strict().refine((r) => r.sectors.length > 0 || r.sectorOther !== undefined,
    { message: "Name at least one sector or sectorOther", path: ["sectors"] }),
  interview: z.object({
    date: calendarDate,
    medium: z.enum(INTERVIEW_CALL_MEDIA),
    presentNames: z.array(profileText).min(1).max(PRESENT_NAMES_MAX),
  }).strict(),
  answers: z.array(z.object({
    questionId: z.string().regex(QUESTION_ID),
    disposition: z.enum(INTERVIEW_ANSWER_DISPOSITIONS),
    answerText: z.string().trim().max(ANSWER_TEXT_MAX_CHARS).optional(),
  }).strict()).min(1).max(OPERATOR_ENTRY_ANSWERS_MAX),
}).strict();

export type OperatorEntryBody = z.infer<typeof operatorEntrySchema>;

/** One operator-facing sentence per refusal code; no question text, no input value. */
export const OPERATOR_ENTRY_MESSAGES: Readonly<Record<OperatorEntryProblemCode, string>> = {
  duplicate_question: "Each question may appear once",
  question_not_in_set: "An answer names a question outside the guide's current set",
  answer_text_required: "An answered question needs answer text",
  answer_text_unexpected: "A declined or not-applicable answer carries no answer text",
  core_question_missing: "Every core question of the guide needs a disposition",
};

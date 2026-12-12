/**
 * Respondent-route request bodies and result shapes (EBATT-713 Sprint 5, SPEC §4.8, amendment A9).
 * A9 keeps every Zod schema in a module under `src/lib/interviews/`, never in a `route.ts`, so the
 * three write routes share one contract and a route file stays a thin check-order wrapper.
 *
 * These are ROUTE CONTRACTS, not stored records (SPEC §6): nothing here is a schema `$def`, and no
 * result type is a table row. The result types name only the fields a respondent route returns, so
 * a column added later cannot leak through a spread.
 *
 * Amendment A8 (provisional, pending the owner ruling) makes `guideId` OPTIONAL on an answer: it is
 * required only when the question id sits in more than one in-progress pinned set (`CC.01` is in
 * every guide's set), and the route answers 400 `guide_required` when it is missing there. The
 * owner question — does one closing answer count for both guides? — is carried into the as-built
 * entry, not decided here.
 *
 * No `any`, no Node builtin, no `db`, no logging: an answer body is the respondent's own words
 * (amendment A3; `withRespondent` owns the one error line).
 */
import { z } from "zod";
import { ANSWER_TEXT_MAX_CHARS } from "./answer-writer";
import type { InterviewBankGuideId } from "./content/bank-entry";
import { INTERVIEW_BANK_GUIDE_IDS } from "./content/question-bank";
import type { InterviewRespondentStage } from "./progress";
import type { InterviewResponse } from "./response-types";
import {
  INTERVIEW_ANSWER_DISPOSITIONS,
  INTERVIEW_CONSENT_MODES,
  INTERVIEW_SECTORS,
  type InterviewAnswerDisposition,
} from "./vocab";

/** The profile fields a respondent may state; the invitation supplies the rest (SPEC §4.1). */
export const PROFILE_TEXT_MAX_CHARS = 200;
const CONSENT_VERSION_MAX_CHARS = 40;
/** The bank's id shape; `A4.1` is a 400 `invalid_body`, `A1.01` is a 400 `question_not_in_set`. */
const QUESTION_ID = /^(A[1-7]|CC)\.\d{2}$/;

/**
 * `POST /me` body (SPEC §4.8). `strict()` is the contract: an unknown key is a 400 `invalid_body`,
 * never a silently dropped field. `modes` must name at least one mode and `sectors` may be empty
 * only when `sectorOther` is given — the route decides that pairing after parsing.
 */
export const respondentStartSchema = z
  .object({
    consentTextVersion: z.string().min(1).max(CONSENT_VERSION_MAX_CHARS),
    modes: z.array(z.enum(INTERVIEW_CONSENT_MODES)).min(1).max(INTERVIEW_CONSENT_MODES.length),
    sectors: z.array(z.enum(INTERVIEW_SECTORS)).max(INTERVIEW_SECTORS.length),
    sectorOther: z.string().trim().min(1).max(PROFILE_TEXT_MAX_CHARS).optional(),
    organisationName: z.string().trim().min(1).max(PROFILE_TEXT_MAX_CHARS).optional(),
    roleTitle: z.string().trim().min(1).max(PROFILE_TEXT_MAX_CHARS).optional(),
    country: z.string().trim().min(1).max(PROFILE_TEXT_MAX_CHARS).optional(),
  })
  .strict();
export type RespondentStartBody = z.infer<typeof respondentStartSchema>;

/**
 * `PUT /me/answers` body (SPEC §4.8, amendment A8). `guideId` is provisional (see the header):
 * when it is absent the writer decides between the one set that holds the id and `guide_required`.
 */
export const respondentAnswerSchema = z
  .object({
    questionId: z.string().regex(QUESTION_ID),
    disposition: z.enum(INTERVIEW_ANSWER_DISPOSITIONS),
    answerText: z.string().max(ANSWER_TEXT_MAX_CHARS).optional(),
    structured: z.record(z.string(), z.unknown()).optional(),
    guideId: z.enum(INTERVIEW_BANK_GUIDE_IDS).optional(),
  })
  .strict();
export type RespondentAnswerBody = z.infer<typeof respondentAnswerSchema>;

/** What a successful `POST /me` returns: the stage and the guides D1 stored, read back (A5). */
export interface RespondentStartResult {
  stage: InterviewRespondentStage;
  guides: { guideId: InterviewBankGuideId; bankVersion: string }[];
}

/** What a successful `PUT /me/answers` returns: A8's per-guide `remaining`, never reconciled with `total`. */
export interface RespondentAnswerResult {
  questionId: string;
  disposition: InterviewAnswerDisposition;
  remaining: string[];
  total: number;
}

/** What a successful `POST /me/complete` returns: `stage` is observed from the reload, never assumed. */
export interface RespondentCompleteResult {
  stage: InterviewRespondentStage;
  completedAt: string | null;
  guides: { guideId: InterviewBankGuideId; bankVersion: string; status: InterviewResponse["status"] }[];
}

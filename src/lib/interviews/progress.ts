/**
 * Interview progress over a respondent's pinned sets (EBATT-713 Sprint 3, SPEC §4.5, PRD §7.8).
 * Pure: no `db`, no I/O, no Node builtin, and no logging — none of these functions can see an email
 * or an answer text (amendment A3).
 *
 * `pinnedSets` throws rather than returning an empty set when the bank cannot serve a response's
 * `bankVersion`: a pin the content files no longer carry is a deploy-time bug, and answering
 * "nothing left to ask" would hide it. `bankSet` itself returns `null` and never throws.
 *
 * Amendment A8 (provisional, pending the owner ruling): `remainingQuestionIds` lists a common
 * question once per pinned set that lacks it, so a two-guide respondent can see
 * `remaining.length === coreQuestionCount + 1` (SPEC §4.5's dedupe and §5 case 2's arithmetic are
 * replaced at the gate pending the owner ruling; the owner question — does one closing answer count
 * for both guides? — is carried into the Sprint 5 as-built entry). `coreQuestionCount` stays a
 * distinct-id count, so the two numbers may legitimately differ.
 */
import { bankSet, type InterviewBankSet } from "./content/question-bank";
import { isConsentCurrent } from "./consent-queries";
import type { InterviewAnswer, InterviewConsent, InterviewResponse } from "./response-types";

export type InterviewRespondentStage = "consent" | "answering" | "complete";

export interface PinnedSet {
  responseId: string;
  status: InterviewResponse["status"];
  set: InterviewBankSet;
}

/** `bankSet(guideId, bankVersion)` per response; throws when the bank cannot serve the pin. */
export function pinnedSets(responses: readonly InterviewResponse[]): PinnedSet[] {
  return responses.map((response) => {
    const set = bankSet(response.guideId, response.bankVersion);
    if (set === null) {
      throw new Error(
        `interview bank cannot serve ${response.bankVersion} for response ${response.id}`,
      );
    }
    return { responseId: response.id, status: response.status, set };
  });
}

/** The SPEC §2 stage table, first match wins: complete even when the consent has lapsed. */
export function respondentStage(
  consent: InterviewConsent | null,
  responses: readonly InterviewResponse[],
): InterviewRespondentStage {
  if (responses.length > 0 && responses.every((response) => response.status === "complete")) {
    return "complete";
  }
  if (!isConsentCurrent(consent) || responses.length === 0) return "consent";
  return "answering";
}

/**
 * Core ids with no answer row in their response, any disposition counting as recorded (A8: guide
 * questions first, set by set, then the common question once per pinned set that lacks it).
 */
export function remainingQuestionIds(
  pinned: readonly PinnedSet[],
  answers: readonly Pick<InterviewAnswer, "responseId" | "questionId">[],
): string[] {
  const recorded = new Set(answers.map((answer) => `${answer.responseId}|${answer.questionId}`));
  const own: string[] = [];
  const common: string[] = [];
  for (const entry of pinned) {
    for (const question of entry.set.questions) {
      if (!question.core || recorded.has(`${entry.responseId}|${question.id}`)) continue;
      if (question.group === "CC") common.push(question.id);
      else own.push(question.id);
    }
  }
  return [...own, ...common];
}

/** Distinct core ids across the pinned sets: 12 for A4@2 alone, 18 for A3@1 + A4@2. */
export function coreQuestionCount(pinned: readonly PinnedSet[]): number {
  const ids = new Set<string>();
  for (const entry of pinned) {
    for (const question of entry.set.questions) {
      if (question.core) ids.add(question.id);
    }
  }
  return ids.size;
}

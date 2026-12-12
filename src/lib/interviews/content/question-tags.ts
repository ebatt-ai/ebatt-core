/**
 * Operator-only hypothesis tags (EBATT-710 Sprint 2, PRD §7.4). The tags are exactly the ones
 * docs/multi-tenancy/01-TENANT-ARCHETYPES.md §5 states: the H-ids on each guide's "Goal:" line and
 * the five question markers. No tag is invented; K-ids are not goals (A5's Goal line names K11 and
 * K12, but PRD §7.4 limits goals to H-ids). IC_S8 validates verdicts against
 * INTERVIEW_GUIDE_GOALS. This module must never be imported by a respondent-facing module
 * (question-bank.ts, respondent-view.ts); Sprint 5's transitive test enforces that.
 */
import "server-only";
import type {
  InterviewBankContentStatus, InterviewBankGuideId, InterviewQuestionEntry,
} from "./bank-entry";
import type { InterviewBankSet } from "./question-bank";

/** An H-id or an owner-decision id, as 01 §5 writes it. */
export type InterviewTagId = `H${number}` | `OD-${number}`;

/** The H-ids on each guide's "Goal:" line (01 §5); K-ids are not goals. */
export const INTERVIEW_GUIDE_GOALS: Readonly<Record<InterviewBankGuideId, readonly InterviewTagId[]>> = {
  A1: ["H2", "H7", "H8", "H10"], A2: ["H3", "H8", "H12"], A3: ["H1", "H4", "H7", "H11"],
  A4: ["H5", "H9"], A5: ["H6"], A6: ["H4"], A7: ["H4", "H11"],
};

/** Only the tags 01 §5 states. Everything else is empty for the owner (PRD §7.4). */
export const INTERVIEW_QUESTION_TAGS: Readonly<Record<string, readonly InterviewTagId[]>> = {
  "A4.08": ["H15"], "A4.09": ["OD-38"], "A4.10": ["OD-38"], "A4.11": ["OD-36"], "CC.01": ["H9"],
};

const NO_TAGS: readonly InterviewTagId[] = Object.freeze([]);

export interface OperatorBankQuestion extends InterviewQuestionEntry {
  tags: readonly InterviewTagId[];
}
export interface OperatorBankView {
  view: "operator";
  guideId: InterviewBankGuideId;
  version: string;
  currentVersion: string;
  artefacts: string | null;
  contentStatus: InterviewBankContentStatus;   // amendment A3
  goalHypotheses: readonly InterviewTagId[];
  questions: readonly OperatorBankQuestion[];
}

export function questionTags(questionId: string): readonly InterviewTagId[] {
  return INTERVIEW_QUESTION_TAGS[questionId] ?? NO_TAGS;   // [] when untagged
}

export function guideGoalHypotheses(guideId: InterviewBankGuideId): readonly InterviewTagId[] {
  return INTERVIEW_GUIDE_GOALS[guideId];
}

export function operatorBankView(set: InterviewBankSet): OperatorBankView {
  return {
    view: "operator",
    guideId: set.guideId,
    version: set.version,
    currentVersion: set.currentVersion,
    artefacts: set.artefacts,
    contentStatus: set.contentStatus,
    goalHypotheses: guideGoalHypotheses(set.guideId),
    questions: set.questions.map((entry) => ({ ...entry, tags: questionTags(entry.id) })),
  };
}

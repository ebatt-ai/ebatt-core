/**
 * The registration survey's questions (EBATT-723 Sprint 1; PRD §7.4, §9.4; owner decision S-7).
 * Guide NS, ids NS.01-NS.05, set NS@1. Text is PRD §9.4's draft word for word (open ruling R-7:
 * a correction is a new rev and a new set, never an edit in place). Every entry is optional
 * (`core: false`): the survey is not validation evidence and never counts toward the
 * validation-response completion tally. No tag and no hypothesis: nothing here may match H\d+,
 * K\d+ or OD-\d+.
 */
import type { InterviewGuideId } from "../vocab";

export const NS_GUIDE_ID = "NS" satisfies InterviewGuideId;
export const NS_SET_VERSION = "NS@1";

/** How a question is answered (PRD §9.4 "Answer" column). */
export type NeedsSurveyAnswerKind = "role" | "sectors" | "text";

export interface NeedsSurveyQuestion {
  id: string;
  order: number;
  rev: number;
  text: string;
  core: false;
  answerKind: NeedsSurveyAnswerKind;
}

const NS_ID = /^NS\.(\d{2})$/;

/** One optional question; order comes from the id so a line cannot disagree with itself. */
function ns(id: string, rev: number, text: string, answerKind: NeedsSurveyAnswerKind): NeedsSurveyQuestion {
  const match = NS_ID.exec(id);
  if (!match) throw new Error(`invalid needs-survey question id ${id}`);
  return Object.freeze({ id, order: Number(match[1]), rev, text, core: false, answerKind });
}

export const NS_QUESTIONS: readonly NeedsSurveyQuestion[] = [
  ns("NS.01", 1, "What does your firm do?", "role"),
  ns("NS.02", 1, "Which sectors do you serve?", "sectors"),
  ns("NS.03", 1, "What brought you to eBatt today?", "text"),
  ns("NS.04", 1, "What do you use today for sizing or quoting?", "text"),
  ns("NS.05", 1, "What would this have to do for you to pay for it?", "text"),
];

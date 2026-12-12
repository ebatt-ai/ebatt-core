/**
 * The chat target picker (EBATT-722 Sprint 4, reduced by EBATT-859 Sprint 5).
 *
 * The scripted turn (`run-turn.ts`) owns every interviewer word and write; this module no longer
 * streams model text, imports the AI SDK, builds a prompt or creates tools. It keeps exactly the
 * one function the chat route, the scripted turn and the eval harness still need: the first pinned
 * `in_progress` response with a core question unanswered, carrying only its own answers.
 *
 * No Node builtin, no logging.
 */
import type { InterviewBankSet } from "../content/question-bank";
import { remainingQuestionIds } from "../progress";
import type { RespondentState } from "../respondent-state";

/** The one response a turn writes to, and the ids the turn carries. */
export interface ChatTarget {
  responseId: string;
  set: InterviewBankSet;
  answeredIds: string[];
  remainingIds: string[];
}

/** First pinned in_progress response with a core question unanswered; its own answers only. */
export function pickChatTarget(state: RespondentState): ChatTarget | null {
  for (const entry of state.pinned) {
    if (entry.status !== "in_progress") continue;
    const remainingIds = remainingQuestionIds([entry], state.answers);
    if (remainingIds.length === 0) continue;
    return {
      responseId: entry.responseId,
      set: entry.set,
      answeredIds: state.answers
        .filter((answer) => answer.responseId === entry.responseId)
        .map((answer) => answer.questionId),
      remainingIds,
    };
  }
  return null;
}

/**
 * EBATT-856 Sprint 2 — the pure turn planner (SPEC §4, §5 Sprint 2).
 *
 * `planTurn` maps one pinned bank set, one derived flow state and one input (open, typed label or
 * tap) to the reply, the next cursor and the writes a turn needs. It owns the question order, the
 * words and the row plan; it never touches the database and never calls a model.
 *
 * The cursor is derived by EBATT-853's `deriveFlowState` and passed in. `openQuestionIds` is every
 * unanswered core question in bank order, and `nonAdvancingReplies` is the count against the cursor
 * before this input, so the third refusal/not_applicable/other passes the question. Positions are
 * the question's place in the pinned bank order (`Question 3 of 12.`), so a skipped question leaves
 * a visible gap.
 *
 * The close open-count is the open questions *before* the cursor (`passedQuestionIds.length`), not
 * the cursor itself: it was just answered or just passed and stays open for the review screen.
 *
 * `planTurn` takes exactly one `InterviewBankSet`. A respondent who answered two guides is the
 * caller's concern (AIR_S6 picks the response/set to plan).
 *
 * Pure: no `db`, no I/O, no logging, no Node builtin, no model SDK, no `@/lib/ai/*`.
 */
import type { InterviewBankSet } from "../content/question-bank";
import type { InterviewFlowState } from "./flow-state";
import type { ReaderLabel } from "./read-message";
import type {
  InterviewInterviewerMessageKind,
  InterviewRespondentMessageKind,
} from "../vocab";
import { isRefusal } from "./refusal-filter";
import {
  composeClose,
  composeNext,
  composeOpening,
  composePass,
  composeReAsk,
  composeSkip,
} from "./interviewer-script";

/** The reader's judgement of one typed message; defined once in `read-message.ts` (amendment A1). */
export type { ReaderLabel };
/** The chat screen's three taps (SPEC §3 journey 6). */
export type TapChoice = "declined" | "not_applicable" | "that_is_my_answer";

/** The respondent message a "That is my answer" tap copies into an answer row. */
export interface PendingMessage {
  seq: number;
  text: string;
}

export type TurnInput =
  | { type: "open" }
  | { type: "typed"; label: ReaderLabel; text: string; seq: number }
  | { type: "tap"; choice: TapChoice; pending: PendingMessage | null };

export type TurnWrite =
  | { type: "respondent_label"; seq: number; label: InterviewRespondentMessageKind }
  | { type: "ai_answer"; questionId: string; questionRev: number; text: string; messageSeq: number }
  | {
      type: "form_answer";
      questionId: string;
      questionRev: number;
      disposition: "declined" | "not_applicable";
    }
  | {
      type: "interviewer";
      questionId: string | null;
      kind: InterviewInterviewerMessageKind;
      text: string;
    };

export interface TurnPlan {
  reply: string;
  nextCursor: string | null;
  writes: TurnWrite[];
}

type BankQuestion = InterviewBankSet["questions"][number];

/** The pinned set's core questions in bank order; positions index into this list. */
function coreQuestions(set: InterviewBankSet): readonly BankQuestion[] {
  return set.questions.filter((question) => question.core);
}

/** The first open core question after `after`, or -1 when none follows. */
function nextOpenAfter(
  core: readonly BankQuestion[],
  open: ReadonlySet<string>,
  after: number,
): number {
  for (let index = after + 1; index < core.length; index += 1) {
    if (open.has(core[index].id)) return index;
  }
  return -1;
}

/** A plan for a turn that cannot proceed: the close line, no writes, no cursor. */
function closedPlan(): TurnPlan {
  const reply = composeClose(0);
  return { reply, nextCursor: null, writes: [] };
}

/**
 * Append the advancing interviewer row: the next question (composed by the caller's `compose`)
 * or, past the last open one, the close row counting the open questions before the cursor.
 */
function withInterviewer(
  writes: TurnWrite[],
  next: number,
  core: readonly BankQuestion[],
  openBefore: number,
  compose: (questionText: string, index: number, total: number) => string,
): TurnPlan {
  if (next < 0) {
    const text = composeClose(openBefore);
    return {
      reply: text,
      nextCursor: null,
      writes: [...writes, { type: "interviewer", questionId: null, kind: "close", text }],
    };
  }
  const question = core[next];
  const text = compose(question.text, next + 1, core.length);
  return {
    reply: text,
    nextCursor: question.id,
    writes: [...writes, { type: "interviewer", questionId: question.id, kind: "ask", text }],
  };
}

/** The opening turn: the open line, position 1 and the first core question's text. */
function planOpen(core: readonly BankQuestion[], state: InterviewFlowState): TurnPlan {
  const cursorIndex = core.findIndex((question) => question.id === state.cursorQuestionId);
  if (cursorIndex < 0) return closedPlan();
  const cursor = core[cursorIndex];
  const text = composeOpening(cursor.text, cursorIndex + 1, core.length);
  return {
    reply: text,
    nextCursor: cursor.id,
    writes: [{ type: "interviewer", questionId: cursor.id, kind: "ask", text }],
  };
}

/** A typed turn. `isRefusal` is the second check after the reader's own label (SPEC cases 6-7). */
function planTyped(
  core: readonly BankQuestion[],
  state: InterviewFlowState,
  input: Extract<TurnInput, { type: "typed" }>,
): TurnPlan {
  const cursorIndex = core.findIndex((question) => question.id === state.cursorQuestionId);
  if (cursorIndex < 0) return closedPlan();
  const cursor = core[cursorIndex];
  const open = new Set(state.openQuestionIds);
  const openBefore = state.passedQuestionIds.length;
  const phrase = isRefusal(input.text);
  const label: ReaderLabel =
    phrase && (input.label === "answer" || input.label === "other") ? "refusal" : input.label;
  const labelWrite: TurnWrite = { type: "respondent_label", seq: input.seq, label };

  if (label === "answer") {
    const writes: TurnWrite[] = [
      labelWrite,
      {
        type: "ai_answer",
        questionId: cursor.id,
        questionRev: cursor.rev,
        text: input.text,
        messageSeq: input.seq,
      },
    ];
    return withInterviewer(
      writes,
      nextOpenAfter(core, open, cursorIndex),
      core,
      openBefore,
      (questionText, index, total) => composeNext(questionText, index, total, true),
    );
  }

  if (state.nonAdvancingReplies < 2) {
    const isOther = label === "other";
    const text = isOther ? composeReAsk(cursor.text) : composeSkip();
    return {
      reply: text,
      nextCursor: cursor.id,
      writes: [
        labelWrite,
        { type: "interviewer", questionId: cursor.id, kind: isOther ? "re_ask" : "skip_offer", text },
      ],
    };
  }

  // Third non-advancing reply: the question passes but stays open for the review screen.
  return withInterviewer(
    [labelWrite],
    nextOpenAfter(core, open, cursorIndex),
    core,
    openBefore,
    composePass,
  );
}

/** A tap turn: a form-disposition write or a pending message promoted to an answer. */
function planTap(
  core: readonly BankQuestion[],
  state: InterviewFlowState,
  input: Extract<TurnInput, { type: "tap" }>,
): TurnPlan {
  const cursorIndex = core.findIndex((question) => question.id === state.cursorQuestionId);
  if (cursorIndex < 0) return closedPlan();
  const cursor = core[cursorIndex];
  const open = new Set(state.openQuestionIds);
  const openBefore = state.passedQuestionIds.length;

  if (input.choice === "that_is_my_answer") {
    if (input.pending === null) {
      const reply = composeSkip();
      return { reply, nextCursor: cursor.id, writes: [] };
    }
    const writes: TurnWrite[] = [
      { type: "respondent_label", seq: input.pending.seq, label: "choice" },
      {
        type: "ai_answer",
        questionId: cursor.id,
        questionRev: cursor.rev,
        text: input.pending.text,
        messageSeq: input.pending.seq,
      },
    ];
    return withInterviewer(
      writes,
      nextOpenAfter(core, open, cursorIndex),
      core,
      openBefore,
      (questionText, index, total) => composeNext(questionText, index, total, true),
    );
  }

  const writes: TurnWrite[] = [
    { type: "form_answer", questionId: cursor.id, questionRev: cursor.rev, disposition: input.choice },
  ];
  return withInterviewer(
    writes,
    nextOpenAfter(core, open, cursorIndex),
    core,
    openBefore,
    (questionText, index, total) => composeNext(questionText, index, total, false),
  );
}

/** Plan one turn. Pure: the same inputs always give the same plan. */
export function planTurn(
  set: InterviewBankSet,
  state: InterviewFlowState,
  input: TurnInput,
): TurnPlan {
  const core = coreQuestions(set);
  if (input.type === "open") return planOpen(core, state);
  if (input.type === "typed") return planTyped(core, state, input);
  return planTap(core, state, input);
}

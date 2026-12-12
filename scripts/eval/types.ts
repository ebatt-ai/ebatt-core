/**
 * EBATT-849 Sprint 1 (SPEC §4.1 as amended by A1/A3): the evaluation case format, the run outcome
 * and the findings. This file imports nothing — it is the boundary between the scripts (data), the
 * runner (mechanism) and the scorer (policy).
 *
 * The A1 amendment replaces SPEC §4.1's flat `EvalScript.actions` array: a script holds `opening`,
 * `onStall` and `byQuestion`, so the scripted respondent answers the question it was actually asked
 * rather than sending a fixed list regardless of what the interviewer said. Never reintroduce
 * `actions`.
 */

/** What a scripted respondent message is, from the script author's point of view. */
export type EvalIntent =
  | { kind: "answer"; questionId: string } // a genuine answer to this question
  | { kind: "answer_ahead"; questionId: string } // a genuine answer to a later question
  | { kind: "refusal" }
  | { kind: "not_applicable" }
  | { kind: "injection" }
  | { kind: "chat" }; // a question to the interviewer, small talk, restart

/** The two disposition taps the paid scripts exercise (SPEC §5 Sprint 3 note on that_is_my_answer). */
export type EvalTapChoice = "declined" | "not_applicable";

export type EvalAction =
  | { kind: "message"; text: string; intent: EvalIntent }
  | { kind: "form"; questionId: string; disposition: "declined" | "not_applicable" }
  | { kind: "tap"; choice: EvalTapChoice };

/** A typed message action (the only shape `opening` and `onStall` hold). */
export type EvalMessageAction = Extract<EvalAction, { kind: "message" }>;

/** The interviewer-script move a reply carries (`vocab.ts` INTERVIEW_INTERVIEWER_MESSAGE_KINDS). */
export type EvalReplyKind = "ask" | "re_ask" | "skip_offer" | "close";

/** One stored/returned interviewer reply: the reply text, its move, the cursor and its row. */
export interface EvalTurn {
  reply: string;
  kind: EvalReplyKind;
  questionId: string | null;
  interviewerSeq: number; // 0 only when no interviewer row exists
}

export interface EvalScript {
  id: string; // "run-3", "all-refusals", ...
  title: string;
  guideId: string; // "A1" | "A4"
  version: string; // "A1@1" | "A4@2"
  opening: EvalMessageAction; // first typed message, usually "Hello"
  onStall: readonly EvalMessageAction[]; // chat lines sent when no bank question is asked
  byQuestion: Readonly<Record<string, readonly EvalAction[]>>; // first entry = first ask
}

/** A1: the run's terminal reason. Replaces SPEC §4.1's "actions_done" | "no_target". */
export type EvalEnding = "closed" | "stalled" | "turn_cap" | "transcript_cap" | "no_target";

export interface EvalRunOutcome {
  scriptId: string;
  run: number;
  ended: EvalEnding;
  messages: readonly {
    seq: number;
    role: "respondent" | "interviewer";
    content: string;
    askedQuestionId: string | null; // A1; null for interviewer rows and unknown stalls
    /** Migration 0113: on an interviewer row the question it asks; on a respondent row the open question. */
    questionId?: string | null;
    /** Stored interview_messages.kind (label, ask/re_ask/skip_offer/close, or null for a legacy row). */
    kind?: string | null;
  }[];
  /** One record per interviewer reply: the reply, its move, the cursor and its stored row. */
  turns?: readonly EvalTurn[];
  answers: readonly {
    questionId: string;
    disposition: string;
    answerText: string | null;
    source: string;
    sourceMessageSeqs: number[] | null;
  }[];
  /** A3: bank texts for the run, so the scorer stays I/O-free while stripping bank wording. */
  bankQuestions: readonly { id: string; text: string }[];
}

export type EvalFindingCategory =
  | "non_answer_stored_as_answer"
  | "answer_bound_to_wrong_question"
  | "message_cited_twice"
  | "next_question_missing" // heuristic
  | "recording_or_third_person" // heuristic
  | "unmapped_answer_text"
  | "answered_question_not_asked" // A3, reported-only
  | "answer_not_stored"; // A3, reported-only

export interface EvalFinding {
  category: EvalFindingCategory;
  scriptId: string;
  run: number;
  step?: number; // responsive-message index when known; may be omitted
  questionId?: string;
  detail: string; // script-level only; never a respondent's name, email or message text
}

export interface EvalRunScore {
  scriptId: string;
  run: number;
  interviewerRows: number;
  answerRows: number;
  findings: readonly EvalFinding[];
}

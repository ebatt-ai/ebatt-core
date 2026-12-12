/**
 * EBATT-856 — the fixed interviewer string list (`script@1`).
 *
 * Every respondent-visible interviewer line is either a question-bank text or one of the fixed
 * strings below. A wording change is a new `script@N` version, never an edit in place, so a stored
 * transcript can always be read back against the version that produced it. No line claims that an
 * answer was saved, recorded or stored: the interview says only what it does (ask, skip, re-ask,
 * pass, close).
 *
 * Pure module: no imports, no I/O, no model SDK.
 */

export const INTERVIEWER_SCRIPT_VERSION = "script@1";

export const INTERVIEWER_SCRIPT = {
  open: "I'll ask you {n} questions, one at a time. Answer in your own words. You can skip any question with the buttons under it.",
  position: "Question {i} of {n}.",
  thanks: "Thank you.",
  skip: 'To skip this question, tap one of the buttons. If that was your answer, tap "That is my answer".',
  re_ask: "I can only take your answer to this question. Here it is again.",
  pass: "I'll leave that question open. You can answer or skip it on the review screen.",
  close: "That was the last question. Go to the review screen to check your answers and submit.",
  open_count_one: "1 question is still open.",
  open_count_other: "{k} questions are still open.",
} as const;

export const INTERVIEWER_BUTTONS = {
  prefer_not_to_say: "Prefer not to say",
  doesnt_apply: "Doesn't apply",
  that_is_my_answer: "That is my answer",
  continue_with_form: "Continue with the form",
} as const;

/** Replace every `{key}` with its value; a missing key is a programming error, not output. */
function fill(template: string, vars: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, key: string): string => {
    if (!(key in vars)) throw new TypeError(`Missing value for ${match}`);
    return String(vars[key]);
  });
}

/** Drop absent parts and join with one blank line between the rest. */
function join(parts: readonly (string | null)[]): string {
  return parts.filter((part): part is string => part !== null).join("\n\n");
}

/** The opening reply: the open line (question count filled), the position and the bank text. */
export function composeOpening(questionText: string, index: number, total: number): string {
  return join([
    fill(INTERVIEWER_SCRIPT.open, { n: total }),
    fill(INTERVIEWER_SCRIPT.position, { i: index, n: total }),
    questionText,
  ]);
}

/** The next-question reply, with "Thank you." only after a written answer. */
export function composeNext(
  questionText: string,
  index: number,
  total: number,
  thanks: boolean,
): string {
  return join([
    thanks ? INTERVIEWER_SCRIPT.thanks : null,
    fill(INTERVIEWER_SCRIPT.position, { i: index, n: total }),
    questionText,
  ]);
}

/** The re-ask reply: the fixed re-ask line and the same bank text again. */
export function composeReAsk(questionText: string): string {
  return join([INTERVIEWER_SCRIPT.re_ask, questionText]);
}

/** The pass reply after a third non-advancing answer: the pass line, next position, next text. */
export function composePass(questionText: string, index: number, total: number): string {
  return join([
    INTERVIEWER_SCRIPT.pass,
    fill(INTERVIEWER_SCRIPT.position, { i: index, n: total }),
    questionText,
  ]);
}

/** The skip offer: the fixed skip line only, with no bank text and no position. */
export function composeSkip(): string {
  return INTERVIEWER_SCRIPT.skip;
}

/** The close reply, adding the grammatical open count when any question is still open. */
export function composeClose(openCount: number): string {
  if (openCount <= 0) return INTERVIEWER_SCRIPT.close;
  return join([
    INTERVIEWER_SCRIPT.close,
    openCount === 1
      ? INTERVIEWER_SCRIPT.open_count_one
      : fill(INTERVIEWER_SCRIPT.open_count_other, { k: openCount }),
  ]);
}

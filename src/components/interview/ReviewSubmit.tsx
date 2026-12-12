"use client";

/**
 * EBATT-716 Sprint 7 (SPEC §3 step 6, §4.4, §5 S6 cases 1-4; A6, A8, A9): the review and submit
 * screen. It lists every screen with the state the server's own view holds, offers `Change` back
 * to that exact screen, and sends `POST /me/complete` from one disabled-while-pending button.
 *
 * A6: the open-screen list after a 409 `questions_remaining` is computed from `props.me`
 * (`answerFor(me, screen) === null`), never from `details.remaining` ids — `CC.01` appears once per
 * guide, so bare ids cannot be mapped back to positions. EBATT-850: A8's rule that no guide id,
 * question id or bank version is rendered still holds, but a row now renders its position, its
 * state label, the bank's question text and (for an answered row) the stored words. A9: every
 * control is at least 44 px tall (`min-h-[44px]`, the same 44 px `min-h-11` names).
 *
 * A 200 renders nothing here: the client re-renders from the reloaded stage, so this component
 * never claims an answer set was submitted, approved or withdrawn.
 *
 * EBATT-727: `ArtefactUpload` renders the optional file panel with `questionId={null}` above the
 * submit button; it renders nothing unless the respondent consented to upload, and it never blocks
 * the submit.
 */
import { useState } from "react";
import ArtefactUpload from "./ArtefactUpload";
import { buttonClassName } from "@/components/ui/control-classes";
import { answerFor, screenLabel, storedAnswerText } from "@/lib/interviews/interview-screens";
import type { CompleteCall } from "@/lib/interviews/interview-api";
import type { InterviewAnswerView, InterviewScreen } from "@/lib/interviews/interview-screens";
import type { RespondentMeView } from "@/lib/interviews/respondent-state"; // import type ONLY
import { CARD_CLASS, INSET_CLASS, MUTED_CLASS } from "./card-class";

export const REVIEW_HEADING = "Review your answers";
export const SUBMIT_LABEL = "Submit my answers";
export const NO_CHANGE_AFTER = "After you submit, you cannot change your answers on this page.";
export const OPEN_HEADING = "Some questions are still open:";
export const CHANGE_LABEL = "Change";
export const SHOW_ALL_LABEL = "Show all";
export const SHOW_LESS_LABEL = "Show less";
/** About four lines in the max-w-2xl review column; one named place to change it. */
const PREVIEW_CHARS = 280;

/** Every stored disposition's review-row word; the Record is exhaustive over the union at compile time. */
const STATE_LABELS: Record<InterviewAnswerView["disposition"], string> = {
  answered: "Answered",
  declined: "Prefer not to say",
  not_applicable: "Doesn't apply",
};

/** The review row's state word; a decline and a "does not apply" are distinct from an open screen. */
export function stateLabel(answer: InterviewAnswerView | null): string {
  if (answer === null) return "Not answered";
  return STATE_LABELS[answer.disposition];
}

/** The server's refusal: the failure alert carries the server's own sentence. */
export interface SubmitFailure {
  message: string;
  open: boolean;
}

export interface ReviewSubmitProps {
  me: RespondentMeView;
  screens: readonly InterviewScreen[];
  onEdit: (index: number) => void;
  onSubmit: () => Promise<CompleteCall>;
}

/**
 * The stored words. A long answer initially renders a character preview with an ellipsis; the
 * full stored text is still held in `props.text` and is rendered when "Show all" is pressed.
 */
function AnswerText(props: { text: string }): React.ReactElement {
  const [expanded, setExpanded] = useState(false);
  const truncated = props.text.length > PREVIEW_CHARS;
  const shown = truncated && !expanded
    ? `${props.text.slice(0, PREVIEW_CHARS).trimEnd()}…`
    : props.text;
  return (
    <div className="mt-1">
      <p className="whitespace-pre-wrap break-words text-ink-2">{shown}</p>
      {truncated ? (
        <button type="button" aria-expanded={expanded}
          className={buttonClassName({ variant: "secondary", size: "sm" })}
          onClick={() => setExpanded((value) => !value)}>
          {expanded ? SHOW_LESS_LABEL : SHOW_ALL_LABEL}
        </button>
      ) : null}
    </div>
  );
}

/**
 * One row: the position, its state, the bank's question text, an answered row's stored words and
 * the `Change` control. A8's rule, that no guide id, question id or bank version is rendered, holds.
 */
function ReviewRow(props: {
  index: number;
  total: number;
  question: string;
  answer: InterviewAnswerView | null;
  onEdit: () => void;
}): React.ReactElement {
  const stored = storedAnswerText(props.answer);
  return (
    <li className="border-b border-rim-hair py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-ink">{screenLabel(props.index, props.total)}</span>
        <span className="text-ink">{stateLabel(props.answer)}</span>
        <button type="button" className={buttonClassName({ variant: "secondary", size: "sm" })} onClick={props.onEdit}>
          {CHANGE_LABEL}
        </button>
      </div>
      <p className="mt-2 text-ink">{props.question}</p>
      {stored === null ? null : <AnswerText text={stored} />}
    </li>
  );
}

/** The screens still open, derived from `props.me` only (A6). */
function openScreens(props: {
  me: RespondentMeView;
  screens: readonly InterviewScreen[];
}): { index: number; total: number }[] {
  return props.screens.flatMap((screen, index) =>
    answerFor(props.me, screen) === null ? [{ index, total: props.screens.length }] : []);
}

export default function ReviewSubmit(props: ReviewSubmitProps): React.ReactElement {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SubmitFailure | null>(null);
  const submit = async (): Promise<void> => {
    setPending(true);
    const call = await props.onSubmit();
    setFailure(call.ok ? null : { message: call.message, open: call.code === "questions_remaining" });
    setPending(false);
  };
  const open = openScreens({ me: props.me, screens: props.screens });
  return (
    <main className="container mx-auto max-w-2xl px-4 py-12">
      <div className={CARD_CLASS}>
        <h1 className="text-2xl text-ink-bright">{REVIEW_HEADING}</h1>
        <ul className="mt-6">
          {props.screens.map((screen, index) => (
            <ReviewRow key={`${screen.guideId}|${screen.question.id}`} index={index}
              total={props.screens.length} question={screen.question.text}
              answer={answerFor(props.me, screen)} onEdit={() => props.onEdit(index)} />
          ))}
        </ul>
        <p className={`mt-6 ${MUTED_CLASS}`}>{NO_CHANGE_AFTER}</p>
        <ArtefactUpload questionId={null} />
        <button type="button" className={buttonClassName({ variant: "primary" })} onClick={() => void submit()}
          disabled={pending}>
          {SUBMIT_LABEL}
        </button>
        {failure === null ? null : (
          <div role="alert" className={`${INSET_CLASS} mt-6`}>
            <p className="text-fault">{failure.message}</p>
            {failure.open ? (
              <>
                <p className="mt-3 text-ink">{OPEN_HEADING}</p>
                <ul className="mt-2 list-disc pl-5 text-ink">
                  {open.map((row) => (
                    <li key={row.index}>{screenLabel(row.index, row.total)}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        )}
      </div>
    </main>
  );
}

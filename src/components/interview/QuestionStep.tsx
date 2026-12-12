"use client";

/**
 * EBATT-716 Sprint 5 (SPEC §3 step 5, §4.4 props verbatim, §5 S5 cases 1-8; A5, A8, A9):
 * one question on one screen. UI only — the draft, the save state machine and A5's "Saved means
 * what D1 holds" rules live in `useAnswerDraft` (A11), so this file renders and navigates and
 * never decides what is saved.
 *
 * A8: the screen renders the position label and the question text only. No `guideId`,
 * `question.id`, `bankVersion`, `setVersion` or `contentStatus` reaches the DOM (component case 10
 * asserts `container.textContent`).
 *
 * A9: the textarea is labelled, exactly `Your answer`, and carries `text-base` (16 px, so iOS does
 * not zoom when it takes focus); every control is at least 44 px tall (`min-h-[44px]`, the same
 * 44 px `min-h-11` names).
 *
 * "Prefer not to say" sends the decline through the same one-PUT path, so a blur and a click
 * cannot race into two writes, and the note changes without moving the respondent.
 *
 * The review affordance shipped in Sprint 7 (`ReviewSubmit`, SPEC S6 case 8): `Review answers`
 * renders from every screen, and the last screen's `Next` reaches the same view instead of
 * navigating past the final screen. Both await `saveIfChanged`, so the draft reaches D1 before the
 * review list is built from the reloaded view.
 *
 * EBATT-727: `ArtefactUpload` renders the optional file panel under the actions; it renders nothing
 * unless the respondent consented to upload, and it is keyed per screen so a chosen file never
 * carries to the next question.
 */
import Link from "next/link";
import ArtefactUpload from "./ArtefactUpload";
import { buttonClassName, fieldClassName, toneTextClassName } from "@/components/ui/control-classes";
import { INTERVIEW_ANSWER_MAX_CHARS } from "@/lib/interviews/interview-api"; // runtime: allowed (A3)
import { screenLabel } from "@/lib/interviews/interview-screens";            // runtime: allowed (A3)
import { useAnswerDraft } from "@/hooks/useAnswerDraft";
import type { AnswerCall } from "@/lib/interviews/interview-api";
import type { InterviewAnswerView, InterviewScreen } from "@/lib/interviews/interview-screens";
import type { RespondentAnswerBody } from "@/lib/interviews/respondent-bodies"; // import type ONLY
import type { UseAnswerDraft } from "@/hooks/useAnswerDraft";
import { ALERT_CLASS, CARD_CLASS, MUTED_CLASS } from "./card-class";

const TEXTAREA_ID = "answer-text";
const TEXTAREA_LABEL = "Your answer";
const CLEARED_SAVED =
  "Your earlier answer is still saved. Choose 'Prefer not to say' to replace it.";
const SIGN_IN_HREF = "/auth/login?returnTo=%2Finterview";

export interface QuestionStepProps {
  screens: readonly InterviewScreen[];
  index: number;
  answer: InterviewAnswerView | null;
  onSave: (body: RespondentAnswerBody) => Promise<AnswerCall>;
  onNavigate: (index: number) => void;
  onReview: () => void;
}

/** A8: the position and the question text, nothing else. */
function ScreenHead(props: { index: number; total: number; text: string }): React.ReactElement {
  return (
    <header>
      <p className={MUTED_CLASS}>{screenLabel(props.index, props.total)}</p>
      <h1 className="mt-2 text-2xl text-ink-bright">{props.text}</h1>
    </header>
  );
}

/**
 * The state line. "Saved" renders only while the draft equals the text D1 holds (A5), never while
 * a PUT is in flight. A refusal is one `role="alert"` paragraph with the server's own sentence.
 */
function SaveNote({ draft }: { draft: UseAnswerDraft }): React.ReactElement | null {
  if (draft.failure !== null) {
    return (
      <p role="alert" className={ALERT_CLASS}>
        Not saved: {draft.failure.message}
        {draft.failure.status === 401 ? (
          <> <Link href={SIGN_IN_HREF} className={buttonClassName({ variant: "secondary" })}>Sign in again</Link></>
        ) : null}
      </p>
    );
  }
  if (draft.clearedSaved) return <p className={`mt-3 ${MUTED_CLASS}`}>{CLEARED_SAVED}</p>;
  if (draft.skipped === "declined" && draft.draft === "") {
    return <p className={`mt-3 ${MUTED_CLASS}`}>You chose not to answer</p>;
  }
  if (draft.skipped === "not_applicable" && draft.draft === "") {
    return <p className={`mt-3 ${MUTED_CLASS}`}>You chose &quot;Doesn&apos;t apply&quot;</p>;
  }
  if (draft.saveState === "saved") return <p className={`mt-3 ${toneTextClassName("ok")}`}>Saved</p>;
  if (draft.saveState === "unsaved") return <p className={`mt-3 ${toneTextClassName("warn")}`}>Unsaved changes</p>;
  return null;
}

/** The five controls, in SPEC §3 step 5's order; Back is disabled on the first screen. */
function StepActions(props: {
  first: boolean;
  onBack: () => void;
  onNext: () => void;
  onReview: () => void;
  onDecline: () => void;
  onNotApplicable: () => void;
}): React.ReactElement {
  return (
    <div className="mt-6 flex flex-wrap gap-3">
      <button type="button" className={buttonClassName({ variant: "secondary" })} onClick={props.onDecline}>
        Prefer not to say
      </button>
      <button type="button" className={buttonClassName({ variant: "secondary" })} onClick={props.onNotApplicable}>
        Doesn&apos;t apply
      </button>
      <button type="button" className={buttonClassName({ variant: "secondary" })} onClick={props.onBack} disabled={props.first}>
        Back
      </button>
      <button type="button" className={buttonClassName({ variant: "primary" })} onClick={props.onNext}>
        Next
      </button>
      <button type="button" className={buttonClassName({ variant: "secondary" })} onClick={props.onReview}>
        Review answers
      </button>
    </div>
  );
}

export default function QuestionStep(props: QuestionStepProps): React.ReactElement {
  const screen = props.screens[props.index];
  const draft = useAnswerDraft({ screen, answer: props.answer, onSave: props.onSave });

  const next = async (): Promise<void> => {
    if (!(await draft.saveIfChanged())) return;
    if (props.index + 1 >= props.screens.length) props.onReview();
    else props.onNavigate(props.index + 1);
  };
  const back = async (): Promise<void> => {
    if (await draft.saveIfChanged()) props.onNavigate(props.index - 1);
  };
  const review = async (): Promise<void> => {
    if (await draft.saveIfChanged()) props.onReview();
  };

  return (
    <main className="container mx-auto max-w-2xl px-4 py-12">
      <div className={CARD_CLASS}>
        <ScreenHead index={props.index} total={props.screens.length} text={screen.question.text} />
        <label htmlFor={TEXTAREA_ID} className="mt-6 block text-ink">{TEXTAREA_LABEL}</label>
        <textarea id={TEXTAREA_ID} className={`${fieldClassName()} mt-2 h-32 text-base`}
          maxLength={INTERVIEW_ANSWER_MAX_CHARS}
          value={draft.draft} onChange={(event) => draft.onChange(event.target.value)}
          onBlur={() => void draft.saveIfChanged()} />
        <SaveNote draft={draft} />
        <StepActions first={props.index === 0} onBack={() => void back()} onNext={() => void next()}
          onReview={() => void review()} onDecline={() => void draft.skip("declined")}
          onNotApplicable={() => void draft.skip("not_applicable")} />
        <ArtefactUpload key={`${screen.guideId}|${screen.question.id}`} questionId={screen.question.id} />
      </div>
    </main>
  );
}

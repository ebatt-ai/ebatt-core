"use client";

/**
 * EBATT-732 Sprint 5 (the spec's "Sprint 4", renumbered by A3; SPEC §3 step 3, §4.3, amendment A5):
 * the respondent's choice between the AI interviewer and the form, at stage `answering`.
 *
 * Rendered only when `interviewerOffered(me)` is true — stage `answering`, `ai` on offer and a
 * current consent naming `ai` — which needs the owner's release of `INTERVIEW_AI_MODE_RELEASED`
 * (A1). The wiring is therefore dark in production until that one-line flip; the component is
 * proven in jsdom (mode-choice.test.tsx, interview-client.test.tsx cases 3-9).
 *
 * A5 (Claim ↔ Effect): the one sentence says answers recorded either way appear on the form, which
 * is what the shared answer store delivers. It does not claim both routes record identical answers
 * (the model's one tool call does not guarantee that) and never says an answer was saved,
 * submitted or sent. Every string here is PROVISIONAL copy (A10), pinned by the component test.
 */

import { buttonClassName } from "@/components/ui/control-classes";
import { CARD_CLASS } from "./card-class";

/** The two ways a respondent can continue from this screen. Never a consent mode. */
export type InterviewAnswerMode = "chat" | "form";

/** SPEC §4.3; PROVISIONAL copy, pinned by mode-choice.test.tsx. */
const HEADING = "How would you like to answer?";
const CHAT_LABEL = "Answer with the AI interviewer";
const FORM_LABEL = "Answer with the form";
/** A5: the one sentence, replacing the spec's two-sentence promise. */
const SHARED_SENTENCE = "Answers recorded either way appear on the form.";

export interface ModeChoiceProps {
  /** `chat`: mount the AI chat screen; `form`: the existing question flow. */
  onChoose: (mode: InterviewAnswerMode) => void;
}

export default function ModeChoice(props: ModeChoiceProps): React.ReactElement {
  return (
    <main className="container mx-auto max-w-2xl px-4 py-12">
      <div className={CARD_CLASS}>
        <h1 className="text-2xl text-ink-bright">{HEADING}</h1>
        <p className="mt-2 text-ink">{SHARED_SENTENCE}</p>
        <div className="mt-6 flex flex-col gap-3">
          <button type="button" className={buttonClassName({ variant: "secondary", size: "lg" })}
            onClick={() => props.onChoose("chat")}>
            {CHAT_LABEL}
          </button>
          <button type="button" className={buttonClassName({ variant: "secondary", size: "lg" })}
            onClick={() => props.onChoose("form")}>
            {FORM_LABEL}
          </button>
        </div>
      </div>
    </main>
  );
}

"use client";

/**
 * EBATT-716 Sprint 4 (SPEC §3 step 3, §5 S4 cases 1-4; A7, A9): the consent notice a respondent at
 * stage `consent` reads before the sector step. Continue stores nothing — the only write on this
 * screen is the sector step's `POST /me` — so no string here says the interview has started.
 *
 * The notice is rendered word for word from the module that owns it; the mode control offers
 * exactly the modes `GET /me` reports, never the server-only `RESPONDENT_MODES_ON_OFFER`. A7's
 * banner and the renewal/mode copy are PROVISIONAL and pinned by consent-step.test.tsx. Imports
 * from `src/lib/interviews/` are whole-statement `import type` (A3).
 */
import { useState } from "react";
import { buttonClassName, choiceClassName, choiceControlClassName } from "@/components/ui/control-classes";
import type { InterviewConsentText } from "@/lib/interviews/content/consent-texts";
import type { InterviewConsentMode } from "@/lib/interviews/vocab";
import { ALERT_CLASS, CARD_CLASS, CHOICE_ROW_CLASS, MUTED_CLASS } from "./card-class";

/** A7, exact string; rendered whenever `legalStatus !== "approved"`. PROVISIONAL. */
const DRAFT_BANNER = "Draft notice: this wording has not been through legal review.";
/** SPEC §5 S4 case 4. PROVISIONAL. */
const RENEWAL_NOTE = "This notice has changed since you accepted it. Read it again before you continue.";
/** Every mode needs a label; `Record<…>` makes a missing or extra mode a type error (vocab.ts:40). */
const MODE_LABELS: Readonly<Record<InterviewConsentMode, string>> = {
  form: "Answer in writing", ai: "Answer with the AI interviewer", upload: "Upload files",
};

export interface ConsentStepProps {
  text: InterviewConsentText;
  modesOnOffer: readonly InterviewConsentMode[];
  /** `me.consent.accepted !== null && !me.consent.current`. */
  renewal: boolean;
  onAccept: (modes: InterviewConsentMode[]) => void;
}

export default function ConsentStep(props: ConsentStepProps): React.ReactElement {
  const [selected, setSelected] = useState<ReadonlySet<InterviewConsentMode>>(
    () => new Set(props.modesOnOffer.filter((mode) => mode === "form")),
  );

  const toggle = (mode: InterviewConsentMode): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(mode)) next.delete(mode); else next.add(mode);
      return next;
    });
  };

  return (
    <main className="container mx-auto max-w-2xl px-4 py-12">
      <div className={CARD_CLASS}>
        <h1 className="text-2xl text-ink-bright">Your interview with eBatt Limited</h1>
        {props.text.legalStatus !== "approved" && <p className={`mt-2 ${MUTED_CLASS}`}>{DRAFT_BANNER}</p>}
        {props.renewal && <p className={ALERT_CLASS}>{RENEWAL_NOTE}</p>}
        <div className="mt-6 space-y-5">
          {props.text.sections.map((section) => (
            <section key={section.heading}>
              <h2 className="text-lg text-ink-bright">{section.heading}</h2>
              <p className="mt-1 max-w-prose text-ink">{section.body}</p>
            </section>
          ))}
        </div>
        <h2 className="mt-8 text-lg text-ink-bright">How you will answer</h2>
        {props.modesOnOffer.map((mode) => (
          <label key={mode} className={`${choiceClassName()} ${CHOICE_ROW_CLASS} mt-2`}>
            <input type="checkbox" className={choiceControlClassName()} checked={selected.has(mode)}
              disabled={mode === "form"} onChange={() => toggle(mode)} />
            <span className="text-ink">{MODE_LABELS[mode]}</span>
          </label>
        ))}
        <button type="button" className={`${buttonClassName({ variant: "primary" })} mt-8`}
          onClick={() => props.onAccept(props.modesOnOffer.filter((mode) => selected.has(mode)))}>Continue</button>
      </div>
    </main>
  );
}

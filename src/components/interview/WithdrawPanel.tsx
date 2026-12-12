"use client";

/**
 * EBATT-720 Sprint 3 (PRD §7.7, SPEC §4.6; amendments A2, A3): the "Withdraw my answers" control
 * the consent notice names (content/consent-texts.ts). It states what is deleted and what is kept
 * BEFORE the request, sends `withdrawRequest()` only after "Confirm withdrawal", and hands the
 * server's 200 result to the parent, which renders the server's own counts. Nothing here says
 * anything was deleted. EBATT-727 Sprint 1 adds the files line with the R2 storage step.
 */
import { useState } from "react";
import { buttonClassName } from "@/components/ui/control-classes";
import { sendInterviewRequest, withdrawRequest } from "@/lib/interviews/interview-api"; // runtime: allowed (A3)
import type { WithdrawalResult } from "@/lib/interviews/withdrawal-bodies";           // import type ONLY
import { ALERT_CLASS, INSET_CLASS } from "./card-class";

const DELETED = [
  "Your answers, submitted or not",
  "Your consent record and the details you gave about your firm",
  "Any conversation with the AI interviewer",
  "eBatt's notes and judgements about your answers",
  "Any file you uploaded",
] as const;
/** A2, verbatim and provisional: the three KEPT lines, in this order ("our invitation below"). */
const KEPT = [
  "A record that you withdrew. It holds no name, email, firm or answer, but it stays linked to our invitation below.",
  "Our invitation: the address, name and firm it was sent to, so that we do not invite you again. Write to hello@ebatt.ai to have these removed as well.",
  "Your ebatt.ai account, and the contact record made when you created it: withdrawing does not close or remove them.",
  "The copy of your answers we emailed you: we cannot recall an email once it has been sent.",
] as const;

export default function WithdrawPanel(props: {
  onWithdrawn: (result: WithdrawalResult) => void;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async (): Promise<void> => {
    setSending(true);
    setError(null);
    const call = await sendInterviewRequest<WithdrawalResult>(withdrawRequest());
    if (call.ok) {
      props.onWithdrawn(call.result);
      return;
    }
    setError(call.message);
    setSending(false);
  };
  return (
    <div className="container mx-auto max-w-2xl px-4 pb-12">
      <section aria-labelledby="interview-withdraw-heading" className={INSET_CLASS}>
        <h2 id="interview-withdraw-heading" className="text-lg text-ink-bright">
          Withdraw from this interview
        </h2>
        {!open ? (
          <button
            type="button"
            className={`${buttonClassName({ variant: "danger" })} mt-4`}
            onClick={() => setOpen(true)}
          >
            Withdraw my answers
          </button>
        ) : (
          <>
            <h3 className="mt-4 text-ink-bright">We delete</h3>
            <ul className="mt-2 list-disc pl-5 text-ink">
              {DELETED.map((item) => <li key={item}>{item}</li>)}
            </ul>
            <h3 className="mt-4 text-ink-bright">We keep</h3>
            <ul className="mt-2 list-disc pl-5 text-ink">
              {KEPT.map((item) => <li key={item}>{item}</li>)}
            </ul>
            {error !== null && <p role="alert" className={ALERT_CLASS}>{error}</p>}
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                className={buttonClassName({ variant: "danger" })}
                disabled={sending}
                onClick={() => void confirm()}
              >
                Confirm withdrawal
              </button>
              <button
                type="button"
                className={buttonClassName({ variant: "secondary" })}
                disabled={sending}
                onClick={() => setOpen(false)}
              >
                Keep my answers
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

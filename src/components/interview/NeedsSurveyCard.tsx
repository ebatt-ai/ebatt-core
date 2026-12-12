"use client";

/**
 * EBATT-723 Sprint 6 (SPEC §4.10, §4.12; A1, A3, A7, A10 item 5): the registration survey's one
 * card, shared by signed-in users and vendors. It asks the survey offer once per mount (the vendor
 * always; a user only on the welcome/answers visit), then shows the offer, the answered state with
 * the withdraw confirm step, or the withdrawn note. It stores nothing: a reload re-derives every
 * state from the GET.
 *
 * Claim ↔ effect (SPEC A7): `RECORDED` renders only when the server said `answered: true` or a POST
 * just returned 201, and `WITHDRAWN_NOTE` only after a 200 DELETE. A refusal always shows the
 * server's own `message`; a 409 hides the form (the fields and both buttons; the survey moved under
 * us) while a 400 keeps it.
 * No question id, set version, content status or bank version reaches the visible text: only the
 * server's question texts, the notice, the choice labels and the copy below.
 *
 * Runtime imports are the two allow-listed request libraries (interview-ui-architecture.test.ts's
 * `RUNTIME_ALLOWED`); every other `src/lib/interviews/` import is a whole-statement `import type`,
 * so zod, the bank and the answer writer stay out of the client bundles. `DRAFT_BANNER` mirrors
 * `ConsentStep.tsx`'s private constant so that component does not enter either bundle; the card's
 * test reads the shipped file and fails if the two literals drift (plan §70.1 case 16).
 */
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { sendInterviewRequest } from "@/lib/interviews/interview-api"; // runtime: allowed (A3)
import {
  EMPTY_NEEDS_SURVEY_DRAFT, needsSurveyOfferRequest, needsSurveySubmitBody,
  needsSurveySubmitRequest, needsSurveyWithdrawRequest,
} from "@/lib/interviews/needs-survey-api"; // runtime: allowed (A7)
import type { NeedsSurveyDraft } from "@/lib/interviews/needs-survey-api";
import type {
  NeedsSurveyAudience, NeedsSurveySubmitResult, NeedsSurveyView,
} from "@/lib/interviews/needs-survey-bodies"; // import type ONLY (A7)
import type { WithdrawalResult } from "@/lib/interviews/withdrawal-bodies"; // import type ONLY
import { buttonClassName } from "@/components/ui/control-classes";
import NeedsSurveyFields from "./NeedsSurveyFields";

/** A7, exact string; the same literal `ConsentStep.tsx` renders. PROVISIONAL. */
const DRAFT_BANNER = "Draft notice: this wording has not been through legal review.";
/** SPEC §4.10 and §4.12's PROVISIONAL copy, pinned by needs-survey-card.test.tsx. */
const HEADING = "Five optional questions from eBatt Limited";
const SEND_LABEL = "Agree and send my answers";
const DECLINE_LABEL = "No thanks";
const RECORDED = "Thank you. Your answers are recorded.";
const WITHDRAW_LABEL = "Withdraw my answers";
const CONFIRM_LABEL = "Confirm withdrawal";
const KEEP_LABEL = "Keep my answers";
const DELETED_NOTE = "We delete your answers to this survey.";
const KEPT_NOTE = "We keep a marker that this account answered, so the survey is not offered again.";
const WITHDRAWN_NOTE = "Your survey answers have been deleted.";

export interface NeedsSurveyCardProps {
  audience: NeedsSurveyAudience;
}

type CardState =
  | { kind: "hidden" }
  | { kind: "offer"; view: NeedsSurveyView }
  | { kind: "answered" }
  | { kind: "withdrawn" };

export default function NeedsSurveyCard(props: NeedsSurveyCardProps): ReactElement | null {
  const params = useSearchParams();
  const wanted = props.audience === "vendor"
    || params?.get("welcome") === "true"
    || params?.get("survey") === "answers";
  const [state, setState] = useState<CardState>({ kind: "hidden" });
  const [draft, setDraft] = useState<NeedsSurveyDraft>(EMPTY_NEEDS_SURVEY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formHidden, setFormHidden] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    void sendInterviewRequest<NeedsSurveyView>(needsSurveyOfferRequest(props.audience)).then((call) => {
      if (!live) return;
      if (call.ok && call.result.offer) setState({ kind: "offer", view: call.result });
      else if (call.ok && call.result.answered) setState({ kind: "answered" });
      else setState({ kind: "hidden" });   // a refusal, a tenant host or no offer: nothing shows
    });
    return () => {
      live = false;
    };
  }, [wanted, props.audience]);

  const submit = async (view: NeedsSurveyView): Promise<void> => {
    if (view.consentText === null) return;
    const body = needsSurveySubmitBody(view.consentText.version, draft);
    if (body.answers.length === 0) return;
    setBusy(true);
    setError(null);
    const call = await sendInterviewRequest<NeedsSurveySubmitResult>(
      needsSurveySubmitRequest(props.audience, body),
    );
    setBusy(false);
    if (call.ok) {
      setState({ kind: "answered" });
      return;
    }
    setError(call.message);
    setFormHidden(call.status === 409);
  };

  const withdraw = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const call = await sendInterviewRequest<WithdrawalResult>(
      needsSurveyWithdrawRequest(props.audience),
    );
    setBusy(false);
    if (call.ok) {
      setState({ kind: "withdrawn" });
      return;
    }
    setError(call.message);   // the confirm step stays, so the person can retry or keep the answers
  };

  if (state.kind === "hidden") return null;
  const alert = error !== null ? <p role="alert">{error}</p> : null;
  return (
    <section data-interview-private aria-labelledby="needs-survey-heading"
      className="interview-surface mb-8 max-w-4xl mx-auto rounded-sm border border-rim-hair bg-surface-raised p-6 space-y-4">
      <h2 id="needs-survey-heading" className="text-xl text-ink-bright">{HEADING}</h2>
      {state.kind === "offer" && (
        <>
          <Notice view={state.view} />
          {!formHidden && (
            <NeedsSurveyFields questions={state.view.questions}
              choices={state.view.choices ?? { roles: [], sectors: [] }} draft={draft}
              onChange={setDraft} />
          )}
          {alert}
          {!formHidden && (
            <div className="flex flex-wrap gap-3">
              <button type="button" className={buttonClassName({ disabled: busy || !canSend(state.view, draft) })}
                disabled={busy || !canSend(state.view, draft)}
                onClick={() => { void submit(state.view); }}>{SEND_LABEL}</button>
              <button type="button" className={buttonClassName({ variant: "ghost" })}
                onClick={() => setState({ kind: "hidden" })}>{DECLINE_LABEL}</button>
            </div>
          )}
        </>
      )}
      {state.kind === "answered" && (
        <>
          <p>{RECORDED}</p>
          {alert}
          {confirming ? (
            <>
              <p>{DELETED_NOTE}</p>
              <p>{KEPT_NOTE}</p>
              <div className="flex flex-wrap gap-3">
                <button type="button" className={buttonClassName({ variant: "danger", disabled: busy })}
                  disabled={busy} onClick={() => { void withdraw(); }}>{CONFIRM_LABEL}</button>
                <button type="button" className={buttonClassName({ variant: "secondary", disabled: busy })}
                  disabled={busy} onClick={() => setConfirming(false)}>{KEEP_LABEL}</button>
              </div>
            </>
          ) : (
            <button type="button" className={buttonClassName({ variant: "secondary", disabled: busy })}
              disabled={busy} onClick={() => setConfirming(true)}>{WITHDRAW_LABEL}</button>
          )}
        </>
      )}
      {state.kind === "withdrawn" && <p>{WITHDRAWN_NOTE}</p>}
    </section>
  );
}

/** The consent notice word for word, with A7's draft banner while the wording is not approved. */
function Notice(props: { view: NeedsSurveyView }): ReactElement | null {
  const text = props.view.consentText;
  if (text === null) return null;
  return (
    <div>
      {text.legalStatus !== "approved" && <p>{DRAFT_BANNER}</p>}
      {text.sections.map((section) => (
        <section key={section.heading}>
          <h3>{section.heading}</h3>
          <p>{section.body}</p>
        </section>
      ))}
    </div>
  );
}

/** True only when the notice is present and the draft holds at least one answer. */
function canSend(view: NeedsSurveyView, draft: NeedsSurveyDraft): boolean {
  const body = view.consentText === null ? null : needsSurveySubmitBody(view.consentText.version, draft);
  return body !== null && body.answers.length > 0;
}

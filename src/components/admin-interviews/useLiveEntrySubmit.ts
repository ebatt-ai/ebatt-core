"use client";
/**
 * The live-entry form's drafts and its POST (EBATT-731 Sprint 4, spec §4.5, amendments A2, A6, A7).
 * useLiveEntryDrafts holds the typed respondent and answers and unticks the attestation when the
 * consent notice's version changes (A2). useLiveEntrySubmit builds the body with liveEntryBody, sends
 * it with liveEntryRequest, and says "Recorded" only after a 201 (A6, Claim ↔ Effect). Every other
 * answer keeps the drafts: a 0 or 5xx says the entry may have been recorded (A6), and a 409
 * consent_text_changed re-reads the gate only and unticks the attestation (A7). LiveEntryForm
 * (Sprint 5) mounts both. Typed values live in component state only; nothing here logs.
 */
import { useEffect, useRef, useState } from "react";
import {
  LIVE_ENTRY_CONSENT_VERSION,
  emptyLiveEntryRespondent,
  liveEntryBody,
  liveEntryRecordedText,
  liveEntryRefusalText,
  liveEntryRequest,
  sendOperatorRequest,
  type LiveEntryAnswerDraft,
  type LiveEntryBodyOutcome,
  type LiveEntryGuideId,
  type LiveEntryRespondentDraft,
  type LiveEntryResult,
  type OperatorCall,
} from "@/lib/interviews/operator-api";
import type { LiveEntrySources } from "./useLiveEntrySources";

const HTTP_CREATED = 201;
const HTTP_SERVER_ERROR = 500;

/** A6: a 0 or 5xx; the server may have written the entry before the answer was lost. */
export const LIVE_ENTRY_UNCERTAIN_TEXT =
  "The server's answer did not arrive; the interview may have been recorded. "
  + "Check the responses list before recording it again.";
/** Spec §4.5: a 2xx that is not 201 is never shown as recorded. */
export const LIVE_ENTRY_UNCONFIRMED_TEXT =
  "The server did not confirm the recording; nothing is shown as recorded.";

export type LiveEntryAnswerDrafts = Record<string, LiveEntryAnswerDraft>;

export interface LiveEntryDrafts {
  respondent: LiveEntryRespondentDraft;
  setRespondent: React.Dispatch<React.SetStateAction<LiveEntryRespondentDraft>>;
  answers: LiveEntryAnswerDrafts;
  setAnswers: React.Dispatch<React.SetStateAction<LiveEntryAnswerDrafts>>;
}

/** A6, A7: the sentence a POST's answer shows; null for a 201 (the caller shows "Recorded"). */
export function liveEntryOutcomeText(call: OperatorCall<LiveEntryResult>): string | null {
  if (call.ok && call.status === HTTP_CREATED) return null;
  if (call.status === 0 || call.status >= HTTP_SERVER_ERROR) return LIVE_ENTRY_UNCERTAIN_TEXT;
  return call.ok ? LIVE_ENTRY_UNCONFIRMED_TEXT : liveEntryRefusalText(call.message, call.details);
}

/** The drafts; A2: a different non-null consent notice version unticks the attestation. */
export function useLiveEntryDrafts(version: string | null): LiveEntryDrafts {
  const [respondent, setRespondent] = useState<LiveEntryRespondentDraft>(emptyLiveEntryRespondent);
  const [answers, setAnswers] = useState<LiveEntryAnswerDrafts>({});
  const [seenVersion, setSeenVersion] = useState<string | null>(null);
  useEffect(() => {
    if (version === null || version === seenVersion) return;
    if (seenVersion !== null) {
      // #2685: an already-unticked attestation is returned unchanged, so the gate re-read that
      // follows a 409's own untick does not clear that 409's refusal.
      setRespondent((draft) => (draft.attested ? { ...draft, attested: false } : draft));
    }
    setSeenVersion(version);
  }, [version, seenVersion]);
  return { respondent, setRespondent, answers, setAnswers };
}

export interface LiveEntrySubmit {
  busy: boolean;
  error: string | null;
  recorded: string | null;
  submit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
}

export interface LiveEntrySubmitInput {
  cohortId: string;
  guideId: LiveEntryGuideId;
  today: string;
  sources: LiveEntrySources;
  drafts: LiveEntryDrafts;
}

/** The body the drafts make, or null while either read is outstanding or refused (nothing to send).
 * Exported for the hook test (case 14), which pins the body a corrected draft sends (#2685). */
export function liveEntrySubmitBody(input: LiveEntrySubmitInput): LiveEntryBodyOutcome | null {
  const { sources, drafts } = input;
  if (sources.bank === null || sources.consentText === null) return null;
  return liveEntryBody({
    cohortId: input.cohortId,
    guideId: input.guideId,
    consentTextVersion: LIVE_ENTRY_CONSENT_VERSION,
    today: input.today,
    respondent: drafts.respondent,
    questionIds: sources.bank.questions.map((question) => question.id),
    answers: drafts.answers,
  });
}

/** The POST and its outcome: "Recorded" only after a 201 (A6); A7 re-reads the gate only. */
export function useLiveEntrySubmit(input: LiveEntrySubmitInput): LiveEntrySubmit {
  const { sources, drafts } = input;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<string | null>(null);
  const inFlight = useRef(false);
  /** A7: the 409 handler's own untick is submit-driven, not the operator's correction (#2685). */
  const submitChangedDrafts = useRef(false);

  /**
   * #2685: a refusal describes the drafts as they were, so the operator's next edit makes it stale.
   * Every edit to the respondent or the answers creates a new state object; this effect runs then.
   * The one exception is a 409 consent change, which unticks the attestation itself: its refusal
   * stays on screen until the operator changes a draft (A7).
   */
  useEffect(() => {
    if (submitChangedDrafts.current) {
      submitChangedDrafts.current = false;
      return;
    }
    setError(null);
  }, [drafts.respondent, drafts.answers]);

  /** Every refusal keeps the drafts; a 201 clears them. */
  function settle(call: OperatorCall<LiveEntryResult>): void {
    const refusal = liveEntryOutcomeText(call);
    if (refusal === null && call.ok) {
      drafts.setRespondent(emptyLiveEntryRespondent());
      drafts.setAnswers({});
      setRecorded(liveEntryRecordedText(call.result));
      return;
    }
    setError(refusal);
    if (!call.ok && call.code === "consent_text_changed") {
      if (drafts.respondent.attested) {
        submitChangedDrafts.current = true;
        drafts.setRespondent((draft) => ({ ...draft, attested: false }));
      }
      sources.reloadGate();
    }
  }

  /** A6: a submit while the POST is in flight is ignored (the ref, not the render's busy flag). */
  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const outcome = inFlight.current ? null : liveEntrySubmitBody(input);
    if (outcome === null) return;
    setError(null);
    setRecorded(null);
    if (!outcome.ok) {
      setError(outcome.message);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    settle(await sendOperatorRequest<LiveEntryResult>(liveEntryRequest(outcome.body)));
    inFlight.current = false;
    setBusy(false);
  }

  return { busy, error, recorded, submit };
}

"use client";
/**
 * The live-entry form's two reads (EBATT-731 Sprint 3, spec §4.5, amendments A2, A7, A8): the guide's
 * current question set, as the tag-free respondent view (D2), and the cohort's active consent notice
 * from its gate view (D4, A2). Each read has its own request counter, so a later read supersedes an
 * earlier one, and a gate re-read (A7) never drops a bank read still in flight. Sends GETs only and
 * holds no typed value. `bank === null && error === null` is the only "still reading" state (A8).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  gateRequest,
  liveEntryBankRequest,
  sendOperatorRequest,
  type GateView,
  type GateViewConsentText,
  type LiveEntryBank,
  type LiveEntryGuideId,
  type OperatorCall,
} from "@/lib/interviews/operator-api";

export interface LiveEntrySources {
  /** The guide's current set; null while the read is outstanding or refused. */
  bank: LiveEntryBank | null;
  /** The cohort's active consent notice (A2); null while the read is outstanding or refused. */
  consentText: GateViewConsentText | null;
  /** The server's message for a refused read (the bank's first); null while neither is refused. */
  error: string | null;
  /** A7: re-read the gate only, after a 409 consent_text_changed; the bank is kept. */
  reloadGate: () => void;
}

interface Read<T> {
  value: T | null;
  error: string | null;
}

const UNREAD = {
  value: null,
  error: null,
} as const;

/** A call as a read: the result, or the server's message. */
function readOf<T, R>(call: OperatorCall<T>, pick: (result: T) => R): Read<R> {
  return call.ok ? { value: pick(call.result), error: null } : { value: null, error: call.message };
}

/** The guide's set and the cohort's consent notice; the bank on a guide change, the gate on any change. */
export function useLiveEntrySources(cohortId: string, guideId: LiveEntryGuideId): LiveEntrySources {
  const [bank, setBank] = useState<Read<LiveEntryBank>>(UNREAD);
  const [gate, setGate] = useState<Read<GateViewConsentText>>(UNREAD);
  const [gateEpoch, setGateEpoch] = useState(0);
  const bankSeq = useRef(0);
  const gateSeq = useRef(0);

  useEffect(() => {
    const request = ++bankSeq.current;
    setBank(UNREAD);
    void sendOperatorRequest<LiveEntryBank>(liveEntryBankRequest(guideId)).then((call) => {
      if (request === bankSeq.current) setBank(readOf(call, (result) => result));
    });
  }, [guideId]);

  useEffect(() => {
    const request = ++gateSeq.current;
    setGate(UNREAD);
    void sendOperatorRequest<GateView>(gateRequest(cohortId)).then((call) => {
      if (request === gateSeq.current) setGate(readOf(call, (result) => result.consentText));
    });
  }, [cohortId, guideId, gateEpoch]);

  const reloadGate = useCallback((): void => setGateEpoch((epoch) => epoch + 1), []);

  return {
    bank: bank.value,
    consentText: gate.value,
    error: bank.error ?? gate.error,
    reloadGate,
  };
}

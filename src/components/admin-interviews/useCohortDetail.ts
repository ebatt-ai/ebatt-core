"use client";
/**
 * The interview console's cohort-detail read, lifted out of CohortDetail (EBATT-828 Sprint 1, spec
 * §4.1). Widened to a nullable id so the console shell (Sprint 2) can call it once for the selected
 * cohort and feed the persistent header, the setup view and the invitations view.
 *
 * A new selection clears the previous cohort in the render phase, before the next read paints. A
 * reload (`reload`) keeps the stored detail while it re-reads, so InvitationTable's onGateRefused
 * refresh does not blank the header or gate line. A PATCH answer applies only while its cohort is
 * still the selection (`applyResult`), reproducing the shipped keyed-detail discard.
 *
 * The operator-console census (src/__tests__/interviews/operator-console-architecture.test.ts)
 * scans this directory: the only runtime `@/lib/interviews/*` import is operator-api (allowed), and
 * there is no console./storage/dangerouslySetInnerHTML.
 */
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  cohortRequest, sendOperatorRequest, type CohortDetailResult, type OperatorCall,
} from "@/lib/interviews/operator-api";

export interface CohortRead {
  detail: CohortDetailResult | null;
  setDetail: Dispatch<SetStateAction<CohortDetailResult | null>>;
  error: string | null;
  setError: (error: string | null) => void;
  /** Applies a PATCH answer only while `forId` is still the selection; true when applied. */
  applyResult: (forId: string, call: OperatorCall<CohortDetailResult>) => boolean;
  reload: () => void;
}

export function useCohortDetail(cohortId: string | null): CohortRead {
  const [detail, setDetail] = useState<CohortDetailResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readSeq, setReadSeq] = useState(0);
  const [readId, setReadId] = useState<string | null>(cohortId);
  const latestId = useRef<string | null>(cohortId);
  latestId.current = cohortId; // latest selection, for answers that outlive their view

  // A new selection clears the previous cohort before the next read paints.
  if (readId !== cohortId) {
    setReadId(cohortId);
    setDetail(null);
    setError(null);
  }

  useEffect(() => {
    if (cohortId === null) return;
    let current = true;
    void sendOperatorRequest<CohortDetailResult>(cohortRequest(cohortId)).then((call) => {
      if (!current) return;
      if (call.ok) setDetail(call.result);
      else setError(call.message);
    });
    return () => {
      current = false;
    };
  }, [cohortId, readSeq]);

  // The shipped detail is keyed by cohort id, so a PATCH that resolves after a selection change
  // was discarded by unmount. The lifted read reproduces that: only the current id may apply.
  const applyResult = useCallback((forId: string, call: OperatorCall<CohortDetailResult>): boolean => {
    if (latestId.current !== forId) return false;
    if (call.ok) {
      setDetail(call.result);
      return true;
    }
    setError(call.message);
    return false;
  }, []);

  return { detail, setDetail, error, setError, applyResult, reload: () => setReadSeq((seq) => seq + 1) };
}

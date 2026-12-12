"use client";

/**
 * The `/interview` page's read model and writes (EBATT-716 Sprint 2, SPEC §4.3 + amendment A4).
 *
 * One GET /me on mount, plus `start`, `saveAnswer` and `complete`. Each write reloads GET /me
 * exactly once and BEFORE returning, then returns the write's own call: after a success (201 for
 * `start`, 200 for the others) so the page reads the stored stage, and after an A4 refusal (401,
 * 404 `invitation_not_found`, 409 `already_started` / `response_complete` / `consent_required` /
 * `consent_text_changed`) so the page re-renders from the server's view. A 400, a 409
 * `questions_remaining` or `response_not_writable`, and a 500 change nothing; the caller shows the
 * server's own message (implementation plan §26).
 *
 * A reload that fails with status 0 or >= 500 while a ready view is shown keeps that view; a 401
 * always moves to `signed_out`. `commit` is the ONLY state setter: it writes `loadRef` before
 * `setLoadState`, so the reload rule never reads a stale view.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  answerRequest, completeRequest, meRequest, sendInterviewRequest, startRequest,
} from "@/lib/interviews/interview-api";                       // runtime: allowed (A3)
import { loadFromCall } from "@/lib/interviews/interview-screens"; // runtime: allowed (A3)
import type { AnswerCall, CompleteCall, MeCall, StartCall } from "@/lib/interviews/interview-api";
import type { InterviewLoad } from "@/lib/interviews/interview-screens";
import type { RespondentMeView } from "@/lib/interviews/respondent-state";   // import type ONLY
import type {
  RespondentAnswerBody, RespondentAnswerResult, RespondentCompleteResult,
  RespondentStartBody, RespondentStartResult,
} from "@/lib/interviews/respondent-bodies";                               // import type ONLY

export interface UseInterview {
  load: InterviewLoad;
  reload: () => Promise<void>;
  /** POST /me; reloads GET /me after a 201. */
  start: (body: RespondentStartBody) => Promise<StartCall>;
  /** PUT /me/answers; reloads GET /me after a 200. The caller shows "Saved" from the returned call. */
  saveAnswer: (body: RespondentAnswerBody) => Promise<AnswerCall>;
  /** POST /me/complete; reloads GET /me after a 200. */
  complete: () => Promise<CompleteCall>;
}

const REFUSAL_CODES = [
  "already_started", "response_complete", "consent_required", "consent_text_changed",
] as const;

/** A4: the refusals that make the hook reload the view, whatever the write was. */
function refusedWrite(call: StartCall | AnswerCall | CompleteCall): boolean {
  if (call.ok) return false;
  if (call.status === 401) return true;
  if (call.status === 404 && call.code === "invitation_not_found") return true;
  return call.status === 409 && call.code !== null
    && (REFUSAL_CODES as readonly string[]).includes(call.code);
}

/** A transport or server failure never destroys a ready view; every other outcome maps directly. */
function keepReady(current: InterviewLoad, call: MeCall): InterviewLoad {
  if (current.kind === "ready" && !call.ok && (call.status === 0 || call.status >= 500)) {
    return current;
  }
  return loadFromCall(call);
}

export function useInterview(): UseInterview {
  const [load, setLoadState] = useState<InterviewLoad>({ kind: "loading" });
  const loadRef = useRef<InterviewLoad>(load);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const commit = useCallback((next: InterviewLoad): void => {
    loadRef.current = next;
    if (mounted.current) setLoadState(next);
  }, []);

  const reload = useCallback(async (): Promise<void> => {
    const call = await sendInterviewRequest<RespondentMeView>(meRequest());
    commit(keepReady(loadRef.current, call));
  }, [commit]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const start = useCallback(async (body: RespondentStartBody): Promise<StartCall> => {
    const call = await sendInterviewRequest<RespondentStartResult>(startRequest(body));
    if ((call.ok && call.status === 201) || refusedWrite(call)) await reload();
    return call;
  }, [reload]);

  const saveAnswer = useCallback(async (body: RespondentAnswerBody): Promise<AnswerCall> => {
    const call = await sendInterviewRequest<RespondentAnswerResult>(answerRequest(body));
    if ((call.ok && call.status === 200) || refusedWrite(call)) await reload();
    return call;
  }, [reload]);

  const complete = useCallback(async (): Promise<CompleteCall> => {
    const call = await sendInterviewRequest<RespondentCompleteResult>(completeRequest());
    if ((call.ok && call.status === 200) || refusedWrite(call)) await reload();
    return call;
  }, [reload]);

  return { load, reload, start, saveAnswer, complete };
}

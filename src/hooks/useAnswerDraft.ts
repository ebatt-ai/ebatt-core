"use client";

/**
 * The one question screen's draft and save state (EBATT-716 Sprint 5, SPEC §5 S5 as re-cut by
 * amendment A11; A5; implementation plan §53).
 *
 * Amendment A5's rules, all enforced here:
 *  - The draft is seeded from the `answer` prop only when the screen key `guideId|questionId`
 *    changes. A `useInterview` reload of the SAME screen (which `saveAnswer` performs after a 200)
 *    changes the `answer` object's identity, never its key, so it never overwrites what the
 *    respondent is typing.
 *  - "Saved" is a claim about D1, so the screen shows it only while `draft === lastSavedText`. The
 *    text that was SENT becomes `lastSavedText` when the PUT resolves 200: typing during a pending
 *    write therefore leaves the state `unsaved`, not `saved`.
 *  - A blank field never sends. Clearing a previously saved answer sends nothing and reports
 *    `clearedSaved` so the screen can say the earlier answer still stands.
 *
 * One PUT in flight: `pending` returns the in-flight promise to every caller, so a blur followed
 * by "Next" sends one request. A settle whose `keyAtSend` no longer matches the current screen
 * writes nothing (the respondent moved on). The reload after a 200 or an A4 refusal is
 * `useInterview`'s job; this hook only reports the write's own result, so it never claims the
 * server stored more than the PUT's envelope said.
 */
import { useCallback, useRef, useState } from "react";
import { answerBody, skipBody } from "@/lib/interviews/interview-api";   // runtime: allowed (A3)
import type { AnswerCall, NoTextDisposition } from "@/lib/interviews/interview-api";
import type { InterviewAnswerView, InterviewScreen } from "@/lib/interviews/interview-screens";
import type { RespondentAnswerBody } from "@/lib/interviews/respondent-bodies"; // import type ONLY

export type AnswerSaveState = "idle" | "saving" | "saved" | "unsaved" | "failed";

/** The server's refusal as the screen shows it; `status` lets the screen add a 401 sign-in link. */
export interface AnswerFailure {
  status: number;
  message: string;
}

export interface UseAnswerDraft {
  draft: string;
  saveState: AnswerSaveState;
  /** A5: D1 still holds an earlier answer and the field was cleared; nothing was sent. */
  clearedSaved: boolean;
  /** The no-text disposition D1 holds for this screen, or null (A5 seeding and after a skip 200). */
  skipped: NoTextDisposition | null;
  failure: AnswerFailure | null;
  onChange: (text: string) => void;
  /** One PUT at a time; true when D1 holds the draft, or when nothing needed sending. */
  saveIfChanged: () => Promise<boolean>;
  /** Sends `declined` or `not_applicable` with no text; true on a 200. */
  skip: (disposition: NoTextDisposition) => Promise<boolean>;
}

export interface AnswerDraftProps {
  screen: InterviewScreen;
  answer: InterviewAnswerView | null;      // answerFor(me, screen)
  onSave: (body: RespondentAnswerBody) => Promise<AnswerCall>;
}

interface DraftState {
  key: string;
  draft: string;
  saveState: AnswerSaveState;
  clearedSaved: boolean;
  skipped: NoTextDisposition | null;
  failure: AnswerFailure | null;
}

/** A5's key: the guide and question pair, never an object identity. */
function screenKey(screen: InterviewScreen): string {
  return `${screen.guideId}|${screen.question.id}`;
}

/** A5: an `answered` row seeds the field with its text; a decline (or no row) seeds nothing. */
function storedText(answer: InterviewAnswerView | null): string {
  return answer !== null && answer.disposition === "answered" ? (answer.answerText ?? "") : "";
}

function initialState(screen: InterviewScreen, answer: InterviewAnswerView | null): DraftState {
  return {
    key: screenKey(screen),
    draft: storedText(answer),
    saveState: "idle",
    clearedSaved: false,
    skipped: answer !== null && answer.disposition !== "answered" ? answer.disposition : null,
    failure: null,
  };
}

export function useAnswerDraft(props: AnswerDraftProps): UseAnswerDraft {
  const [state, setState] = useState<DraftState>(
    () => initialState(props.screen, props.answer),
  );
  const stateRef = useRef(state);
  stateRef.current = state;
  const lastSaved = useRef(storedText(props.answer));
  const pending = useRef<Promise<boolean> | null>(null);

  // React's "adjust state when props change" pattern. The compared value is a stable string pair,
  // so a reload of the same screen (new `answer` identity, same key) leaves the draft alone (A5).
  const key = screenKey(props.screen);
  if (state.key !== key) {
    const next = initialState(props.screen, props.answer);
    lastSaved.current = next.draft;
    pending.current = null;
    stateRef.current = next;
    setState(next);
  }

  /** Write the ref before the setter, as useInterview.commit does, so an async settle reads live. */
  const update = useCallback((patch: Partial<DraftState>): void => {
    const next = { ...stateRef.current, ...patch };
    stateRef.current = next;
    setState(next);
  }, []);

  const onChange = useCallback((text: string): void => {
    const same = text === lastSaved.current;
    update({
      draft: text,
      clearedSaved: false,
      saveState: same ? (stateRef.current.skipped !== null ? "idle" : "saved") : "unsaved",
    });
  }, [update]);

  /** One settle path for both writes; `textAtSend === null` is a no-text disposition. */
  const settle = useCallback(
    (call: AnswerCall, keyAtSend: string, textAtSend: string | null,
     skippedAtSend: NoTextDisposition | null): boolean => {
      pending.current = null;
      if (stateRef.current.key !== keyAtSend) return false;
      if (!call.ok) {
        update({ saveState: "failed", failure: { status: call.status, message: call.message } });
        return false;
      }
      if (textAtSend === null) {
        lastSaved.current = "";
        update({ draft: "", skipped: skippedAtSend, saveState: "saved", clearedSaved: false });
        return true;
      }
      lastSaved.current = textAtSend;
      const same = stateRef.current.draft === textAtSend;
      update({ skipped: null, saveState: same ? "saved" : "unsaved" });
      return true;
    },
    [update],
  );

  const guideId = props.screen.guideId;
  const questionId = props.screen.question.id;
  const { onSave } = props;

  const saveIfChanged = useCallback(async (): Promise<boolean> => {
    if (pending.current !== null) return pending.current;
    const current = stateRef.current;
    if (current.draft === lastSaved.current && current.draft !== "") return true;
    if (current.draft.trim() === "") {
      const cleared = current.draft !== lastSaved.current && lastSaved.current.trim() !== "";
      update({ saveState: "idle", failure: null, clearedSaved: cleared });
      return true;
    }
    const keyAtSend = current.key;
    const textAtSend = current.draft;
    update({ saveState: "saving", failure: null, clearedSaved: false });
    pending.current = onSave(answerBody(guideId, questionId, textAtSend))
      .then((call) => settle(call, keyAtSend, textAtSend, null));
    return pending.current;
  }, [guideId, questionId, onSave, settle, update]);

  const skip = useCallback(async (disposition: NoTextDisposition): Promise<boolean> => {
    if (pending.current !== null) return pending.current;
    const keyAtSend = stateRef.current.key;
    update({ saveState: "saving", failure: null, clearedSaved: false });
    pending.current = onSave(skipBody(guideId, questionId, disposition))
      .then((call) => settle(call, keyAtSend, null, disposition));
    return pending.current;
  }, [guideId, questionId, onSave, settle, update]);

  return {
    draft: state.draft,
    saveState: state.saveState,
    clearedSaved: state.clearedSaved,
    skipped: state.skipped,
    failure: state.failure,
    onChange,
    saveIfChanged,
    skip,
  };
}

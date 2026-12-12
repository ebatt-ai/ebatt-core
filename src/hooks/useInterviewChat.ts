"use client";

/**
 * One chat turn at a time for the `/interview` AI screen (EBATT-732 Sprint 3; EBATT-859 Sprint 2
 * cuts it over to the scripted JSON turn).
 *
 * `send(text)` posts the respondent's message exactly as typed, `tap(choice)` posts a skip button
 * and the mount effect posts `{}` once to open (or resume) the conversation. All three go through
 * one request path: `fetch`, the refusal classifier, the malformed-200 rule and the abort handling.
 * The route stores the respondent's message after every gate and body check and before the reply
 * is decided, so a 400, a 403, a 429 or a gate refusal means nothing was stored, while a 503 and a
 * 200 mean it was; the bubble is removed only for 400, 403 and 429 (A5). A thrown fetch keeps the
 * bubble, because the connection may have dropped after the store, and its words are "may not have
 * been sent".
 *
 * A 200 whose body is not a well-formed reply is a failed turn (A2): the view is re-read, the
 * caller gets the `ai_unavailable` fallback, and the screen opens the form. Only the typed path
 * adds a respondent bubble; a tap and the mount open add none. `onTurnEnd` runs after a typed or a
 * tapped reply and on a 401/404 reload, never after the mount open; `onLeave` runs for a `fallback`
 * or `form` outcome only, so the caller reads `GET /me` once (S3-D4).
 *
 * One request at a time: a second `send` or `tap` while one is in flight resolves a busy error
 * without a request (S3-D5). The controller aborts on unmount, after which the hook calls no
 * callback and sets no state (S3-D3, A9). Text is never trimmed here; the screen owns the
 * blank-input rule. The connection message matches the request library's own transport message so
 * the screen shows one sentence whichever call failed (S3-D6).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CHAT_FALLBACK_BANNERS,
  chatChoiceRequest,
  chatOpenRequest,
  chatOutcome,
  chatRequest,
  parseChatReply,
} from "@/lib/interviews/interview-chat-request"; // runtime: allowed
import type {
  ChatChoice,
  ChatOutcome,
  InterviewChatTurn,
} from "@/lib/interviews/interview-chat-request";
import type { InterviewRequest } from "@/lib/interviews/interview-api";

/** A thrown fetch: the browser reported no outcome at all (S3-D6 parity). */
const CONNECTION_MESSAGE = "The connection failed. Check your connection and try again.";
/** PROVISIONAL copy (A10): a second message while the reply is still in flight. */
const BUSY_MESSAGE = "Wait for the interviewer's reply before sending another message.";
/** A5: the statuses that prove nothing was stored, so the respondent's bubble goes. */
const BUBBLE_REMOVED_STATUSES: readonly number[] = [400, 403, 429];
/** A2: what a malformed 200 becomes for the caller. */
const EMPTY_REPLY: Extract<ChatOutcome, { kind: "fallback" }> = {
  kind: "fallback",
  code: "ai_unavailable",
  banner: CHAT_FALLBACK_BANNERS.ai_unavailable,
};

/** The outcomes that send the respondent to the form. */
type LeaveOutcome = Extract<ChatOutcome, { kind: "fallback" | "form" }>;

/** One client-local turn minus its assigned key. */
type NewTurn = Omit<InterviewChatTurn, "id">;

export interface UseInterviewChatOptions {
  /** Re-reads GET /me (useInterview().reload); awaited after a typed or tapped reply and on `reload`. */
  onTurnEnd: () => Promise<void>;
  /** A `fallback` or `form` outcome; the caller re-reads GET /me and opens the form. */
  onLeave: (outcome: LeaveOutcome) => void;
}

export interface UseInterviewChat {
  turns: readonly InterviewChatTurn[];
  sending: boolean;
  /**
   * Sends one message. Resolves null when a reply arrived; otherwise resolves the outcome (a
   * malformed 200 is the `ai_unavailable` fallback, A2). The respondent bubble is removed only for
   * a 400, 403 or 429 (A5).
   */
  send: (text: string) => Promise<ChatOutcome | null>;
  /** Taps one skip button; no respondent bubble, otherwise the same outcomes as `send`. */
  tap: (choice: ChatChoice) => Promise<ChatOutcome | null>;
}

/** The refusal body as parsed JSON, or null when it is not JSON (an HTML 503, an empty body). */
async function readEnvelope(res: Response): Promise<unknown> {
  return res.json().catch((error: unknown) => {
    void error;
    return null;
  });
}

/** True for the two outcomes that take the respondent to the form. */
function isLeave(outcome: ChatOutcome): outcome is LeaveOutcome {
  return outcome.kind === "fallback" || outcome.kind === "form";
}

export function useInterviewChat(options: UseInterviewChatOptions): UseInterviewChat {
  const [turns, setTurns] = useState<InterviewChatTurn[]>([]);
  const [sending, setSending] = useState(false);
  const nextId = useRef(1);
  const mounted = useRef(true);
  const opened = useRef(false);
  const sendingRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  const addTurn = useCallback((turn: NewTurn): number => {
    const id = nextId.current;
    nextId.current += 1;
    if (mounted.current) setTurns((prev) => [...prev, { id, ...turn }]);
    return id;
  }, []);

  const dropTurn = useCallback((id: number): void => {
    if (!mounted.current) return;
    setTurns((prev) => prev.filter((turn) => turn.id !== id));
  }, []);

  const refused = useCallback(
    async (res: Response, respondentId: number | null): Promise<ChatOutcome> => {
      const outcome = chatOutcome(res.status, await readEnvelope(res));
      if (respondentId !== null && BUBBLE_REMOVED_STATUSES.includes(res.status)) {
        dropTurn(respondentId);
      }
      if (outcome.kind === "reload") {
        await optionsRef.current.onTurnEnd();
      } else if (isLeave(outcome) && mounted.current) {
        optionsRef.current.onLeave(outcome);
      }
      return outcome;
    },
    [dropTurn],
  );

  const requestTurn = useCallback(
    async (
      request: InterviewRequest,
      respondentText: string | null,
      reloadOnReply: boolean,
    ): Promise<ChatOutcome | null> => {
      if (sendingRef.current) return { kind: "error", message: BUSY_MESSAGE };
      sendingRef.current = true;
      if (mounted.current) setSending(true);
      const respondentId = respondentText === null
        ? null
        : addTurn({ role: "respondent", text: respondentText, streaming: false });
      const controller = new AbortController();
      controllerRef.current = controller;
      const { path, init } = request;
      try {
        let res: Response;
        try {
          res = await fetch(path, {
            credentials: "same-origin", cache: "no-store", ...init, signal: controller.signal,
          });
        } catch (error) {
          void error;
          return controller.signal.aborted ? null : { kind: "error", message: CONNECTION_MESSAGE };
        }
        if (controller.signal.aborted) return null;
        if (!res.ok) return await refused(res, respondentId);
        const reply = parseChatReply(await readEnvelope(res));
        if (controller.signal.aborted) return null;
        if (reply === null) {
          await optionsRef.current.onTurnEnd();
          if (mounted.current) optionsRef.current.onLeave(EMPTY_REPLY);
          return EMPTY_REPLY;
        }
        addTurn({
          role: "interviewer",
          text: reply.reply,
          streaming: false,
          kind: reply.kind,
          buttons: reply.buttons,
        });
        if (reloadOnReply) await optionsRef.current.onTurnEnd();
        return null;
      } finally {
        sendingRef.current = false;
        if (controllerRef.current === controller) controllerRef.current = null;
        if (mounted.current) setSending(false);
      }
    },
    [addTurn, refused],
  );

  // One open per mount, including across InterviewClient's reload(); the ref survives React 19's
  // development-mode effect replay, and the second replay is a no-op because opened is already true.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void requestTurn(chatOpenRequest(), null, false);
  }, [requestTurn]);

  const send = useCallback(
    (text: string): Promise<ChatOutcome | null> => requestTurn(chatRequest(text), text, true),
    [requestTurn],
  );

  const tap = useCallback(
    (choice: ChatChoice): Promise<ChatOutcome | null> =>
      requestTurn(chatChoiceRequest(choice), null, true),
    [requestTurn],
  );

  return { turns, sending, send, tap };
}

/**
 * The `/interview` chat screen's request library (EBATT-732 Sprint 1, SPEC §4.1).
 *
 * One pure request builder for the chat route, the offer predicate the screen and the §8.A probe
 * share, and the classifier that maps a refused turn to what the screen does next. Client-safe and
 * tsx-loadable: no server-only module is imported, and every import below is a whole-statement
 * `import type`, so tsx can load this file without resolving the `@/` alias (precedent
 * `src/lib/interviews/interview-api.ts:1-13`). Adding one runtime import breaks the probe, which is
 * why a unit test pins the rule and the 4,000-character mirror below.
 */
import type { InterviewRequest } from "./interview-api";
import type { RespondentMeView } from "./respondent-state";

/** The chat route's path (SPEC §4.1). */
export const INTERVIEW_CHAT_PATH = "/api/v1/interviews/me/chat";
/** Mirrors INTERVIEW_CHAT_MAX_MESSAGE_CHARS (ai/limits.ts, a server module); a unit test pins equality. */
export const INTERVIEW_CHAT_MAX_CHARS = 4_000;

/** One turn the screen shows; a client-local view row, never a stored record. */
export interface InterviewChatTurn {
  /** Client-local key; never a stored sequence number. */
  id: number;
  /** The respondent's own words or the interviewer's model text. */
  role: "respondent" | "interviewer";
  /** The text word for word. */
  text: string;
  /** True while a 200 body is still streaming in. */
  streaming: boolean;
  /** The interviewer move this reply makes; absent on a respondent or legacy turn. */
  kind?: ChatReplyKind;
  /** The taps the screen may show under this reply; absent when it shows none. */
  buttons?: readonly ChatChoice[];
}

/** The chat screen's three taps; a client mirror of the server's `TapChoice` (EBATT-859). */
export type ChatChoice = "declined" | "not_applicable" | "that_is_my_answer";
/** The four moves the scripted interviewer makes (EBATT-859 Sprint 1 reply kind). */
export type ChatReplyKind = "ask" | "re_ask" | "skip_offer" | "close";

/** The client-safe reply the route returns in its `result` member (mirrors `ChatTurnReply`). */
export interface ChatReply {
  reply: string;
  kind: ChatReplyKind;
  questionId: string | null;
  buttons: readonly ChatChoice[];
}

/**
 * PROVISIONAL copy (A10), a literal because this file may import types only. The unit test pins it
 * to `INTERVIEWER_BUTTONS` in the server module it deliberately does not import.
 */
export const CHAT_BUTTON_LABELS: Readonly<Record<ChatChoice, string>> = {
  declined: "Prefer not to say",
  not_applicable: "Doesn't apply",
  that_is_my_answer: "That is my answer",
};

const CHAT_CHOICES: readonly ChatChoice[] = ["declined", "not_applicable", "that_is_my_answer"];
const CHAT_REPLY_KINDS: readonly ChatReplyKind[] = ["ask", "re_ask", "skip_offer", "close"];

const JSON_HEADERS = { "content-type": "application/json" } as const;

/** The one request the chat screen sends: `{ text }` and nothing else, the text word for word. */
export function chatRequest(text: string): InterviewRequest {
  return {
    path: INTERVIEW_CHAT_PATH,
    init: { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ text }) },
  };
}

/** The mount request: an empty object asks the route to open (or resume) the conversation. */
export function chatOpenRequest(): InterviewRequest {
  return { path: INTERVIEW_CHAT_PATH, init: { method: "POST", headers: JSON_HEADERS, body: "{}" } };
}

/** One tap: `{ choice }` and nothing else. */
export function chatChoiceRequest(choice: ChatChoice): InterviewRequest {
  return {
    path: INTERVIEW_CHAT_PATH,
    init: { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ choice }) },
  };
}

/** The interviewer is offered to THIS respondent: answering, `ai` on offer, current consent naming `ai`. */
export function interviewerOffered(me: RespondentMeView): boolean {
  return me.stage === "answering"
    && me.modesOnOffer.includes("ai")
    && me.consent.current
    && (me.consent.accepted?.modes.includes("ai") ?? false);
}

/** What the screen does with a refused turn. */
export type ChatOutcome =
  | { kind: "fallback"; code: string; banner: string }                // banner, then the form
  | { kind: "form"; code: string | null }                            // 409: nothing to ask; the form
  | { kind: "reload"; status: number }                               // 401/404: re-read GET /me
  | { kind: "retry"; message: string; retryAfterSec: number | null } // 429 turn_rate_exceeded
  | { kind: "error"; message: string };                              // 400, 5xx, network: stay

/** PROVISIONAL copy (A5), pinned by a unit test; never states that an answer was stored. */
export const CHAT_FALLBACK_BANNERS: Readonly<Record<string, string>> = {
  ai_unavailable: "The AI interviewer is unavailable right now. Continue with the form: answers already recorded are filled in.",
  ai_not_enabled: "The AI interviewer is not available for this interview. Continue with the form: answers already recorded are filled in.",
  ai_not_consented: "The AI interviewer is not available for this interview. Continue with the form: answers already recorded are filled in.",
  turn_budget_spent: "This conversation has reached its length. Continue with the form: answers already recorded are filled in.",
};

/** A banner for a fallback code the screen does not know by name. */
const DEFAULT_BANNER =
  "The AI interviewer is not available. Continue with the form: answers already recorded are filled in.";
/** A refusal with no readable message. The route stores the message first, so never "was not sent" (A5). */
const FALLBACK_MESSAGE = "The message may not have been sent. Try again.";

/** A parsed envelope is a JSON object; anything else is treated as no body at all. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Classifies a non-2xx chat response from its status and parsed envelope (null when not JSON).
 * `details.fallback === "form"` or a 503 → fallback; 409 → form; 401/404 → reload; 429 → retry;
 * anything else → error with the server's own message.
 */
export function chatOutcome(status: number, envelope: unknown): ChatOutcome {
  const error = isRecord(envelope) && isRecord(envelope.error) ? envelope.error : {};
  const details = isRecord(error.details) ? error.details : {};
  const code = typeof details.code === "string" ? details.code : null;
  const message = typeof error.message === "string" ? error.message : FALLBACK_MESSAGE;
  if (details.fallback === "form" || status === 503) {
    const key = code ?? "ai_unavailable";
    return { kind: "fallback", code: key, banner: CHAT_FALLBACK_BANNERS[key] ?? DEFAULT_BANNER };
  }
  if (status === 409) return { kind: "form", code };
  if (status === 401 || status === 404) return { kind: "reload", status };
  if (status === 429) {
    const after = details.retryAfterSec;
    return { kind: "retry", message, retryAfterSec: typeof after === "number" ? after : null };
  }
  return { kind: "error", message };
}

/** True when `value` is one of the three taps the screen may send. */
function isChatChoice(value: unknown): value is ChatChoice {
  return typeof value === "string" && (CHAT_CHOICES as readonly string[]).includes(value);
}

/**
 * The parsed 200 reply, or null when the envelope is not a successful scripted turn. The hook turns
 * null into the `ai_unavailable` fallback, so every field is checked here rather than assumed.
 */
export function parseChatReply(envelope: unknown): ChatReply | null {
  if (!isRecord(envelope) || envelope.success !== true) return null;
  const result = envelope.result;
  if (!isRecord(result)) return null;
  const { reply, kind, questionId, buttons } = result;
  if (typeof reply !== "string") return null;
  if (typeof kind !== "string" || !(CHAT_REPLY_KINDS as readonly string[]).includes(kind)) return null;
  if (questionId !== null && typeof questionId !== "string") return null;
  if (!Array.isArray(buttons) || !buttons.every(isChatChoice)) return null;
  return {
    reply,
    kind: kind as ChatReplyKind,
    questionId: questionId as string | null,
    buttons: buttons as ChatChoice[],
  };
}

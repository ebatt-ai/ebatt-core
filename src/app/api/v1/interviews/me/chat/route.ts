/**
 * POST /api/v1/interviews/me/chat (EBATT-722 Sprint 5; EBATT-859 Sprint 2 cuts it over to design B).
 *
 * This is PRD §7.8's SEPARATE interview chat, not the assistant route. It accepts three bodies:
 * `{}` opens (or resumes) the conversation, `{ text }` is a typed answer and `{ choice }` is a skip
 * button. The conversation is rebuilt from D1 on every turn, never from client-supplied messages.
 *
 * Code owns the cursor, the words and the writes (`runChatTurn`); the model only labels the latest
 * typed message, and only when a key is bound. An open or a tap builds no provider at all. A typed
 * turn appends the message BEFORE the model is consulted, so a keyless Worker answers 503
 * `ai_unavailable` with `details.seq` and the respondent's words already safe in `interview_messages`
 * (D5-5). The gate order below IS the contract (D5-1): complete → cohort/consent → chat target →
 * per-minute rate → D1 turn budget and transcript cap (A7) → body → append → mark the response ai →
 * key → turn. A refused request therefore writes no message and no rate hit.
 *
 * EBATT-844 (#2716): a stored message IS the respondent using the AI interviewer, so the response is
 * marked `ai` after the append and before the key check; the model-free preview (503 ai_unavailable)
 * therefore still flips it. An open or a tap marks the response only after it got a reply, because
 * those turns may write the first question or a disposition.
 *
 * The model is called only after the cohort switch and the respondent's own `ai` consent have
 * passed, and is built only after the key check (D5-4). Thinking is off inside the scripted turn; no
 * compaction, no `FAST_MODEL`.
 *
 * No `console.log` (the single error line is `withRespondent`'s and the turn's, A4(a)), no Node
 * builtin, and no platform/role guard spelling — the admin-route census and the architecture scan
 * both read this file.
 */
import type { NextRequest } from "next/server";
import { createAnthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import { INTERVIEWER_MODEL } from "@/lib/ai/provider";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getCohort } from "@/lib/interviews/cohort-queries";
import {
  RESPONDENT_STANDARD,
  withRespondent,
  type RespondentCaller,
} from "@/lib/interviews/respondent-route";
import { loadRespondentState, type RespondentState } from "@/lib/interviews/respondent-state";
import { markResponseAiMode } from "@/lib/interviews/response-queries";
import { boundAnthropicKey, chatAccessRefusal } from "@/lib/interviews/ai/chat-access";
import {
  INTERVIEW_CHAT_MAX_MESSAGE_CHARS,
  INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS,
  checkTurnRate,
  messageTooLong,
  recordTurn,
  turnBudgetLeft,
} from "@/lib/interviews/ai/limits";
import {
  appendTypedMessage,
  runChatTurn,
  type ChatChoice,
  type ChatTurnOutcome,
  type ChatTurnReply,
} from "@/lib/interviews/ai/run-turn";
import { countRespondentTurns, transcriptChars } from "@/lib/interviews/ai/transcript-store";
import { pickChatTarget, type ChatTarget } from "@/lib/interviews/ai/turn";

export const dynamic = "force-dynamic";

type ChatStatus = 400 | 403 | 409 | 429 | 503;

/** The envelope type per status: a 503 is `internal_error`, never a 500 default. */
const ERROR_TYPE: Record<ChatStatus, Parameters<typeof apiError>[0]> = {
  400: "validation_error",
  403: "authorization_error",
  409: "validation_error",
  429: "rate_limit_exceeded",
  503: "internal_error",
};

/** The three bodies: `{}`, `{ text }` or `{ choice }`, each with its own validation. */
type ChatBody =
  | { kind: "open" }
  | { kind: "text"; text: string }
  | { kind: "choice"; choice: ChatChoice };

/** `.strict()` refuses a `role`, a `messages` array or any other key. */
const chatBodySchema = z.object({
  text: z.string().optional(),
  choice: z.enum(["declined", "not_applicable", "that_is_my_answer"]).optional(),
}).strict();

/** Every refusal carries its reason in `error.details.code`; nothing echoes the text. */
function chatRefusal(
  requestId: string,
  status: ChatStatus,
  code: string,
  message: string,
  extra?: Record<string, unknown>,
): Response {
  return apiError(ERROR_TYPE[status], message, { status, requestId, details: { code, ...extra } });
}

/**
 * PRD §7.8 steps 3-4: complete → cohort/consent (403) → target → per-minute rate → per-response
 * turn budget and transcript cap (A7), in that order, before the body is even read.
 */
async function chatGate(
  caller: RespondentCaller,
  state: RespondentState,
): Promise<{ target: ChatTarget } | Response> {
  const id = caller.requestId;
  if (state.stage === "complete") {
    return chatRefusal(id, 409, "response_complete", "This interview is already complete");
  }
  const cohort = await getCohort(caller.env.DB, caller.invitation.cohortId);
  const access = chatAccessRefusal(cohort?.aiEnabled === true, state.consent);
  if (access) {
    return chatRefusal(id, 403, access, "The AI interviewer is not available for this interview", {
      fallback: "form",
    });
  }
  const target = pickChatTarget(state);
  if (!target) {
    return chatRefusal(
      id, 409, "nothing_remaining", "Every question has an answer; review and submit on the form",
    );
  }
  const rate = checkTurnRate(caller.invitation.id);
  if (rate) {
    return chatRefusal(
      id, 429, rate.code, "Too many messages; wait a moment",
      rate.code === "turn_rate_exceeded" ? { retryAfterSec: rate.retryAfterSec } : {},
    );
  }
  const turns = await countRespondentTurns(caller.env.DB, target.responseId);
  const transcriptFull =
    (await transcriptChars(caller.env.DB, target.responseId)) >= INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS;
  if (turnBudgetLeft(turns) === 0 || transcriptFull) {
    return chatRefusal(
      id, 429, "turn_budget_spent", "This conversation has reached its length; continue with the form",
      { fallback: "form" },
    );
  }
  return { target };
}

/**
 * Body order, each with its own code: non-JSON → `messages` key (before Zod, so the reason is
 * named) → Zod → both keys → choice → blank/too-long text → open. The stored content is the text
 * exactly as received.
 */
async function readChatBody(
  request: NextRequest,
  requestId: string,
): Promise<ChatBody | Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch (error) {
    void error;
    return chatRefusal(requestId, 400, "invalid_body", "A JSON body is required");
  }
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw) && "messages" in raw) {
    return chatRefusal(requestId, 400, "messages_not_accepted", "Send one message at a time");
  }
  const parsed = chatBodySchema.safeParse(raw);
  if (!parsed.success) {
    return chatRefusal(requestId, 400, "invalid_body", "Invalid interview chat body");
  }
  const { text, choice } = parsed.data;
  if (text !== undefined && choice !== undefined) {
    return chatRefusal(requestId, 400, "invalid_body", "Send either text or a choice, not both");
  }
  if (choice !== undefined) return { kind: "choice", choice: choice as ChatChoice };
  if (text === undefined) return { kind: "open" };
  if (text.trim() === "") {
    return chatRefusal(requestId, 400, "text_required", "A message is required");
  }
  if (messageTooLong(text)) {
    return chatRefusal(requestId, 400, "message_too_long", "That message is too long", {
      maxChars: INTERVIEW_CHAT_MAX_MESSAGE_CHARS,
    });
  }
  return { kind: "text", text };
}

/** The one mapping from the scripted turn's outcome to the wire: reply, outage or refusal. */
function turnResponse(result: ChatTurnOutcome, caller: RespondentCaller): Response {
  if (result.kind === "reply") {
    return apiSuccess<ChatTurnReply>(result.reply, {
      standard: RESPONDENT_STANDARD,
      requestId: caller.requestId,
      responseTimeMs: Math.round(performance.now() - caller.startTime),
    });
  }
  if (result.kind === "unread") {
    return chatRefusal(
      caller.requestId, 503, "ai_unavailable",
      "The AI interviewer is unavailable; continue with the form",
      { fallback: "form", seq: result.seq },
    );
  }
  if (result.kind === "no_cursor") {
    return chatRefusal(
      caller.requestId, 409, "chat_closed",
      "The interview chat has finished; review and submit on the form",
    );
  }
  return chatRefusal(
    caller.requestId, 409, "response_not_writable",
    "This interview can no longer take messages",
  );
}

/** The typed turn: append with the derived question id, mark, record, key, then the scripted turn. */
async function typedTurn(
  request: NextRequest,
  caller: RespondentCaller,
  target: ChatTarget,
  text: string,
): Promise<Response> {
  const appended = await appendTypedMessage(caller.env.DB, target, text);
  if (!("seq" in appended)) {
    return appended.kind === "no_cursor"
      ? chatRefusal(
        caller.requestId, 409, "chat_closed",
        "The interview chat has finished; review and submit on the form",
      )
      : chatRefusal(
        caller.requestId, 409, "response_not_writable",
        "This interview can no longer take messages",
      );
  }
  // EBATT-844 (#2716): a stored message IS the respondent using the AI interviewer. Mark the
  // response before the key check, so the model-free preview (503 ai_unavailable) still flips it.
  await markResponseAiMode(caller.env.DB, target.responseId);
  recordTurn(caller.invitation.id);
  const key = boundAnthropicKey(caller.env);
  const model = key ? createAnthropic({ apiKey: key })(INTERVIEWER_MODEL) : undefined;
  const result = await runChatTurn({
    db: caller.env.DB,
    target,
    requestId: caller.requestId,
    startedAt: caller.startTime,
    body: { type: "typed", text, seq: appended.seq },
    model,
    modelId: model === undefined ? undefined : INTERVIEWER_MODEL,
    signal: request.signal,
  });
  return turnResponse(result, caller);
}

/** The open or tap turn: no model, and the response is marked ai only after a reply. */
async function scriptedTurn(
  request: NextRequest,
  caller: RespondentCaller,
  target: ChatTarget,
  body: Extract<ChatBody, { kind: "open" | "choice" }>,
): Promise<Response> {
  const result = await runChatTurn({
    db: caller.env.DB,
    target,
    requestId: caller.requestId,
    startedAt: caller.startTime,
    body: body.kind === "open" ? { type: "open" } : { type: "tap", choice: body.choice },
    signal: request.signal,
  });
  if (result.kind === "reply") await markResponseAiMode(caller.env.DB, target.responseId);
  return turnResponse(result, caller);
}

export async function POST(request: NextRequest): Promise<Response> {
  return withRespondent(request, "interview_chat_error", async (caller) => {
    const state = await loadRespondentState(caller.env.DB, caller.invitation);
    const gate = await chatGate(caller, state);
    if (gate instanceof Response) return gate;
    const body = await readChatBody(request, caller.requestId);
    if (body instanceof Response) return body;
    return body.kind === "text"
      ? typedTurn(request, caller, gate.target, body.text)
      : scriptedTurn(request, caller, gate.target, body);
  });
}

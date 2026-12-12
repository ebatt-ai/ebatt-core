"use client";

/**
 * EBATT-732 Sprint 4 (the spec's "Sprint 3 — the chat screen", renumbered by A3; SPEC §3 steps 4-7,
 * §4.3, amendments A5, A8 and A9): the respondent's chat screen.
 *
 * The screen renders counts only — the questions still open and the answers recorded, both read
 * from `GET /me` — never question text, ids, tags or goal codes (A8). The conversation it shows is
 * this visit's only: the hook keeps the turns in memory and the page never re-reads stored
 * messages, so the A8 history line says earlier messages are not shown here.
 *
 * The message box holds the raw typed string (`text-base`, so iOS does not zoom on focus, A9) and
 * every control is at least 44 px tall. "Send" posts the words unchanged. The secondary action is
 * "Continue with the form" and opens the form at once (SPEC §3 step 7) before a close; once the
 * latest reply is the interviewer's `close` move it becomes "Go to the review screen", reloads
 * `GET /me` and opens the review (EBATT-876). Under either label it stays enabled in every state.
 *
 * EBATT-859 Sprint 2: the hook opens (or resumes) the conversation on mount, so there is no
 * "write a first message" placeholder. Under the latest interviewer reply the screen shows the taps
 * that reply permits — "Prefer not to say" and "Doesn't apply" for a question, plus "That is my
 * answer" for a skip offer — and a tap posts the choice, never the draft.
 *
 * S4-D2: when an outcome proves nothing was stored (an `error` or a `retry`), the typed words go
 * back into the box with the server's message under it. A 500 or a thrown fetch keeps the
 * respondent's bubble as well (A5), so the words may appear twice; the box spares a retype and the
 * bubble says the message may have been stored.
 *
 * A fallback or a `form` outcome is the parent's call: it re-reads `GET /me` and opens the form
 * with the refusal's banner (S3-D4), so this screen only reports the outcome through `onForm`.
 *
 * EBATT-840: the box keeps an over-long message instead of letting the browser cut it. The live
 * count and the server's own sentence ("That message is too long") are shown, Send is off while
 * over the limit, and the route's `messageTooLong` stays the enforced bound.
 */
import { useState } from "react";
import { useInterviewChat } from "@/hooks/useInterviewChat";
import { buttonClassName, fieldClassName } from "@/components/ui/control-classes";
import {
  CHAT_BUTTON_LABELS,
  INTERVIEW_CHAT_MAX_CHARS,
} from "@/lib/interviews/interview-chat-request"; // runtime: allowed
import type { ChatChoice, ChatOutcome } from "@/lib/interviews/interview-chat-request";
import type { RespondentMeView } from "@/lib/interviews/respondent-state"; // import type ONLY
import { ALERT_CLASS, CARD_CLASS, MUTED_CLASS } from "./card-class";
import InterviewChatMessage from "./InterviewChatMessage";

/** PROVISIONAL copy (A10), pinned by interview-chat.test.tsx. */
const HEADING = "Your interview with eBatt Limited";
/** PROVISIONAL copy (EU AI Act Art 50(1)), pinned by interview-chat.test.tsx. */
const AI_NOTICE_LINE = "You are writing to an AI, not a person.";
/** A8: the page never replays stored messages; the hook keeps this visit's turns only. */
const HISTORY_LINE = "If you have written to the interviewer before, it remembers that conversation; earlier messages are not shown here.";
/** A5: the completion line, replacing the spec's "Every question has a recorded answer" sentence. */
const ALL_RECORDED_LINE = "Every core question has an entry. Continue with the form to review and submit.";
const MESSAGE_LABEL = "Your message";
const MESSAGE_ID = "interview-chat-message";
const SEND_LABEL = "Send";
const FORM_LABEL = "Continue with the form";
/** EBATT-876: the close reply's action; the same words the close script line names. */
const REVIEW_LABEL = "Go to the review screen";
/** EBATT-876: N counts every stored row, including a declined or not-applicable skip. */
const ANSWERED_LABEL = "Questions answered or skipped";
/** EBATT-876 (A1): the completion line while the chat is closed and nothing remains open. */
const CLOSED_ALL_RECORDED_LINE = "Every core question has an entry. Go to the review screen to check your answers and submit.";
/** The live count under the box; the textarea's `aria-describedby` names it. */
const COUNT_ID = "interview-chat-count";
/** The chat route's own sentence (`src/app/api/v1/interviews/me/chat/route.ts:150`). */
const TOO_LONG_LINE = "That message is too long";
/** The refusal line's id; named by `aria-describedby` only while the text is too long. */
const TOO_LONG_ID = "interview-chat-too-long";

export interface InterviewChatProps {
  me: RespondentMeView;
  /** Re-reads GET /me (useInterview().reload); the hook awaits it after a typed or tapped reply. */
  onTurnEnd: () => Promise<void>;
  /** banner null = the respondent chose the form; a string = a refusal's banner. */
  onForm: (banner: string | null) => void;
  /** EBATT-876: the close reply's action. The parent reloads GET /me, then opens ReviewSubmit. */
  onReview: () => Promise<void>;
}

/**
 * The notice for an outcome that may need one: the server's sentence for `error`, and for `retry`
 * the same sentence with the wait in seconds when the route named one. Every other outcome either
 * streamed a reply or leaves the screen through `onForm`, so it has no notice.
 */
function noticeFor(outcome: ChatOutcome): string | null {
  if (outcome.kind === "error") return outcome.message;
  if (outcome.kind === "retry") {
    return outcome.retryAfterSec === null
      ? outcome.message
      : `${outcome.message} (${outcome.retryAfterSec} s)`;
  }
  return null;
}

export default function InterviewChat(props: InterviewChatProps): React.ReactElement {
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const chat = useInterviewChat({
    onTurnEnd: props.onTurnEnd,
    onLeave: (outcome) => props.onForm(outcome.kind === "fallback" ? outcome.banner : null),
  });
  const remaining = props.me.progress.remaining.length;
  const tooLong = draft.length > INTERVIEW_CHAT_MAX_CHARS;
  const latest = chat.turns[chat.turns.length - 1];
  const buttons = latest?.role === "interviewer" ? latest.buttons ?? [] : [];
  /**
   * EBATT-876: the close reply is the last turn the screen can receive. Once it renders, Send is
   * disabled, so no respondent turn can follow it; the mount open adds no respondent turn either.
   */
  const closed = latest?.role === "interviewer" && latest.kind === "close";

  const submit = async (): Promise<void> => {
    const text = draft;
    if (text.trim() === "" || chat.sending || tooLong || closed) return;
    setDraft("");
    setNotice(null);
    const outcome = await chat.send(text);
    if (outcome === null) return;
    const message = noticeFor(outcome);
    if (message === null) return;
    setDraft(text);
    setNotice(message);
  };

  const choose = async (choice: ChatChoice): Promise<void> => {
    setNotice(null);
    const outcome = await chat.tap(choice);
    if (outcome === null) return;
    const message = noticeFor(outcome);
    if (message !== null) setNotice(message);
  };

  return (
    <main className="container mx-auto max-w-2xl px-4 py-12">
      <div className={CARD_CLASS}>
        <h1 className="text-2xl text-ink-bright">{HEADING}</h1>
        <p className="mt-2 text-ink">{AI_NOTICE_LINE}</p>
        <p className="mt-2 text-ink">{HISTORY_LINE}</p>
        <p className={`mt-2 ${MUTED_CLASS}`}>Questions remaining: {remaining}</p>
        <p className={`mt-2 ${MUTED_CLASS}`}>{ANSWERED_LABEL}: {props.me.answers.length}</p>
        {remaining === 0 && (
          <p className="mt-2 text-ink">{closed ? CLOSED_ALL_RECORDED_LINE : ALL_RECORDED_LINE}</p>
        )}
        <ol role="log" aria-label="Conversation" className="mt-4 space-y-3">
          {chat.turns.map((turn) => (
            <li key={turn.id}>
              <InterviewChatMessage turn={turn} />
            </li>
          ))}
        </ol>
        {buttons.length === 0 ? null : (
          <div className="mt-4 flex flex-wrap gap-3">
            {buttons.map((choice) => (
              <button key={choice} type="button"
                className={buttonClassName({ variant: "secondary" })}
                disabled={chat.sending} onClick={() => void choose(choice)}>
                {CHAT_BUTTON_LABELS[choice]}
              </button>
            ))}
          </div>
        )}
        <label htmlFor={MESSAGE_ID} className="mt-6 block text-ink">{MESSAGE_LABEL}</label>
        <textarea id={MESSAGE_ID} className={`${fieldClassName()} mt-2 text-base`}
          aria-describedby={tooLong ? `${COUNT_ID} ${TOO_LONG_ID}` : COUNT_ID}
          value={draft} onChange={(event) => setDraft(event.target.value)} />
        <p id={COUNT_ID} className={`mt-2 text-sm ${MUTED_CLASS}`}>
          {draft.length} / {INTERVIEW_CHAT_MAX_CHARS} characters
        </p>
        {tooLong ? <p id={TOO_LONG_ID} role="alert" className={ALERT_CLASS}>{TOO_LONG_LINE}</p> : null}
        {notice === null ? null : <p role="status" className={ALERT_CLASS}>{notice}</p>}
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" className={buttonClassName({ variant: closed ? "secondary" : "primary" })}
            disabled={chat.sending || remaining === 0 || tooLong || closed}
            onClick={() => void submit()}>{SEND_LABEL}</button>
          <button type="button" className={buttonClassName({ variant: closed ? "primary" : "secondary" })}
            onClick={() => (closed ? void props.onReview() : props.onForm(null))}>
            {closed ? REVIEW_LABEL : FORM_LABEL}
          </button>
        </div>
      </div>
    </main>
  );
}

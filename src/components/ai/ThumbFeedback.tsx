"use client";

/**
 * EBATT-481 Sprint 4 — the thumbs-up/down control for one assistant message.
 *
 * 1. **Ids.** Never inspects a `UIMessage` — the renderer passes an already
 *    resolved `serverMessageId` (§4.6), and every network call lives in the
 *    Sprint 2 hook behind `useMessageFeedbackContext()`.
 *
 * 2. **Raw `<button>` everywhere, including the qualifier chips.** Spec §4.6
 *    asks for `<Button variant="ghost" size="sm">` chips AND `aria-pressed` per
 *    chip; those cannot both hold, because `src/components/ui/Button.tsx` has a
 *    closed props interface with no rest-spread and silently drops
 *    `aria-pressed`/`aria-label`. A toggle without `aria-pressed` is not an
 *    accessible toggle, so accessibility wins and the chips reproduce the ghost
 *    variant's styling inline. Deliberate, planned deviation (plan F1); the
 *    alternative — aria passthrough on the shared Button — is out of envelope.
 *
 * 3. **zod reaches the client through this import.** `feedback-schemas.ts`
 *    evaluates `z.object(...)` at module scope and this is the first module to
 *    value-import from it (hook/store/projection stay type-only to avoid that).
 *    Knowingly done: §4.6 forbids re-typing the vocabulary and
 *    `feedback-schemas.ts:10-11` sanctions this import. `npm run guard:bundle`
 *    covers `/design-studio/page` only and is NOT evidence either way about the
 *    `/ai-assistant` bundle. Chips carry `data-qualifier` so Sprint 5 asserts
 *    the row against the imported constant, not against label text.
 */

import { useState } from "react";
import { useMessageFeedbackContext } from "@/components/ai/MessageFeedbackContext";
import {
  FEEDBACK_COMMENT_MAX_CHARS,
  FEEDBACK_QUALIFIERS,
  type FeedbackQualifier,
} from "@/lib/ai/feedback-schemas";
import type { UiFlag } from "@/lib/flags/ui-flag";

interface ThumbFeedbackProps {
  /** The persisted `ai_messages.id`, resolved by the caller. */
  serverMessageId: string;
  ui: UiFlag;
}

/** Derived, never re-listed (§4.6): 0074's CHECK already binds it. */
const DOWN_QUALIFIERS = FEEDBACK_QUALIFIERS.filter((q) => q !== "great");
const UP_QUALIFIERS: readonly FeedbackQualifier[] = ["great", "other"];

/** One lookup table, not scattered ternaries. */
const CHROME: Record<
  UiFlag,
  { idle: string; selected: string; sent: string; chip: string; chipOn: string }
> = {
  cosmic: {
    idle: "text-ink-2",
    // `rim` is a bare var(--rim), so `bg-rim/10` emits no CSS (operator
    // amendment 4); the solid ring utility carries the selected state instead.
    selected: "text-rim ring-1 ring-rim",
    sent: "text-rim",
    chip: "border-rim-hair hover:border-rim bg-transparent text-ink-2",
    chipOn: "border-rim text-rim",
  },
  legacy: {
    idle: "text-slate-400",
    selected: "text-cyan-400 bg-cyan-400/10 ring-1 ring-cyan-400",
    sent: "text-cyan-400",
    chip: "border-slate-600 hover:border-slate-400 bg-transparent text-slate-400",
    chipOn: "border-cyan-400 text-cyan-400",
  },
};
const THUMB_BASE =
  "min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed";
const CHIP_BASE =
  "min-h-[44px] px-3 rounded border text-xs disabled:opacity-50 disabled:cursor-not-allowed";

export default function ThumbFeedback({
  serverMessageId,
  ui,
}: ThumbFeedbackProps): React.ReactElement | null {
  const fb = useMessageFeedbackContext();
  const [comment, setComment] = useState("");
  const [sent, setSent] = useState(false);

  // A null context is the "not wired" state (§4.4); `enabled` is false for
  // anon / no-thread — neither renders a control that cannot save (PRD §0
  // decision 2). Every hook stays ABOVE this early return.
  if (!fb?.enabled) return null;

  const current = fb.byMessageId[serverMessageId] ?? null;
  const busy = fb.pending.has(serverMessageId);
  const skin = CHROME[ui];

  const onThumb = (vote: 1 | -1): void => {
    // A note belongs to the vote it was written for, and a new vote is unsent.
    setComment("");
    setSent(false);
    if (current?.vote === vote) {
      void fb.retractVote(serverMessageId);
      return;
    }
    // The vote fires immediately; the qualifier and comment never gate it.
    void fb.submitVote(serverMessageId, vote);
  };

  const onQualifier = (q: FeedbackQualifier): void => {
    if (!current) return;
    setSent(false);
    // Re-POST — the route upserts, so the row count stays 1.
    void fb.submitVote(serverMessageId, current.vote, { qualifier: q });
  };

  const onSend = async (): Promise<void> => {
    if (!current) return;
    setSent(false);
    const ok = await fb.submitVote(serverMessageId, current.vote, {
      ...(current.qualifier ? { qualifier: current.qualifier } : {}),
      comment,
    });
    if (!ok) return; // rolled back and toasted; keep the note for a retry
    setComment("");
    setSent(true);
  };

  const chips = current?.vote === 1 ? UP_QUALIFIERS : DOWN_QUALIFIERS;
  const panelLabel =
    current?.vote === 1
      ? "What was good about this answer?"
      : "Why was this unhelpful?";
  return (
    <div className="mt-2">
      <div className="flex items-center gap-1">
        <button
          type="button"
          data-testid="thumb-up"
          data-selected={current?.vote === 1 ? "true" : "false"}
          aria-label="Helpful answer"
          aria-pressed={current?.vote === 1}
          disabled={busy}
          onClick={() => onThumb(1)}
          className={`${THUMB_BASE} ${current?.vote === 1 ? skin.selected : skin.idle}`}
        >
          👍
        </button>
        <button
          type="button"
          data-testid="thumb-down"
          data-selected={current?.vote === -1 ? "true" : "false"}
          aria-label="Unhelpful answer"
          aria-pressed={current?.vote === -1}
          disabled={busy}
          onClick={() => onThumb(-1)}
          className={`${THUMB_BASE} ${current?.vote === -1 ? skin.selected : skin.idle}`}
        >
          👎
        </button>
      </div>
      {current ? (
        <div
          role="group"
          aria-label={panelLabel}
          data-testid="vote-reason-chips"
          className="mt-2 flex flex-col gap-2"
        >
          <div className="flex flex-wrap gap-1">
            {chips.map((q) => (
              <button
                key={q}
                type="button"
                data-qualifier={q}
                aria-pressed={current.qualifier === q}
                disabled={busy}
                onClick={() => onQualifier(q)}
                className={`${CHIP_BASE} capitalize ${skin.chip} ${current.qualifier === q ? skin.chipOn : ""}`}
              >
                {q.replace(/_/g, " ")}
              </button>
            ))}
          </div>
          <textarea
            aria-label="Optional comment"
            maxLength={FEEDBACK_COMMENT_MAX_CHARS}
            value={comment}
            disabled={busy}
            onChange={(e) => {
              setComment(e.target.value);
              setSent(false);
            }}
            className={`w-full rounded border bg-transparent p-2 text-sm ${skin.chip}`}
            rows={2}
          />
          <div className="flex items-center justify-between">
            <span aria-live="polite" className={`text-xs ${skin.idle}`}>
              {FEEDBACK_COMMENT_MAX_CHARS - comment.length} characters remaining
            </span>
            <div className="flex items-center gap-2">
              {sent ? (
                <span
                  role="status"
                  data-testid="feedback-sent"
                  className={`text-xs ${skin.sent}`}
                >
                  Sent
                </span>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => void onSend()}
                className={`${CHIP_BASE} ${skin.chip}`}
              >
                Send
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

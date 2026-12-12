"use client";

/**
 * ResumeBanner — EBATT-221 Sprint 4 (FR-mem-2, FR-mem-6).
 *
 * Presentational banner shown above the chat message list when an authenticated
 * user re-opens a project that already has a saved conversation. The prior turns
 * are rehydrated separately (via the shared hook's setMessages); this banner only
 * announces the resume and offers the Continue / View prior turns / Start fresh
 * actions. Surfaced in BOTH the Legacy and Cosmic variants from one shared state.
 *
 * Renders nothing when `thread` is null (anon, no prior thread, or dismissed) so
 * the parent can mount it unconditionally.
 */

import { useState } from "react";
import type {
  AiThreadRow,
  AiThreadCheckpointRow,
} from "@/lib/ai/chat-store";

export interface ResumeBannerProps {
  thread: AiThreadRow | null;
  checkpoint: AiThreadCheckpointRow | null;
  /** Unix-epoch SECONDS (D1 stores integer seconds — see plan R6). */
  lastMessageAt: number | null;
  /** EBATT-972: user+assistant turns currently rehydrated. */
  shownTurns: number;
  /** EBATT-972: user+assistant turns after the checkpoint. */
  conversationTurns: number;
  /** EBATT-972: older raw rows exist, so View prior turns is actionable. */
  hasOlder: boolean;
  /** EBATT-972: one older page is in flight. */
  isLoadingOlder?: boolean;
  /** EBATT-972 amendment A5: a failed older-page load, surfaced beside the button. */
  olderError?: string | null;
  /** Collapse the banner without touching the conversation. */
  onContinue?: () => void;
  /** Load the page before the earliest rehydrated turn (only shown when hasOlder). */
  onViewPriorTurns?: () => void;
  /** Archive the thread and clear the chat to start a new conversation. */
  onStartFresh: () => void;
}

const SUMMARY_EXCERPT_CHARS = 160;

/** Format a unix-epoch-SECONDS timestamp as a coarse relative string. */
function formatRelative(epochSeconds: number | null): string {
  if (!epochSeconds) return "recently";
  const deltaMs = Date.now() - epochSeconds * 1000;
  const sec = Math.max(0, Math.floor(deltaMs / 1000));
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} minute${min === 1 ? "" : "s"} ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hour${hr === 1 ? "" : "s"} ago`;
  const days = Math.floor(hr / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function truncate(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max).trimEnd()}…` : trimmed;
}

export default function ResumeBanner({
  thread,
  checkpoint,
  lastMessageAt,
  shownTurns,
  conversationTurns,
  hasOlder,
  isLoadingOlder = false,
  olderError = null,
  onContinue,
  onViewPriorTurns,
  onStartFresh,
}: ResumeBannerProps): React.ReactElement | null {
  const [confirmation, setConfirmation] = useState<string | null>(null);

  if (!thread) return null;

  // EBATT-972: count user+assistant turns (never `thread.total_turns`, which
  // includes tool rows) and say how many are currently shown.
  const countLabel =
    shownTurns < conversationTurns
      ? `${shownTurns} of ${conversationTurns} turn${conversationTurns === 1 ? "" : "s"} shown`
      : `${conversationTurns} turn${conversationTurns === 1 ? "" : "s"}`;
  const summary = checkpoint?.summary_text
    ? truncate(checkpoint.summary_text, SUMMARY_EXCERPT_CHARS)
    : null;

  const handleStartFresh = (): void => {
    setConfirmation("Started a fresh conversation.");
    onStartFresh();
  };

  return (
    <div
      data-testid="resume-banner"
      className="flex flex-col gap-2 border-b border-slate-800 bg-slate-900/40 px-4 py-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-slate-300">
          Resuming your previous conversation —{" "}
          <span
            data-testid="resume-turn-count"
            className="font-medium text-white"
          >
            {countLabel}
          </span>
          , last active {formatRelative(lastMessageAt)}.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onContinue}
            className="rounded-md border border-cyan-500/50 px-3 py-1 text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10"
          >
            Continue
          </button>
          {hasOlder && onViewPriorTurns && (
            <button
              type="button"
              onClick={onViewPriorTurns}
              disabled={isLoadingOlder}
              aria-busy={isLoadingOlder}
              className="rounded-md border border-slate-600 px-3 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-700 disabled:opacity-50"
            >
              {isLoadingOlder ? "Loading older turns…" : "View prior turns"}
            </button>
          )}
          {olderError !== null && (
            <p role="status" className="text-xs text-amber-400">
              {olderError}
            </p>
          )}
          <button
            type="button"
            onClick={handleStartFresh}
            className="rounded-md border border-slate-600 px-3 py-1 text-xs font-medium text-slate-400 transition-colors hover:bg-slate-700 hover:text-white"
          >
            Start fresh
          </button>
        </div>
      </div>

      {summary && (
        <p
          data-testid="resume-checkpoint-summary"
          className="text-xs text-slate-400"
        >
          Where we left off: {summary}
        </p>
      )}

      {/* Accessibility: announce the Start-fresh outcome to assistive tech. */}
      <div
        data-testid="resume-confirmation"
        role="status"
        aria-live="polite"
        className="sr-only"
      >
        {confirmation}
      </div>
    </div>
  );
}

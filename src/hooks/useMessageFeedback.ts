"use client";

/**
 * EBATT-481 Sprint 2 — the single owner of every call to the EBATT-479 feedback
 * API. No component talks to those routes directly.
 *
 * Reads `GET /api/v1/ai/threads/{id}/feedback` once per thread to seed the
 * caller's existing votes, then writes through
 * `POST|DELETE /api/v1/ai/messages/{id}/feedback` with optimistic UI and
 * captured-prior rollback.
 *
 * BOTH domain imports are type-only on purpose: `feedback-schemas.ts` imports
 * `zod` at runtime, and a value import here would drag zod into the
 * `/ai-assistant` client bundle. Sprint 2 needs only the two types.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/ToastProvider";
import type { PublicFeedback } from "@/lib/ai/feedback-projection";
import type { FeedbackQualifier } from "@/lib/ai/feedback-schemas";

export interface MessageFeedbackState {
  /** The caller's own vote per assistant message id; `null` means "no vote". */
  byMessageId: Record<string, PublicFeedback | null>;
  /** Message ids with a write in flight — the control renders disabled. */
  pending: Set<string>;
  /** False when there is no thread; the control should not render at all. */
  enabled: boolean;
  /**
   * True only when the POST was confirmed by the API (2xx, success,
   * result.feedback); false when there is no thread, a write is already in
   * flight, the API failed, or the network failed. On false the entry is rolled
   * back and the failure toast is shown.
   */
  submitVote(
    messageId: string,
    vote: 1 | -1,
    opts?: { qualifier?: FeedbackQualifier; comment?: string },
  ): Promise<boolean>;
  retractVote(messageId: string): Promise<void>;
}

/** Seconds → whole minutes, rounded UP, floor 1 (spec §4.3 clause 5). */
const SECONDS_PER_MINUTE = 60;

interface ToastCopy {
  title: string;
  body: string;
}

/**
 * The only place that reads an error envelope's `details`. Pure, so Sprint 3
 * can pin each row of spec §4.3 clause 5 independently.
 */
function failureCopy(status: number, data: unknown): ToastCopy {
  if (status === 401) {
    return {
      title: "Sign in to leave feedback",
      body: "Your session may have expired.",
    };
  }
  if (status === 429) {
    // Only 429 carries (and only 429 reads) `details` — `retryAfterSec`,
    // in SECONDS, from the shared 30/hour limiter.
    const details = (data as { error?: { details?: unknown } } | null)?.error
      ?.details as { retryAfterSec?: unknown } | undefined;
    const seconds =
      typeof details?.retryAfterSec === "number" ? details.retryAfterSec : 0;
    const minutes = Math.max(1, Math.ceil(seconds / SECONDS_PER_MINUTE));
    return {
      title: "Too many feedback submissions",
      body: `Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    };
  }
  if (status === 404) {
    return {
      title: "Couldn't save your feedback",
      body: "This message can no longer be rated.",
    };
  }
  return { title: "Couldn't save your feedback", body: "Please try again." };
}

const NETWORK_FAILURE: ToastCopy = {
  title: "Couldn't save your feedback",
  body: "Check your connection and try again.",
};

export function useMessageFeedback(
  threadId: string | null,
): MessageFeedbackState {
  const toast = useToast();
  const [byMessageId, setByMessageId] = useState<
    Record<string, PublicFeedback | null>
  >({});
  const [pending, setPending] = useState<Set<string>>(() => new Set());

  // Refs shadow both pieces of state. The write callbacks read the refs, never
  // the state: a `useCallback` capturing `byMessageId` would roll back to a
  // STALE prior and silently corrupt displayed state, and the duplicate-request
  // guard must see the CURRENT pending set, not the render-time one.
  const byMessageIdRef = useRef(byMessageId);
  const pendingRef = useRef(pending);

  const writeEntry = useCallback(
    (messageId: string, entry: PublicFeedback | null): void => {
      const next = { ...byMessageIdRef.current, [messageId]: entry };
      byMessageIdRef.current = next;
      setByMessageId(next);
    },
    [],
  );

  // A NEW Set on every mutation — mutating in place skips the re-render and the
  // control would never disable.
  const markPending = useCallback((messageId: string, on: boolean): void => {
    const next = new Set(pendingRef.current);
    if (on) next.add(messageId);
    else next.delete(messageId);
    pendingRef.current = next;
    setPending(next);
  }, []);

  // Clause 1/2: no thread → no network at all. A failed READ is swallowed to
  // the empty map and must never block voting, so `enabled` stays true.
  useEffect(() => {
    if (!threadId) {
      byMessageIdRef.current = {};
      setByMessageId({});
      return;
    }
    let cancelled = false;
    fetch(`/api/v1/ai/threads/${encodeURIComponent(threadId)}/feedback`, {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const data = await res.json().catch(() => null);
        if (cancelled || !data?.success || !data.result?.feedback) return;
        const seeded: Record<string, PublicFeedback | null> = {};
        for (const f of data.result.feedback as PublicFeedback[]) {
          seeded[f.messageId] = f;
        }
        byMessageIdRef.current = seeded;
        setByMessageId(seeded);
      })
      .catch(() => {
        /* a failed read must never block voting (clause 2) */
      });
    return () => {
      cancelled = true;
    };
  }, [threadId]);

  const submitVote = useCallback(
    async (
      messageId: string,
      vote: 1 | -1,
      opts?: { qualifier?: FeedbackQualifier; comment?: string },
    ): Promise<boolean> => {
      // Clause 6: drop a duplicate request while one is already in flight.
      if (!threadId || pendingRef.current.has(messageId)) return false;

      // Clause 3: roll back to the CAPTURED PRIOR entry, not to absent —
      // reverting a failed re-vote to absent would erase a real server-truth
      // vote from the UI on a transient 500.
      const prior = byMessageIdRef.current[messageId] ?? null;
      markPending(messageId, true);
      // Optimistic paint BEFORE the await, so it is observable.
      writeEntry(messageId, {
        messageId,
        vote,
        qualifier: opts?.qualifier ?? null,
        comment: opts?.comment ?? null,
        createdAt: prior?.createdAt ?? 0,
        updatedAt: 0,
      });

      try {
        const res = await fetch(
          `/api/v1/ai/messages/${encodeURIComponent(messageId)}/feedback`,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              vote,
              ...(opts?.qualifier ? { qualifier: opts.qualifier } : {}),
              ...(opts?.comment ? { comment: opts.comment } : {}),
            }),
          },
        );
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && data.result?.feedback) {
          // The route upserts and returns the full updated row — replace the
          // optimistic entry wholesale with server truth.
          writeEntry(messageId, data.result.feedback as PublicFeedback);
          return true;
        }
        writeEntry(messageId, prior);
        const copy = failureCopy(res.status, data);
        toast.fault(copy.title, copy.body);
        return false;
      } catch {
        writeEntry(messageId, prior);
        toast.fault(NETWORK_FAILURE.title, NETWORK_FAILURE.body);
        return false;
      } finally {
        markPending(messageId, false);
      }
    },
    [threadId, toast, markPending, writeEntry],
  );

  const retractVote = useCallback(
    async (messageId: string): Promise<void> => {
      if (!threadId || pendingRef.current.has(messageId)) return;

      const prior = byMessageIdRef.current[messageId] ?? null;
      markPending(messageId, true);
      writeEntry(messageId, null);

      try {
        const res = await fetch(
          `/api/v1/ai/messages/${encodeURIComponent(messageId)}/feedback`,
          { method: "DELETE", credentials: "include" },
        );
        if (res.ok) return;
        // The route returns 404 both for "no such message" and for "there was
        // no vote to retract", indistinguishably and by design. The latter is
        // exactly the state the caller asked for, and we cannot tell it from
        // the former, so 404 is success — no rollback, no toast.
        if (res.status === 404) return;
        const data = await res.json().catch(() => null);
        writeEntry(messageId, prior);
        const copy = failureCopy(res.status, data);
        toast.fault(copy.title, copy.body);
      } catch {
        writeEntry(messageId, prior);
        toast.fault(NETWORK_FAILURE.title, NETWORK_FAILURE.body);
      } finally {
        markPending(messageId, false);
      }
    },
    [threadId, toast, markPending, writeEntry],
  );

  return {
    byMessageId,
    pending,
    enabled: threadId !== null,
    submitVote,
    retractVote,
  };
}

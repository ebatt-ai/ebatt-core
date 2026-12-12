"use client";

/**
 * useActiveThread — EBATT-221 Sprint 4.
 *
 * Client read-model for a project's single active chat thread. Consumes the
 * Sprint 3 REST surface:
 *   - GET  /api/v1/ai/threads/active?projectId=…   (rehydrate)
 *   - POST /api/v1/ai/threads/<id>/archive {action} (start-fresh)
 *
 * Conventions mirror the repo's plain-fetch idiom (src/hooks/useRequestQuote.ts):
 * `fetch` + `credentials:"include"` + `res.ok` guard + `.result` extraction.
 * No SWR (the spec's "SWR-pattern" wording predates this repo; no swr dep exists).
 *
 * DEVIATION FROM PLAN (F4): the Sprint 3 GET returns `messages` as raw
 * `AiMessageRow[]` (see route.ts + loadActiveThreadForUser), NOT `UIMessage[]`
 * as the plan's §2.3 assumed. `useChat` needs `UIMessage[]`
 * (`{ id, role, parts:[{type:'text',text}] }`), so we map minimally here. This
 * is the planned F4 fallback ("map minimally in useActiveThread"), not the
 * Sprint-3 defect escalation — the shape is trivially convertible.
 * EBATT-536 (#1123): assistant rows are rebuilt with their step-start/text/tool
 * parts, and each `role:'tool'` row's outcome is joined onto the assistant row
 * that called it (`src/lib/ai/chat-turn-parts.ts`), so tool cards re-render on resume.
 *
 * Gating: when `enabled` is false (anon/loading) or there is no `projectId`,
 * the hook returns the empty shape and fires NO fetch (no second /api/auth/check;
 * the caller passes authState down — plan §2.5).
 */

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type { UIMessage } from "@ai-sdk/react";
import type {
  AiThreadRow,
  AiMessageRow,
  AiThreadCheckpointRow,
  ThreadCapStatus,
} from "@/lib/ai/chat-store";
import type { AssistantMessageMetadata } from "@/lib/ai/assistant-message-metadata";
import { assistantRowParts, indexToolResults } from "@/lib/ai/chat-turn-parts";

export interface UseActiveThreadParams {
  projectId: string | null | undefined;
  enabled: boolean;
}

export interface UseActiveThreadResult {
  thread: AiThreadRow | null;
  messages: UIMessage[];
  checkpoint: AiThreadCheckpointRow | null;
  cap: ThreadCapStatus | null;
  isLoading: boolean;
  error: string | null;
  /** A raw row after the checkpoint is older than the loaded union. */
  hasOlder: boolean;
  /** user+assistant rows after the checkpoint (the banner's total). */
  conversationTurns: number;
  /** One older page is in flight. */
  isLoadingOlder: boolean;
  /**
   * EBATT-972 amendment A5: a failed older-page load. Set only by `loadOlder`,
   * never by the initial fetch or archive, so the banner can surface it.
   */
  olderError: string | null;
  /**
   * Load the page immediately before the oldest loaded row. Resolves with the
   * merged UIMessage[] when a page arrived, or null when nothing older exists,
   * a request is in flight, or the project changed.
   */
  loadOlder: () => Promise<UIMessage[] | null>;
  /** Archive the active thread (server auto-creates a fresh one), then refresh. */
  archive: () => Promise<void>;
  /** Re-run the GET (e.g. after archive). */
  refresh: () => void;
}

/**
 * Pull a plain-text rendering out of a stored `ModelMessage.content` value
 * (string, or the Vercel AI SDK discriminated content-part array). Mirrors the
 * server-side `extractTextFromContent` in chat-store.ts but inlined to keep the
 * server module out of the client bundle. Tolerant of malformed JSON.
 */
function extractText(contentJson: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contentJson);
  } catch {
    return contentJson;
  }
  if (typeof parsed === "string") return parsed;
  if (!Array.isArray(parsed)) return "";
  return parsed
    .map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object") {
        const p = part as Record<string, unknown>;
        if (p.type === "text" && typeof p.text === "string") return p.text;
      }
      return "";
    })
    .filter(Boolean)
    .join(" ");
}

/** Map persisted `ai_messages` rows to the `UIMessage[]` shape `useChat` expects.
 *  EBATT-536: a tool row is never a message of its own — its outcome is joined
 *  onto the assistant row that called it, so the card re-renders on resume. */
function toUIMessages(rows: AiMessageRow[]): UIMessage[] {
  const toolResults = indexToolResults(rows);
  return rows
    .filter((r) => r.role === "user" || r.role === "assistant")
    .map((r) => ({
      id: r.id,
      role: r.role as "user" | "assistant",
      parts:
        r.role === "assistant"
          ? assistantRowParts(r.content_json, toolResults)
          : [{ type: "text" as const, text: extractText(r.content_json) }],
      // EBATT-481 §2.3: label the id explicitly. `id` already holds the same
      // value, but a consumer cannot tell a rehydrated id from a live SDK id by
      // inspection, and `readServerMessageId` must have exactly one input.
      // Stamped for assistant rows ONLY — a user turn is not votable.
      ...(r.role === "assistant"
        ? {
            metadata: {
              serverMessageId: r.id,
            } satisfies AssistantMessageMetadata,
          }
        : {}),
    }));
}

/** EBATT-972: prepend an older page, dropping rows already loaded, in turn order.
 *  Every UIMessage is rebuilt from the union so a tool result on one page still
 *  pairs with its assistant call on another. */
function mergeRows(current: AiMessageRow[], older: AiMessageRow[]): AiMessageRow[] {
  const seen = new Set(current.map((r) => r.id));
  return [...older.filter((r) => !seen.has(r.id)), ...current].sort(
    (a, b) => a.turn_index - b.turn_index || a.id.localeCompare(b.id),
  );
}

/** The user+assistant count of a page — the deploy-window fallback for `conversationTurns`. */
function countConversationRows(rows: AiMessageRow[]): number {
  return rows.filter((r) => r.role === "user" || r.role === "assistant").length;
}

export function useActiveThread({
  projectId,
  enabled,
}: UseActiveThreadParams): UseActiveThreadResult {
  const [thread, setThread] = useState<AiThreadRow | null>(null);
  const [rows, setRows] = useState<AiMessageRow[]>([]);
  const [checkpoint, setCheckpoint] = useState<AiThreadCheckpointRow | null>(
    null,
  );
  const [cap, setCap] = useState<ThreadCapStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasOlder, setHasOlder] = useState(false);
  const [conversationTurns, setConversationTurns] = useState(0);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const rowsRef = useRef<AiMessageRow[]>([]);
  const projectIdRef = useRef<string | null>(null);
  const hasOlderRef = useRef(false);
  const loadingOlderRef = useRef(false);
  /**
   * EBATT-972 amendment A7: bumped every time a new initial fetch starts
   * (project change, `refresh()`, `archive()`, disable). An older-page request
   * captures the value it started under and discards itself when it differs,
   * so a page requested before the most recent initial fetch can never merge
   * rows from a previous conversation. `projectIdRef` alone cannot do this for
   * `refresh()`/`archive()`, which leave the project unchanged.
   */
  const requestEpochRef = useRef(0);

  const messages = useMemo(() => toUIMessages(rows), [rows]);

  const applyRows = useCallback((next: AiMessageRow[]) => {
    rowsRef.current = next;
    setRows(next);
  }, []);

  const setOlderAvailable = useCallback((next: boolean) => {
    hasOlderRef.current = next;
    setHasOlder(next);
  }, []);

  const refresh = useCallback(() => setRefreshTick((t) => t + 1), []);

  useEffect(() => {
    // Anon/loading or no active project — empty shape, no network.
    if (!enabled || !projectId) {
      // A7: a paging request still in flight belongs to the previous state.
      requestEpochRef.current += 1;
      projectIdRef.current = null;
      setThread(null);
      applyRows([]);
      setCheckpoint(null);
      setCap(null);
      setIsLoading(false);
      setError(null);
      setOlderAvailable(false);
      setConversationTurns(0);
      loadingOlderRef.current = false;
      setIsLoadingOlder(false);
      setOlderError(null);
      return;
    }

    let cancelled = false;
    // A7: this fetch supersedes every older page requested before it, and the
    // paging affordances are closed until the new first page answers.
    requestEpochRef.current += 1;
    projectIdRef.current = projectId;
    setOlderAvailable(false);
    loadingOlderRef.current = false;
    setIsLoadingOlder(false);
    setIsLoading(true);
    setError(null);
    setOlderError(null);

    fetch(
      `/api/v1/ai/threads/active?projectId=${encodeURIComponent(projectId)}`,
      { credentials: "include", cache: "no-store" },
    )
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          // Non-200 (incl. 401) — treat as "no thread" so anon-race / errors
          // degrade gracefully to no banner. Surface the message for callers.
          setThread(null);
          applyRows([]);
          setCheckpoint(null);
          setCap(null);
          setError(`Failed to load thread (${res.status})`);
          setOlderAvailable(false);
          setConversationTurns(0);
          setIsLoading(false);
          return;
        }
        const data = (await res.json().catch(() => null)) as
          | {
              success?: boolean;
              result?: {
                thread: AiThreadRow | null;
                messages: AiMessageRow[];
                checkpoint: AiThreadCheckpointRow | null;
                cap: ThreadCapStatus | null;
                /** EBATT-972, additive: absent on a pre-972 worker. */
                hasOlder?: boolean;
                conversationTurns?: number;
              };
            }
          | null;
        if (cancelled) return;
        const result = data?.result;
        if (!data?.success || !result) {
          setThread(null);
          applyRows([]);
          setCheckpoint(null);
          setCap(null);
          setOlderAvailable(false);
          setConversationTurns(0);
          setIsLoading(false);
          return;
        }
        const firstPage = result.messages ?? [];
        setThread(result.thread ?? null);
        applyRows(firstPage);
        setCheckpoint(result.checkpoint ?? null);
        setCap(result.cap ?? null);
        setOlderAvailable(result.hasOlder === true);
        // Deploy-window fallback: a pre-972 worker balances this itself.
        setConversationTurns(
          typeof result.conversationTurns === "number"
            ? result.conversationTurns
            : countConversationRows(firstPage),
        );
        setIsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setThread(null);
        applyRows([]);
        setError("Network error loading thread");
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, enabled, refreshTick, applyRows, setOlderAvailable]);

  const loadOlder = useCallback(async (): Promise<UIMessage[] | null> => {
    if (!projectId || !hasOlderRef.current || loadingOlderRef.current) return null;
    const oldest = rowsRef.current.reduce(
      (min, r) => Math.min(min, r.turn_index),
      Number.POSITIVE_INFINITY,
    );
    if (!Number.isFinite(oldest)) return null;

    loadingOlderRef.current = true;
    setIsLoadingOlder(true);
    setError(null);
    setOlderError(null);

    // A7: a page is valid only for the initial fetch it was requested under.
    const epoch = requestEpochRef.current;
    const isStale = () => epoch !== requestEpochRef.current;

    try {
      const res = await fetch(
        `/api/v1/ai/threads/active?projectId=${encodeURIComponent(projectId)}&before=${oldest}`,
        { credentials: "include", cache: "no-store" },
      );
      if (isStale()) return null;
      if (!res.ok) {
        // EBATT-972 amendment A5: a failed older page is surfaced, not
        // swallowed. `hasOlder` stays true so the button can retry.
        setError("Could not load older turns");
        setOlderError("Could not load older turns");
        return null;
      }
      const data = (await res.json().catch(() => null)) as
        | {
            success?: boolean;
            result?: {
              messages?: AiMessageRow[];
              hasOlder?: boolean;
              conversationTurns?: number;
            };
          }
        | null;
      if (isStale()) return null;
      const result = data?.result;
      if (!data?.success || !result) {
        setError("Could not load older turns");
        setOlderError("Could not load older turns");
        return null;
      }
      const older = result.messages ?? [];
      if (older.length === 0) {
        setOlderAvailable(false);
        return null;
      }
      const merged = mergeRows(rowsRef.current, older);
      applyRows(merged);
      setOlderAvailable(result.hasOlder === true);
      if (typeof result.conversationTurns === "number") {
        setConversationTurns(result.conversationTurns);
      }
      return toUIMessages(merged);
    } catch {
      // A7: a discarded page reports nothing, not even a load failure.
      if (!isStale()) {
        setError("Could not load older turns");
        setOlderError("Could not load older turns");
      }
      return null;
    } finally {
      // A7: a discarded page must not close the spinner of a newer request.
      if (!isStale()) {
        loadingOlderRef.current = false;
        setIsLoadingOlder(false);
      }
    }
  }, [projectId, applyRows, setOlderAvailable]);

  const archive = useCallback(async () => {
    if (!thread) return;
    try {
      const res = await fetch(`/api/v1/ai/threads/${thread.id}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "archive" }),
      });
      if (!res.ok) {
        setError(`Failed to archive thread (${res.status})`);
        return;
      }
    } catch {
      setError("Network error archiving thread");
      return;
    }
    // Server auto-creates a fresh active thread; re-fetch the (now empty) one.
    refresh();
  }, [thread, refresh]);

  return {
    thread,
    messages,
    checkpoint,
    cap,
    isLoading,
    error,
    hasOlder,
    conversationTurns,
    isLoadingOlder,
    olderError,
    loadOlder,
    archive,
    refresh,
  };
}

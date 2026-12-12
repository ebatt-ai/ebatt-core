"use client";

/**
 * EBATT-222 Sprint 3 (FR-wiz-5) — authenticated Resume Surface.
 *
 * Rendered on /ai-assistant for a signed-in user with no active project (gated
 * by the caller — see AiAssistantClient). Lists the caller's recent project
 * chat-threads, most-recent activity first, with Resume / Start-fresh CTAs
 * instead of a blank chat. Anonymous users never see this (FR-wiz-6).
 *
 * Data: GET /api/v1/ai/threads/recent (plain-fetch idiom — `credentials:
 * "include"` + `res.ok` guard + `.result` extraction, mirroring useActiveThread).
 * The §4.3 RecentThreadsResponse rides in the apiSuccess `result` envelope.
 *
 * Visual style mirrors CosmicProjectLibraryRow's grid/Tailwind tokens, but this
 * is a deliberately lighter card (no rename/archive management coupling — plan
 * Finding 7). Local time-ago + truncate helpers; no shared helper exists.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { StageMeter } from "@/components/ui/StageMeter";
import type { RecentThreadSummary } from "@/lib/ai/chat-store";

const PAGE_SIZE = 20;

/** "time ago" over a unix-seconds timestamp (nullable last_message_at). */
function timeAgo(unixSeconds: number | null): string {
  if (unixSeconds === null) return "—";
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - unixSeconds);
  const units: Array<[number, string]> = [
    [60, "second"],
    [60, "minute"],
    [24, "hour"],
    [7, "day"],
    [4.345, "week"],
    [12, "month"],
    [Number.POSITIVE_INFINITY, "year"],
  ];
  let value = seconds;
  let unit = "second";
  for (const [size, name] of units) {
    if (value < size) {
      unit = name;
      break;
    }
    value = Math.floor(value / size);
    unit = name;
  }
  const rounded = Math.floor(value);
  if (rounded <= 0) return "just now";
  return `${rounded} ${unit}${rounded === 1 ? "" : "s"} ago`;
}

/**
 * Render a one-line excerpt from `latestExcerpt`, which is either a checkpoint
 * summary (plain text) or a message's `content_json` (a JSON-encoded string or
 * SDK content-part array). Tolerant of malformed JSON; truncates to 120 chars.
 */
function excerptText(latestExcerpt: string | null): string | null {
  if (!latestExcerpt) return null;
  let text = latestExcerpt;
  const trimmed = latestExcerpt.trim();
  if (trimmed.startsWith('"') || trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") {
        text = parsed;
      } else if (Array.isArray(parsed)) {
        text = parsed
          .map((p) => (typeof p === "string" ? p : typeof p?.text === "string" ? p.text : ""))
          .filter(Boolean)
          .join(" ");
      }
    } catch {
      // fall through with the raw string
    }
  }
  text = text.trim();
  if (!text) return null;
  return text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text;
}

interface RecentThreadsResponse {
  threads: RecentThreadSummary[];
  total: number;
  limit: number;
  offset: number;
}

function ResumeSurfaceCard({ thread }: { thread: RecentThreadSummary }): React.ReactElement {
  const excerpt = excerptText(thread.latestExcerpt);
  const resumeHref = `/ai-assistant?projectId=${encodeURIComponent(thread.projectContextId)}&intent=resume`;
  const freshHref = `${resumeHref}&fresh=1`;

  return (
    <li
      data-testid="resume-surface-card"
      className="flex flex-col gap-2 rounded-lg border border-rim-hair bg-surface-raised px-4 py-3 text-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {thread.projectCode ? (
              <span className="rounded border border-rim-hair bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-2">
                {thread.projectCode}
              </span>
            ) : null}
            <span className="truncate font-semibold text-ink-bright">
              {thread.projectName ?? "Untitled project"}
            </span>
          </div>
          <p className="mt-1 text-xs text-ink-3">Last active: {timeAgo(thread.lastMessageAt)}</p>
        </div>
        {typeof thread.stage === "number" ? (
          <div className="w-24 shrink-0">
            <StageMeter stage={thread.stage} />
          </div>
        ) : null}
      </div>

      {excerpt ? <p className="line-clamp-2 text-xs text-ink-2">{excerpt}</p> : null}

      <div className="mt-1 flex items-center gap-2">
        <Link
          href={resumeHref}
          data-testid="resume-link"
          className="rounded-md bg-rim px-3 py-1.5 text-xs font-medium text-ink-bright hover:bg-rim-deep"
        >
          Resume
        </Link>
        <Link
          href={freshHref}
          data-testid="start-fresh-link"
          className="rounded-md border border-rim-hair px-3 py-1.5 text-xs font-medium text-ink-2 hover:bg-surface"
        >
          Start fresh
        </Link>
      </div>
    </li>
  );
}

export default function ResumeSurface(): React.ReactElement {
  const [threads, setThreads] = useState<RecentThreadSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((nextOffset: number) => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    fetch(`/api/v1/ai/threads/recent?limit=${PAGE_SIZE}&offset=${nextOffset}`, {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          setError("Could not load your recent projects.");
          setThreads([]);
          return;
        }
        const body = (await res.json().catch(() => null)) as
          | { result?: RecentThreadsResponse }
          | null;
        const result = body?.result;
        setThreads(result?.threads ?? []);
        setTotal(result?.total ?? 0);
      })
      .catch(() => {
        if (!cancelled) {
          setError("Could not load your recent projects.");
          setThreads([]);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => load(offset), [offset, load]);

  const hasPrev = offset > 0;
  const hasNext = offset + PAGE_SIZE < total;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8" data-testid="resume-surface">
      <h2 className="text-lg font-semibold text-ink-bright">Pick up where you left off</h2>
      <p className="mt-1 text-sm text-ink-3">
        Resume a recent project chat, or start fresh.
      </p>

      {isLoading ? (
        <p className="mt-6 text-sm text-ink-3" data-testid="resume-surface-loading">
          Loading your recent projects…
        </p>
      ) : error ? (
        <p className="mt-6 text-sm text-fault" data-testid="resume-surface-error">
          {error}
        </p>
      ) : threads.length === 0 ? (
        <div className="mt-6 rounded-lg border border-rim-hair bg-surface-raised px-4 py-8 text-center" data-testid="resume-surface-empty">
          <p className="text-sm text-ink-2">You don&apos;t have any recent project chats yet.</p>
          <Link
            href="/projects"
            className="mt-3 inline-block rounded-md bg-rim px-4 py-2 text-sm font-medium text-ink-bright hover:bg-rim-deep"
          >
            Browse your projects
          </Link>
        </div>
      ) : (
        <>
          <ul className="mt-6 flex flex-col gap-3">
            {threads.map((t) => (
              <ResumeSurfaceCard key={t.threadId} thread={t} />
            ))}
          </ul>

          {(hasPrev || hasNext) && (
            <div className="mt-6 flex items-center justify-between text-sm">
              <button
                type="button"
                disabled={!hasPrev}
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
                className="rounded-md border border-rim-hair px-3 py-1.5 text-ink-2 disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-xs text-ink-3">
                {offset + 1}–{Math.min(offset + threads.length, total)} of {total}
              </span>
              <button
                type="button"
                disabled={!hasNext}
                onClick={() => setOffset((o) => o + PAGE_SIZE)}
                className="rounded-md border border-rim-hair px-3 py-1.5 text-ink-2 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";

interface QueueItem {
  request: {
    id: string;
    status: string;
    submitted_at: number;
    claimed_at: number | null;
    question_body: string;
  };
  project: {
    projectId: string;
    projectName: string | null;
    projectCode: string | null;
    stage: number | null;
  };
  questionExcerpt: string;
}

interface QueueResponse {
  success?: boolean;
  result?: {
    pending: QueueItem[];
    inProgressByMe: QueueItem[];
  };
  error?: { type?: string; message?: string };
}

function formatTimeAgo(unixSec: number): string {
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffSec / 3600);
  return `${diffH}h ago`;
}

export default function ExpertQueueClient(): React.ReactElement {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<QueueItem[]>([]);
  const [inProgressByMe, setInProgressByMe] = useState<QueueItem[]>([]);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadQueue = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      const res = await fetch("/api/v1/expert-queue", {
        credentials: "include",
        cache: "no-store",
      });
      if (res.status === 401) {
        window.location.href = "/auth/login?returnTo=%2Fexpert-queue";
        return;
      }
      const data = (await res.json()) as QueueResponse;
      if (res.status === 403) {
        setError("You are not authorized to view this page.");
        setLoading(false);
        return;
      }
      if (!res.ok || !data.success || !data.result) {
        setError(data?.error?.message ?? "Could not load queue");
        setLoading(false);
        return;
      }
      setPending(data.result.pending ?? []);
      setInProgressByMe(data.result.inProgressByMe ?? []);
      setLoading(false);
    } catch {
      setError("Could not load queue");
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleClaim = useCallback(
    async (id: string): Promise<void> => {
      setClaimingId(id);
      setToast(null);
      try {
        const res = await fetch(
          `/api/v1/expert-queue/${encodeURIComponent(id)}/claim`,
          {
            method: "POST",
            credentials: "include",
            cache: "no-store",
          },
        );
        if (res.status === 409) {
          setToast("Already claimed by another consultant — refreshing");
          await loadQueue();
          setClaimingId(null);
          return;
        }
        if (!res.ok) {
          setToast("Could not claim — try again");
          setClaimingId(null);
          return;
        }
        await loadQueue();
        setClaimingId(null);
      } catch {
        setToast("Could not claim — try again");
        setClaimingId(null);
      }
    },
    [loadQueue],
  );

  if (loading) {
    return (
      <main className="min-h-screen bg-gray-900 text-white p-6">
        <div className="mx-auto max-w-4xl">
          <p className="text-slate-400">Loading queue…</p>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main className="min-h-screen bg-gray-900 text-white p-6">
        <div className="mx-auto max-w-4xl">
          <h1 className="text-2xl font-semibold mb-2">Expert Queue</h1>
          <p className="text-amber-400" role="alert">
            {error}
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-900 text-white p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        <header>
          <h1 className="text-2xl font-semibold">
            Expert Queue ({pending.length} pending, {inProgressByMe.length}{" "}
            in-progress)
          </h1>
        </header>

        {toast && (
          <div
            className="rounded-lg bg-amber-900/40 border border-amber-700 p-3 text-amber-200 text-sm"
            role="status"
          >
            {toast}
          </div>
        )}

        <section
          data-testid="expert-queue-pending"
          className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-4 space-y-3"
        >
          <header className="flex items-baseline justify-between">
            <h2 className="text-sm font-medium text-slate-200">Pending</h2>
          </header>
          {pending.length === 0 ? (
            <p className="text-sm text-slate-400">
              No pending requests right now. Check back soon.
            </p>
          ) : (
            <ul className="divide-y divide-slate-700/60">
              {pending.map((item) => (
                <li
                  key={item.request.id}
                  className="py-3 flex items-start justify-between gap-4"
                >
                  <div className="flex flex-col min-w-0">
                    <span className="text-slate-200 text-sm">
                      {item.project.projectName ?? "Untitled project"}
                    </span>
                    <span className="text-xs text-slate-500">
                      Stage {item.project.stage ?? "—"} · submitted{" "}
                      {formatTimeAgo(item.request.submitted_at)}
                    </span>
                    <span className="text-xs text-slate-400 mt-1 truncate">
                      {item.questionExcerpt}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleClaim(item.request.id)}
                    disabled={claimingId === item.request.id}
                    className="px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors disabled:opacity-50"
                  >
                    {claimingId === item.request.id ? "Claiming…" : "Claim →"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section
          data-testid="expert-queue-in-progress"
          className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-4 space-y-3"
        >
          <header className="flex items-baseline justify-between">
            <h2 className="text-sm font-medium text-slate-200">
              In progress (claimed by you)
            </h2>
          </header>
          {inProgressByMe.length === 0 ? (
            <p className="text-sm text-slate-400">No claimed requests.</p>
          ) : (
            <ul className="divide-y divide-slate-700/60">
              {inProgressByMe.map((item) => (
                <li
                  key={item.request.id}
                  className="py-3 flex items-start justify-between gap-4"
                >
                  <div className="flex flex-col min-w-0">
                    <span className="text-slate-200 text-sm">
                      {item.project.projectName ?? "Untitled project"}
                    </span>
                    <span className="text-xs text-slate-500">
                      Stage {item.project.stage ?? "—"} · claimed{" "}
                      {formatTimeAgo(
                        item.request.claimed_at ?? item.request.submitted_at,
                      )}
                    </span>
                    <span className="text-xs text-slate-400 mt-1 truncate">
                      {item.questionExcerpt}
                    </span>
                  </div>
                  <a
                    href={`/expert-queue/${encodeURIComponent(item.request.id)}`}
                    className="px-3 py-1.5 text-sm font-medium text-slate-200 hover:text-white border border-slate-600 hover:bg-slate-700 rounded-md transition-colors"
                  >
                    Open →
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

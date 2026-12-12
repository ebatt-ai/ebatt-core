/**
 * ExpertReplyClient (EBATT-269 Sprint 3).
 *
 * Client surface for a consultant replying to a claimed request. Loads the
 * request from the already-scoped GET /api/v1/expert-queue list (inProgressByMe
 * is server-scoped to status='in-progress' AND expert_user_id = caller, so the
 * caller is provably the claiming consultant — no new single-request endpoint
 * needed). Shows the original question verbatim, takes the reply, and submits it
 * via the Sprint-2 useSubmitExpertReply hook, which renders the EXPERT_ADVICE
 * PDF in the browser and POSTs the multipart payload to the reply route.
 *
 * answeredAt is client-set for the PDF header only; the route sets the
 * authoritative answered_at server-side.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { useSubmitExpertReply } from "@/hooks/useSubmitExpertReply";
import type { ExpertAdvicePDFProps } from "@/components/comms/ExpertAdvicePDF";

// Identical shape to ExpertQueueClient.tsx:5-20 (the GET list entry).
interface QueueItem {
  request: {
    id: string;
    status: string;
    submitted_at: number;
    claimed_at: number | null;
    question_body: string;
    // cal.com booking columns carried by the route's `SELECT er.*` (EBATT-283).
    calcom_booking_uid: string | null;
    scheduled_at: number | null;
    booking_status: string | null;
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

const MIN_REPLY = 20;
const MAX_REPLY = 20000;

/** Deterministic UTC formatting so the booked time is timezone-stable. */
function formatScheduledAt(scheduledAtSec: number): string {
  return new Date(scheduledAtSec * 1000).toLocaleString("en-US", {
    timeZone: "UTC",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

interface ExpertReplyClientProps {
  requestId: string;
  expert: { name: string; role: string };
}

export default function ExpertReplyClient({
  requestId,
  expert,
}: ExpertReplyClientProps): React.ReactElement {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [item, setItem] = useState<QueueItem | null>(null);
  const [reply, setReply] = useState("");
  const [success, setSuccess] = useState(false);

  const { submitReply, submitting, error } = useSubmitExpertReply();

  const loadRequest = useCallback(async (): Promise<void> => {
    setLoadError(null);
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
        setLoadError("You are not authorized to view this page.");
        setLoading(false);
        return;
      }
      if (!res.ok || !data.success || !data.result) {
        setLoadError(data?.error?.message ?? "Could not load request");
        setLoading(false);
        return;
      }
      const found =
        data.result.inProgressByMe?.find(
          (i) => i.request.id === requestId,
        ) ?? null;
      setItem(found);
      setLoading(false);
    } catch {
      setLoadError("Could not load request");
      setLoading(false);
    }
  }, [requestId]);

  useEffect(() => {
    void loadRequest();
  }, [loadRequest]);

  const handleSubmit = useCallback(async (): Promise<void> => {
    if (!item) return;
    const props: ExpertAdvicePDFProps = {
      question: item.request.question_body,
      reply,
      project: {
        name: item.project.projectName ?? "",
        code: item.project.projectCode ?? "",
        stage: item.project.stage ?? 0,
      },
      expert,
      submittedAt: item.request.submitted_at,
      answeredAt: Math.floor(Date.now() / 1000),
    };
    try {
      await submitReply(requestId, props);
      setSuccess(true);
    } catch {
      // The hook already set `error`; state reflects the failure.
    }
  }, [item, reply, expert, requestId, submitReply]);

  if (loading) {
    return (
      <main className="min-h-screen bg-gray-900 text-white p-6">
        <div className="mx-auto max-w-4xl">
          <p className="text-slate-400">Loading request…</p>
        </div>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="min-h-screen bg-gray-900 text-white p-6">
        <div className="mx-auto max-w-4xl">
          <h1 className="text-2xl font-semibold mb-2">Expert Reply</h1>
          <p className="text-amber-400" role="alert">
            {loadError}
          </p>
        </div>
      </main>
    );
  }

  if (!item) {
    return (
      <main className="min-h-screen bg-gray-900 text-white p-6">
        <div className="mx-auto max-w-4xl space-y-4">
          <h1 className="text-2xl font-semibold">Request not found</h1>
          <p className="text-slate-400">
            This request is not in your in-progress queue. It may have been
            answered, claimed by another consultant, or the link is stale.
          </p>
          <a
            href="/expert-queue"
            className="inline-block px-3 py-1.5 text-sm font-medium text-slate-200 hover:text-white border border-slate-600 hover:bg-slate-700 rounded-md transition-colors"
          >
            ← Back to queue
          </a>
        </div>
      </main>
    );
  }

  if (success) {
    return (
      <main className="min-h-screen bg-gray-900 text-white p-6">
        <div className="mx-auto max-w-4xl space-y-4">
          <h1 className="text-2xl font-semibold">Reply submitted</h1>
          <p className="text-slate-300" role="status">
            Your expert reply was sent and the PDF was filed to the project.
          </p>
          <a
            href="/expert-queue"
            className="inline-block px-3 py-1.5 text-sm font-medium text-slate-200 hover:text-white border border-slate-600 hover:bg-slate-700 rounded-md transition-colors"
          >
            ← Back to queue
          </a>
        </div>
      </main>
    );
  }

  const tooShort = reply.trim().length < MIN_REPLY;
  const tooLong = reply.length > MAX_REPLY;
  const submitDisabled = submitting || tooShort || tooLong;

  return (
    <main className="min-h-screen bg-gray-900 text-white p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="space-y-1">
          <a
            href="/expert-queue"
            className="text-xs text-slate-400 hover:text-slate-200"
          >
            ← Back to queue
          </a>
          <h1 className="text-2xl font-semibold">
            {item.project.projectName ?? "Untitled project"}
          </h1>
          <p className="text-xs text-slate-500">
            Stage {item.project.stage ?? "—"}
            {item.project.projectCode ? ` · ${item.project.projectCode}` : ""}
          </p>
          {item.request.booking_status && (
            <p data-testid="queue-booking" className="text-xs text-emerald-400">
              Call {item.request.booking_status}
              {item.request.scheduled_at != null
                ? ` · ${formatScheduledAt(item.request.scheduled_at)} UTC`
                : ""}
            </p>
          )}
        </header>

        <section className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-4 space-y-2">
          <h2 className="text-sm font-medium text-slate-200">Question</h2>
          <p className="text-sm text-slate-300 whitespace-pre-wrap">
            {item.request.question_body}
          </p>
        </section>

        <section className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-4 space-y-3">
          <label
            htmlFor="expert-reply"
            className="block text-sm font-medium text-slate-200"
          >
            Your reply
          </label>
          <textarea
            id="expert-reply"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            rows={12}
            disabled={submitting}
            className="w-full rounded-md bg-gray-950 border border-slate-700 p-3 text-sm text-slate-100 focus:border-blue-500 focus:outline-none disabled:opacity-50"
            placeholder="Write your expert advice here (minimum 20 characters)…"
          />
          <div className="flex items-center justify-between">
            <span
              className={`text-xs ${
                tooShort || tooLong ? "text-amber-400" : "text-slate-500"
              }`}
            >
              {reply.length} / {MAX_REPLY}
              {tooShort ? ` · ${MIN_REPLY} char minimum` : ""}
            </span>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={submitDisabled}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors disabled:opacity-50"
            >
              {submitting ? "Submitting…" : "Submit reply"}
            </button>
          </div>
          {error && (
            <p className="text-amber-400 text-sm" role="alert">
              {error}
            </p>
          )}
        </section>
      </div>
    </main>
  );
}

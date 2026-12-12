"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { BookingStatus } from "@/lib/expert/types";
import AskAnExpertModal from "./AskAnExpertModal";

export interface ExpertRequestSummary {
  id: string;
  status:
    | "pending"
    | "in-progress"
    | "answered"
    | "cancelled"
    | "refunded";
  submittedAt: number;
  docRegisterId: string | null;
  // cal.com booking state (EBATT-283). Optional so existing callers that omit
  // them still type-check; the queries.ts summary supplies them non-optionally.
  scheduledAt?: number | null;
  bookingStatus?: BookingStatus | null;
}

interface Props {
  projectId: string;
  /** EBATT-BUGFIX-357: null = unknown/error balance → modal gate fails open. */
  creditsRemaining: number | null;
  existingRequest?: ExpertRequestSummary | null;
  /** EBATT-882: show the /reviewed-design link only while the owner has the offer on sale. */
  reviewedDesignOn?: boolean;
}

function formatHoursAgo(submittedAtSec: number): string {
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - submittedAtSec);
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffSec / 3600);
  return `${diffH}h ago`;
}

/** Deterministic UTC formatting so the booked time is timezone-stable. */
function formatScheduledAt(scheduledAtSec: number): string {
  return new Date(scheduledAtSec * 1000).toLocaleString("en-US", {
    timeZone: "UTC",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function bookingLabel(status: BookingStatus | null | undefined): string {
  if (status === "rescheduled") return "Call rescheduled";
  if (status === "cancelled") return "Call cancelled";
  return "Call booked";
}

export default function AskAnExpertCard({
  projectId,
  creditsRemaining,
  existingRequest = null,
  reviewedDesignOn = false,
}: Props): React.ReactElement {
  const router = useRouter();
  const [modalOpen, setModalOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // EBATT-BUGFIX-357 (attempt 2): gate the modal on the LIVE balance, not the
  // SSR `creditsRemaining` prop. That prop is captured once at server render and
  // can be stale (RSC router cache, CDN, or a page load that predates a credit
  // grant), which false-blocked Submit for an account that actually had credits.
  // Seed from the prop, then refresh from the SAME endpoint the Credits page uses
  // so the modal gate and the Credits page agree by construction.
  const [liveCredits, setLiveCredits] = useState<number | null>(creditsRemaining);

  const refreshLiveCredits = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch("/api/credits/balance", {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) return; // 401/500 → keep the prop fallback (fail-opens on null)
      const data = (await res.json()) as {
        success?: boolean;
        balance?: { total_credits?: number };
      };
      if (data.success && typeof data.balance?.total_credits === "number") {
        setLiveCredits(data.balance.total_credits);
      }
    } catch {
      // Do NOT clobber liveCredits — fall back to the SSR prop (which itself
      // fail-opens on null). A network/parse failure must not block Submit.
    }
  }, []);

  // Refresh on mount and again whenever the modal opens, so the gate reflects
  // the balance the user currently sees on the Credits page.
  useEffect(() => {
    void refreshLiveCredits();
  }, [refreshLiveCredits]);

  useEffect(() => {
    if (modalOpen) void refreshLiveCredits();
  }, [modalOpen, refreshLiveCredits]);

  const handleCancel = useCallback(async (): Promise<void> => {
    if (!existingRequest || cancelling) return;
    setCancelling(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/v1/expert-requests/${encodeURIComponent(existingRequest.id)}`,
        {
          method: "DELETE",
          credentials: "include",
          cache: "no-store",
        },
      );
      if (!res.ok) {
        setError("Could not cancel request");
        setCancelling(false);
        return;
      }
      router.refresh();
    } catch {
      setError("Could not cancel request");
      setCancelling(false);
    }
  }, [existingRequest, cancelling, router]);

  const status = existingRequest?.status;
  const isReady =
    !existingRequest || status === "cancelled" || status === "refunded";
  const isPending = status === "pending";
  const isInProgress = status === "in-progress";
  const isAnswered = status === "answered";

  return (
    <section
      data-testid="ask-expert-card"
      className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-4 space-y-3"
    >
      <header className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium text-slate-200">
          {isPending
            ? "Pending review"
            : isInProgress
              ? "Expert is reviewing"
              : isAnswered
                ? "Reply received"
                : "Ask an expert"}
        </h2>
      </header>

      {error && (
        <p className="text-xs text-red-400" role="alert">
          {error}
        </p>
      )}

      {existingRequest?.scheduledAt != null && (
        <div
          data-testid="expert-booking"
          className="rounded-md border border-emerald-700/40 bg-emerald-900/20 px-3 py-2 space-y-0.5"
        >
          <p className="text-sm font-medium text-emerald-300">
            {bookingLabel(existingRequest.bookingStatus)}
          </p>
          <p className="text-xs text-slate-400">
            {formatScheduledAt(existingRequest.scheduledAt)} UTC
          </p>
        </div>
      )}

      {isReady && (
        <>
          <p className="text-sm text-slate-400">
            A licensed PE will review your project and reply within 48h. Cost:
            5 credits.
          </p>
          <div>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors"
            >
              Request review
            </button>
          </div>
          {reviewedDesignOn ? (
            <a href="/reviewed-design" className="text-sm text-blue-400 underline underline-offset-2">
              Get a reviewed design
            </a>
          ) : null}
        </>
      )}

      {isPending && existingRequest && (
        <>
          <p className="text-sm text-slate-300">
            Submitted {formatHoursAgo(existingRequest.submittedAt)}
          </p>
          <p className="text-xs text-slate-500">
            Refundable for 24h while the expert hasn&rsquo;t started review.
          </p>
          <div>
            <button
              type="button"
              onClick={() => void handleCancel()}
              disabled={cancelling}
              className="px-3 py-1.5 text-sm font-medium text-slate-200 hover:text-white border border-slate-600 hover:bg-slate-700 rounded-md transition-colors disabled:opacity-50"
            >
              {cancelling ? "Cancelling…" : "Cancel"}
            </button>
          </div>
        </>
      )}

      {isInProgress && existingRequest && (
        <p className="text-sm text-slate-300">
          Started {formatHoursAgo(existingRequest.submittedAt)}
        </p>
      )}

      {isAnswered && existingRequest && (
        <>
          <p className="text-sm text-slate-300">
            Replied {formatHoursAgo(existingRequest.submittedAt)}
          </p>
          <div>
            <a
              href={`/projects/${encodeURIComponent(projectId)}#documents`}
              className="inline-block px-3 py-1.5 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded-md transition-colors"
            >
              View advice
            </a>
          </div>
        </>
      )}

      <AskAnExpertModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        projectId={projectId}
        creditsRemaining={liveCredits}
        onSubmitted={() => {
          setModalOpen(false);
          router.refresh();
        }}
      />
    </section>
  );
}

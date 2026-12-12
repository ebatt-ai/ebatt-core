"use client";

import { useCallback, useEffect, useState } from "react";
import { X, ExternalLink } from "lucide-react";
import Cal from "@calcom/embed-react";
import {
  CREDITS_PER_EXPERT_REQUEST,
  EXPERT_QUESTION_MIN_CHARS,
  EXPERT_QUESTION_MAX_CHARS,
} from "@/lib/expert/types";

interface Props {
  open: boolean;
  onClose: () => void;
  projectId: string;
  /** EBATT-BUGFIX-357: null = unknown/error balance → gate fails open (server 402 is authoritative). */
  creditsRemaining: number | null;
  onSubmitted?: (expertRequestId: string) => void;
  initialQuestion?: string;
  // Both optional → no required changes at the existing call sites (EBATT-283 S5).
  prefillName?: string;
  prefillEmail?: string;
}

interface SubmitResponse {
  success?: boolean;
  result?: {
    expertRequestId?: string;
    creditsRemaining?: number;
  };
  error?: { type?: string; message?: string };
}

// Split a cal.com booking URL into the calOrigin + calLink pair the embed wants;
// null on a bad/empty URL so the step falls back to the new-tab link only.
function parseCalTarget(
  url: string,
): { calOrigin: string; calLink: string } | null {
  try {
    const u = new URL(url);
    const calLink = u.pathname.replace(/^\/+/, "");
    if (!calLink) return null;
    return { calOrigin: u.origin, calLink };
  } catch {
    return null;
  }
}

export default function AskAnExpertModal({
  open,
  onClose,
  projectId,
  creditsRemaining,
  onSubmitted,
  initialQuestion,
  prefillName,
  prefillEmail,
}: Props): React.ReactElement | null {
  const [questionBody, setQuestionBody] = useState(initialQuestion ?? "");
  const [includeChatTranscript, setIncludeChatTranscript] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // EBATT-283 S5: internal step machine for the flag-gated booking step.
  const [step, setStep] = useState<"form" | "booking">("form");
  const [bookedId, setBookedId] = useState<string | null>(null);

  const bookingEnabled =
    process.env.NEXT_PUBLIC_EXPERT_BOOKING_ENABLED === "true";
  const bookingUrl = process.env.NEXT_PUBLIC_CALCOM_BOOKING_URL ?? "";

  useEffect(() => {
    if (open) {
      setQuestionBody(initialQuestion ?? "");
      setIncludeChatTranscript(false);
      setError(null);
      setSubmitting(false);
      setStep("form");
      setBookedId(null);
    }
  }, [open, initialQuestion]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent): void => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  // EBATT-BUGFIX-357: fail OPEN on an unknown (null) balance — only block when the
  // balance is a KNOWN finite number below the cost. The explicit `!= null` guard is
  // load-bearing: JS coerces `null < 5` to true, so a bare comparison would re-block.
  const insufficientCredits =
    creditsRemaining != null && creditsRemaining < CREDITS_PER_EXPERT_REQUEST;

  const handleSubmit = useCallback(
    async (e: React.FormEvent): Promise<void> => {
      e.preventDefault();
      const trimmed = questionBody.trim();
      if (
        trimmed.length < EXPERT_QUESTION_MIN_CHARS ||
        trimmed.length > EXPERT_QUESTION_MAX_CHARS
      ) {
        setError(
          `Question must be ${EXPERT_QUESTION_MIN_CHARS}–${EXPERT_QUESTION_MAX_CHARS} characters`,
        );
        return;
      }
      if (insufficientCredits) {
        return;
      }

      setSubmitting(true);
      setError(null);

      try {
        const res = await fetch("/api/v1/expert-requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          cache: "no-store",
          body: JSON.stringify({
            projectId,
            questionBody: trimmed,
            includeChatTranscript,
          }),
        });
        const data = (await res.json()) as SubmitResponse;
        const expertRequestId = data?.result?.expertRequestId;
        if (!res.ok || !data.success || !expertRequestId) {
          setError(data?.error?.message ?? "Could not submit request");
          setSubmitting(false);
          return;
        }
        // EBATT-283 S5: with the flag on, advance to the inline booking step and
        // defer onSubmitted/onClose until the user books or skips. Flag off →
        // byte-for-byte the prior behaviour (submit closes immediately).
        if (bookingEnabled && bookingUrl) {
          setBookedId(expertRequestId);
          setStep("booking");
          setSubmitting(false);
          return;
        }
        if (onSubmitted) onSubmitted(expertRequestId);
        onClose();
      } catch {
        setError("Could not submit request");
        setSubmitting(false);
      }
    },
    [
      questionBody,
      includeChatTranscript,
      projectId,
      insufficientCredits,
      onClose,
      onSubmitted,
      bookingEnabled,
      bookingUrl,
    ],
  );

  const handleSkipBooking = useCallback((): void => {
    if (onSubmitted && bookedId) onSubmitted(bookedId);
    onClose();
  }, [onSubmitted, bookedId, onClose]);

  if (!open) return null;

  const charCount = questionBody.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ask-expert-title"
    >
      <div className="relative w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-700">
          <h2
            id="ask-expert-title"
            className="text-lg font-semibold text-white"
          >
            {step === "booking" ? "Book your call" : "Request expert review"}
          </h2>
          <button
            onClick={onClose}
            disabled={submitting}
            aria-label="Close"
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {step === "booking" ? (
          <BookingStep
            calTarget={parseCalTarget(bookingUrl)}
            bookingUrl={bookingUrl}
            expertRequestId={bookedId ?? ""}
            prefillName={prefillName}
            prefillEmail={prefillEmail}
            onSkip={handleSkipBooking}
          />
        ) : (
        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4">
          {error && (
            <div className="px-3 py-2 text-sm text-red-300 bg-red-900/30 border border-red-800 rounded-lg" role="alert">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="expert-question"
              className="block text-sm font-medium text-slate-300 mb-1"
            >
              Your question for the expert
            </label>
            <textarea
              id="expert-question"
              value={questionBody}
              onChange={(e) => setQuestionBody(e.target.value)}
              disabled={submitting}
              rows={8}
              maxLength={EXPERT_QUESTION_MAX_CHARS}
              autoFocus
              placeholder="Describe what you'd like a licensed PE to review or advise on…"
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50"
            />
            <p className="mt-1 text-xs text-slate-500">
              {charCount}/{EXPERT_QUESTION_MAX_CHARS}
            </p>
          </div>

          <label className="flex items-start gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={includeChatTranscript}
              onChange={(e) => setIncludeChatTranscript(e.target.checked)}
              disabled={submitting}
              className="mt-0.5"
            />
            <span>
              Include current chat transcript
              <span className="block text-xs text-slate-500">
                Lets the expert read your AI Assistant conversation for context
              </span>
            </span>
          </label>

          <div className="text-sm text-slate-400 space-y-1">
            <p>
              Cost: <span className="text-slate-200 font-medium">{CREDITS_PER_EXPERT_REQUEST} credits</span>
            </p>
            <p className="text-xs text-slate-500">
              Refundable for 24h while the expert hasn&rsquo;t started review.
            </p>
            {insufficientCredits && (
              <p className="text-xs text-amber-400" role="alert">
                Insufficient credits — buy more on the Credits page
              </p>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-sm text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || insufficientCredits}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting
                ? "Submitting…"
                : `Submit (${CREDITS_PER_EXPERT_REQUEST} credits)`}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}

interface BookingStepProps {
  calTarget: { calOrigin: string; calLink: string } | null;
  bookingUrl: string;
  expertRequestId: string;
  prefillName?: string;
  prefillEmail?: string;
  onSkip: () => void;
}

// Inline cal.com booking step (EBATT-283 S5): embed when a URL is configured,
// plus a new-tab fallback link (expertRequestId in metadata) and a Skip control.
function BookingStep({
  calTarget,
  bookingUrl,
  expertRequestId,
  prefillName,
  prefillEmail,
  onSkip,
}: BookingStepProps): React.ReactElement {
  const calConfig: Record<string, string | Record<string, string>> = {
    metadata: { expertRequestId },
  };
  if (prefillName) calConfig.name = prefillName;
  if (prefillEmail) calConfig.email = prefillEmail;

  const newTabHref = `${bookingUrl}${bookingUrl.includes("?") ? "&" : "?"}metadata[expertRequestId]=${encodeURIComponent(expertRequestId)}`;

  return (
    <div className="px-6 py-5 space-y-4">
      <p className="text-sm text-slate-300">
        Your request is in. Pick a live-review time below, or skip and we&rsquo;ll
        follow up by email.
      </p>

      {calTarget && (
        <div
          className="overflow-hidden rounded-lg border border-slate-700"
          style={{ minHeight: 480 }}
        >
          <Cal
            calOrigin={calTarget.calOrigin}
            calLink={calTarget.calLink}
            config={calConfig}
            style={{ width: "100%", height: "100%", minHeight: 480 }}
          />
        </div>
      )}

      <a
        href={newTabHref}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 text-sm text-blue-400 hover:text-blue-300"
      >
        <ExternalLink size={14} />
        Book in a new tab
      </a>

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onSkip}
          className="px-4 py-2 text-sm text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
        >
          Skip / I&rsquo;ll book later
        </button>
      </div>
    </div>
  );
}

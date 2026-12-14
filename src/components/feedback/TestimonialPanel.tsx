"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { ClaimMatch } from "@/lib/testimonials/claims";
import type { TestimonialFeatureId } from "@/lib/testimonials/types";
import { TestimonialForm, type TestimonialDraft } from "./TestimonialForm";

export interface MineResult {
  enabled: true;
  eligible: boolean;
  usedFeatures: TestimonialFeatureId[];
  prefill: { firstName: string | null; lastInitial: string | null; company: string | null };
  live: {
    status: "submitted" | "approved" | "declined";
    body: string | null;
    byline: string | null;
    features: TestimonialFeatureId[];
    showing: boolean;
  } | null;
}

const NOT_ELIGIBLE =
  "Testimonials come from people who have used the calculators. Run one while signed in, then come back.";
const NOT_ELIGIBLE_LINK = "Open the calculators →";
const SENT = "Thank you. We'll read it before anything goes on the site.";
const SUBMITTED = "Waiting for review.";
const APPROVED_NOT_SHOWING = "Approved. It will appear on the home page when the section opens.";
const SHOWING = "On the home page.";
const DECLINED = "Not published. You can send another.";
const ONE_AT_A_TIME = "You have one testimonial at a time. Withdraw it to write another.";
const WITHDRAW = "Withdraw my testimonial";
const WITHDRAW_CONFIRM = "Withdraw it? It comes off the site at once and we delete your words.";
const SEND_FAILED = "Something went wrong. Your words are still here; please try again.";
const WITHDRAW_FAILED = "We couldn't withdraw it. Please try again.";
const LIMIT = "You've sent three in the last 30 days. Please try again later.";
const CLAIMS_REFUSAL =
  "We can't publish claims about compliance, safety, savings or other companies, because eBatt.ai would have to prove them. Please reword the highlighted part, or send it as a Suggestion instead.";

export function TestimonialPanel({ initial }: { initial: MineResult }): React.ReactElement {
  const [mine, setMine] = useState<MineResult>(initial);
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [refusal, setRefusal] = useState<{ body: string; matches: ClaimMatch[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch("/api/v1/testimonials/mine", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { result?: { enabled?: boolean } };
      if (data.result?.enabled === true) setMine(data.result as MineResult);
    } catch {
      /* keep the last record; the actions' own errors are shown below */
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const submit = useCallback(
    async (draft: TestimonialDraft): Promise<void> => {
      setSubmitting(true);
      setError(null);
      setRefusal(null);
      try {
        const res = await fetch("/api/v1/testimonials", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(draft),
        });
        const data = (await res.json().catch(() => null)) as {
          success?: boolean;
          error?: { details?: { matches?: ClaimMatch[] } };
        } | null;
        if (res.status === 201 && data?.success === true) {
          setSent(true);
          void refresh();
          return;
        }
        if (res.status === 422) {
          const matches = data?.error?.details?.matches;
          setRefusal({ body: draft.body, matches: Array.isArray(matches) ? matches : [] });
          return;
        }
        if (res.status === 429) {
          setError(LIMIT);
          return;
        }
        if (res.status === 409) {
          setError(ONE_AT_A_TIME);
          void refresh();
          return;
        }
        if (res.status === 403) {
          setError(NOT_ELIGIBLE);
          void refresh();
          return;
        }
        setError(SEND_FAILED);
      } catch {
        setError(SEND_FAILED);
      } finally {
        setSubmitting(false);
      }
    },
    [refresh],
  );

  const withdraw = useCallback(async (): Promise<void> => {
    if (!window.confirm(WITHDRAW_CONFIRM)) return;
    setWithdrawing(true);
    setError(null);
    setRefusal(null);
    try {
      const res = await fetch("/api/v1/testimonials/mine/withdraw", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!res.ok) {
        setError(WITHDRAW_FAILED);
        return;
      }
      setMine((current) => ({ ...current, live: null }));
      await refresh();
    } catch {
      setError(WITHDRAW_FAILED);
    } finally {
      setWithdrawing(false);
    }
  }, [refresh]);

  if (sent) {
    return <p className="text-sm text-slate-200">{SENT}</p>;
  }

  if (!mine.eligible) {
    return (
      <div className="space-y-3 text-sm text-slate-300">
        <p>{NOT_ELIGIBLE}</p>
        <Link href="/tools" className="font-medium text-cyan-400 hover:text-cyan-300">
          {NOT_ELIGIBLE_LINK}
        </Link>
      </div>
    );
  }

  const live = mine.live;
  const showForm = live === null || live.status === "declined";
  return (
    <div className="space-y-4">
      {live?.status === "declined" && <p className="text-sm text-slate-300">{DECLINED}</p>}
      {live?.status === "submitted" && <p className="text-sm text-slate-200">{SUBMITTED}</p>}
      {live?.status === "approved" && (
        <p className="text-sm text-slate-200">{live.showing ? SHOWING : APPROVED_NOT_SHOWING}</p>
      )}
      {(live?.status === "submitted" || live?.status === "approved") && (
        <button
          type="button"
          onClick={withdraw}
          disabled={withdrawing}
          className="rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
        >
          {WITHDRAW}
        </button>
      )}
      {refusal !== null && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {CLAIMS_REFUSAL}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      )}
      {showForm && (
        <TestimonialForm
          usedFeatures={mine.usedFeatures}
          prefill={mine.prefill}
          onSubmit={submit}
          submitting={submitting}
          disabled={error === LIMIT}
          serverRefusal={refusal}
        />
      )}
    </div>
  );
}

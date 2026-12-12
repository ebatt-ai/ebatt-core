"use client";

import React, { useState, useEffect } from "react";
import QuoteResponseCard from "./QuoteResponseCard";
import { formatSubScoresLine, formatWeightsLine, toComparisonView } from "./comparison-view";
import type { ComparisonView } from "./comparison-view";

// --- Types (matching QuoteResponseRow from queries.ts) ---

export interface QuoteResponse {
  id: string;
  manufacturerName: string;
  offeredModelName: string;
  offeredChemistry: string;
  offeredCapacityAh: number;
  offeredVoltage: number;
  unitPriceAmount: number;
  unitPriceCurrency: string;
  totalPriceAmount: number | null;
  quantityOffered: number;
  leadTimeDays: number;
  shippingCostAmount: number | null;
  shippingCostCurrency: string | null;
  shippingMethod: string | null;
  incoterm: string | null;
  originCountry: string | null;
  warrantyYears: number | null;
  warrantyTerms: string | null;
  paymentTerms: string | null;
  validUntil: number | null;
  conditionsText: string | null;
  meetsSpec: boolean | null;
  complianceNotes: string | null;
  batterySnapshotJson: string;
  status: string;
  submittedAt: number | null;
  createdAt: number;
}

interface QuoteResponseListProps {
  responses: QuoteResponse[];
  requestedChemistry: string | null;
  quoteId?: string;
  quoteStatus?: string;
  onAccepted?: () => void;
}

// --- Exported helper functions (tested in Phase 3) ---

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "\u20AC",
  GBP: "\u00A3",
  CNY: "\u00A5",
  AUD: "A$",
  NZD: "NZ$",
};

export function formatCurrency(amount: number, currency: string): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? currency + " ";
  return `${symbol}${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatLeadTime(days: number): string {
  if (days < 7) return days === 1 ? "1 day" : `${days} days`;
  const weeks = Math.ceil(days / 7);
  return weeks === 1 ? "1 week" : `${weeks} weeks`;
}

export function getChemistryMatch(
  offered: string,
  requested: string | null,
): "match" | "mismatch" | "no_preference" {
  if (!requested || requested === "any") return "no_preference";
  return offered.toLowerCase() === requested.toLowerCase() ? "match" : "mismatch";
}

const RESPONSE_STATUS_COLORS: Record<string, { bg: string; text: string; label: string }> = {
  submitted: { bg: "bg-blue-500/20", text: "text-blue-300", label: "Submitted" },
  under_review: { bg: "bg-amber-500/20", text: "text-amber-300", label: "Under Review" },
  accepted: { bg: "bg-green-500/20", text: "text-green-300", label: "Accepted" },
  rejected: { bg: "bg-red-500/20", text: "text-red-300", label: "Rejected" },
  withdrawn: { bg: "bg-gray-500/20", text: "text-gray-400", label: "Withdrawn" },
  expired: { bg: "bg-red-500/20", text: "text-red-300", label: "Expired" },
};

export function getResponseStatusColor(status: string): { bg: string; text: string; label: string } {
  return RESPONSE_STATUS_COLORS[status] ?? { bg: "bg-slate-500/20", text: "text-slate-300", label: status };
}

export function formatValidUntil(unixTimestamp: number | null): string | null {
  if (unixTimestamp == null) return null;
  return new Date(unixTimestamp * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// --- Score breakdown ---

/** The weights once, then each ranked offer's five sub-scores (EBATT-774, PRD Q6). */
function ScoreBreakdown({
  view,
  responses,
}: {
  view: ComparisonView;
  responses: QuoteResponse[];
}): React.ReactElement {
  const ranked = responses
    .filter((r) => view.scores[r.id] !== undefined)
    .sort((a, b) => view.scores[a.id].rank - view.scores[b.id].rank);
  return (
    <div data-testid="quote-score-breakdown" className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
      <h3 className="text-sm font-medium text-slate-300 mb-1">How the offers are ranked</h3>
      <p data-testid="quote-score-weights" className="text-xs text-slate-300 mb-3">
        Ranked by these weights: {formatWeightsLine(view.weights)}
      </p>
      <ul className="space-y-2">
        {ranked.map((r) => {
          const s = view.scores[r.id];
          return (
            <li key={r.id} data-testid="quote-score-row" className="text-xs">
              <div className="flex justify-between text-slate-200">
                <span>#{s.rank} {r.manufacturerName}</span>
                <span className="font-medium">{Math.round(s.compositeScore)}</span>
              </div>
              <div data-testid="quote-sub-scores" className="text-slate-400">
                {formatSubScoresLine(s.scores)}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-slate-500 mt-3">
        Each criterion is scored 0–100; the score is the weighted average of the five, using the weights above.
      </p>
    </div>
  );
}

// --- Main component ---

export default function QuoteResponseList({
  responses,
  requestedChemistry,
  quoteId,
  quoteStatus,
  onAccepted,
}: QuoteResponseListProps): React.ReactElement {
  const [comparison, setComparison] = useState<ComparisonView | null>(null);

  useEffect(() => {
    if (!quoteId || responses.length < 2) return;
    fetch(`/api/v1/quotes/${quoteId}/compare`, { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: unknown) => {
        const view = toComparisonView(data);
        if (view) setComparison(view);
      })
      .catch(() => {});
  }, [quoteId, responses.length]);

  if (responses.length === 0) {
    return (
      <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
        <h2 className="text-sm font-medium text-slate-300 mb-2">Responses</h2>
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <span className="inline-block w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
          Waiting for manufacturer responses
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h2 className="text-sm font-medium text-slate-300">
        {responses.length} {responses.length === 1 ? "Response" : "Responses"}
      </h2>
      {comparison && <ScoreBreakdown view={comparison} responses={responses} />}
      {responses.map((r) => (
        <QuoteResponseCard
          key={r.id}
          response={r}
          requestedChemistry={requestedChemistry}
          comparisonScore={comparison?.scores[r.id]}
          quoteId={quoteId}
          quoteStatus={quoteStatus}
          onAccepted={onAccepted}
        />
      ))}
    </div>
  );
}

"use client";

/**
 * Comparison score badge — shows composite score with color coding
 * and optional "Recommended" pill (EBATT-046 Phase 3).
 * Used by QuoteResponseList and QuoteComparisonReport.
 */
import React from "react";

export interface ComparisonScore {
  compositeScore: number;
  rank: number;
  isRecommended: boolean;
  scores: {
    price: number;
    leadTime: number;
    warranty: number;
    compliance: number;
    chemistryMatch: number;
  };
}

export function getScoreBadgeColor(score: number): {
  bg: string;
  text: string;
  border: string;
} {
  if (score >= 80) return { bg: "bg-green-500/20", text: "text-green-400", border: "border-green-500/30" };
  if (score >= 50) return { bg: "bg-amber-500/20", text: "text-amber-400", border: "border-amber-500/30" };
  return { bg: "bg-red-500/20", text: "text-red-400", border: "border-red-500/30" };
}

export default function ComparisonScoreBadge({
  score,
}: {
  score: ComparisonScore;
}): React.ReactElement {
  const color = getScoreBadgeColor(score.compositeScore);

  return (
    <div className="flex items-center gap-2">
      {score.isRecommended && (
        <span className="text-xs font-medium bg-green-500/20 text-green-400 px-2 py-0.5 rounded-full border border-green-500/30">
          Recommended
        </span>
      )}
      <span
        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold border ${color.bg} ${color.text} ${color.border}`}
      >
        #{score.rank} · {Math.round(score.compositeScore)}
      </span>
    </div>
  );
}

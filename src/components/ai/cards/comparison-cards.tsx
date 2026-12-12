"use client";

/**
 * Quote Comparison Card — displays scored and ranked manufacturer bid responses
 * from the compareQuoteResponses AI tool (EBATT-046 Phase 2).
 */
import React from "react";
import { ScoreBar } from "@/components/shared/ScoreBar";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

// --- Types ---

interface ScoredResponseOutput {
  responseId: string;
  manufacturerName: string;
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
  unitPriceAmount: number;
  unitPriceCurrency: string;
  totalPriceAmount: number | null;
  leadTimeDays: number;
  warrantyYears: number | null;
  meetsSpec: boolean | null;
  offeredChemistry: string;
  offeredModelName: string;
}

export interface ComparisonOutput {
  quoteId: string;
  quoteTitle: string;
  requestedChemistry: string | null;
  scoredResponses: ScoredResponseOutput[];
  weights: {
    price: number;
    leadTime: number;
    warranty: number;
    compliance: number;
    chemistryMatch: number;
  };
  crossCurrencyWarning: boolean;
  singleResponse: boolean;
  responseCount: number;
}

// --- Helpers ---

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  CNY: "¥",
  AUD: "A$",
  NZD: "NZ$",
};

export function formatPrice(amount: number, currency: string): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? currency + " ";
  return `${symbol}${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function getScoreColor(score: number): string {
  if (score >= 80) return "text-[--ok]";
  if (score >= 50) return "text-[--warn]";
  return "text-[--fault]";
}

export function getScoreBg(score: number): string {
  if (score >= 80) return "bg-[--ok]/20 border-[--ok]/30";
  if (score >= 50) return "bg-[--warn]/20 border-[--warn]/30";
  return "bg-[--fault]/20 border-[--fault]/30";
}

// --- Sub-components ---

function ScoredResponseCard({
  response,
}: {
  response: ScoredResponseOutput;
}): React.ReactElement {
  return (
    <div className={`rounded-lg border p-3 ${response.isRecommended ? "border-[--ok]/40 bg-[--ok]/5" : "border-[--rim]/30 bg-[--bg-near]/50"}`}>
      {/* Header: rank + name + score */}
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-[--ink-2]">#{response.rank}</span>
          <span className="text-sm font-medium text-[--ink]">{response.manufacturerName}</span>
          {response.isRecommended && (
            <span className="text-xs font-medium bg-[--ok]/20 text-[--ok] px-2 py-0.5 rounded-full">
              Recommended
            </span>
          )}
        </div>
        <div className={`text-lg font-bold ${getScoreColor(response.compositeScore)}`}>
          {Math.round(response.compositeScore)}
        </div>
      </div>

      {/* Key specs summary */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mb-3">
        <div className="flex justify-between">
          <span className="text-[--ink-2]">Model</span>
          <span className="text-[--ink]">{response.offeredModelName}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[--ink-2]">Chemistry</span>
          <span className="text-[--ink]">{response.offeredChemistry}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[--ink-2]">Total</span>
          <span className="text-[--ink]">
            {response.totalPriceAmount != null
              ? formatPrice(response.totalPriceAmount, response.unitPriceCurrency)
              : "—"}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[--ink-2]">Lead Time</span>
          <span className="text-[--ink]">{response.leadTimeDays}d</span>
        </div>
      </div>

      {/* Score breakdown */}
      <div className="space-y-1">
        <ScoreBar label="Price" value={response.scores.price} />
        <ScoreBar label="Lead Time" value={response.scores.leadTime} />
        <ScoreBar label="Warranty" value={response.scores.warranty} />
        <ScoreBar label="Compliance" value={response.scores.compliance} />
        <ScoreBar label="Chemistry" value={response.scores.chemistryMatch} />
      </div>
    </div>
  );
}

// --- Main card ---

export function QuoteComparisonCard({
  data,
}: {
  data: ComparisonOutput;
}): React.ReactElement {
  return (
    <ToolCardShell toolName="compareQuoteResponses">
      <div className="space-y-3">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-medium text-[--ink]">Quote Comparison</h3>
            <p className="text-xs text-[--ink-2] mt-0.5">
              {data.responseCount} {data.responseCount === 1 ? "response" : "responses"} for &ldquo;{data.quoteTitle}&rdquo;
            </p>
          </div>
          {data.singleResponse && (
            <span className="text-xs text-[--ink-2] bg-[--bg-near] px-2 py-0.5 rounded">
              Single response
            </span>
          )}
        </div>

        {/* Cross-currency warning */}
        {data.crossCurrencyWarning && (
          <div className="text-xs text-[--warn] bg-[--warn]/10 border border-[--warn]/20 rounded px-3 py-2">
            Responses use different currencies — price scores are calculated within each currency group and are not directly comparable across currencies.
          </div>
        )}

        {/* Scored responses */}
        <div className="space-y-2">
          {data.scoredResponses.map((r) => (
            <ScoredResponseCard key={r.responseId} response={r} />
          ))}
        </div>

        {/* Weights summary */}
        <div className="text-xs text-[--ink-2] pt-2 border-t border-[--rim]/30">
          Weights: Price {data.weights.price}% · Lead Time {data.weights.leadTime}% · Warranty {data.weights.warranty}% · Compliance {data.weights.compliance}% · Chemistry {data.weights.chemistryMatch}%
        </div>
      </div>
    </ToolCardShell>
  );
}

"use client";

/**
 * Single manufacturer response card.
 * Extracted from QuoteResponseList.tsx (EBATT-047 Phase 4B).
 */
import React from "react";
import ConditionsSection from "./ConditionsSection";
import ComparisonScoreBadge from "./ComparisonScoreBadge";
import QuoteAcceptanceActions from "./QuoteAcceptanceActions";
import type { ComparisonScore } from "./ComparisonScoreBadge";
import type { QuoteResponse } from "./QuoteResponseList";
import {
  formatCurrency,
  formatLeadTime,
  getChemistryMatch,
  getResponseStatusColor,
  formatValidUntil,
} from "./QuoteResponseList";
import { displayIncoterm, displayOriginCountry } from "@/lib/quotes/incoterms";

interface QuoteResponseCardProps {
  response: QuoteResponse;
  requestedChemistry: string | null;
  comparisonScore?: ComparisonScore;
  quoteId?: string;
  quoteStatus?: string;
  onAccepted?: () => void;
}

function ResponseStatusBadge({ status }: { status: string }): React.ReactElement {
  const style = getResponseStatusColor(status);
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${style.bg} ${style.text}`}>
      {style.label}
    </span>
  );
}

export default function QuoteResponseCard({
  response,
  requestedChemistry,
  comparisonScore,
  quoteId,
  quoteStatus,
  onAccepted,
}: QuoteResponseCardProps): React.ReactElement {
  const chemistryMatch = getChemistryMatch(response.offeredChemistry, requestedChemistry);
  const validUntilStr = formatValidUntil(response.validUntil);

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
      {/* Header: manufacturer name + score + status */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium text-white">{response.manufacturerName}</h3>
          {comparisonScore && <ComparisonScoreBadge score={comparisonScore} />}
        </div>
        <ResponseStatusBadge status={response.status} />
      </div>

      {/* Product offered */}
      <div className="space-y-1 mb-3">
        <div className="flex justify-between text-sm">
          <span className="text-slate-400">Model</span>
          <span className="text-slate-200">{response.offeredModelName}</span>
        </div>
        <div className="flex justify-between text-sm">
          <span className="text-slate-400">Chemistry</span>
          <span className="text-slate-200 flex items-center gap-1.5">
            {response.offeredChemistry}
            {chemistryMatch === "mismatch" && (
              <span className="text-xs text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded">differs</span>
            )}
          </span>
        </div>
        <div className="flex justify-between text-sm">
          <span className="text-slate-400">Capacity</span>
          <span className="text-slate-200">{response.offeredCapacityAh} Ah</span>
        </div>
        <div className="flex justify-between text-sm">
          <span className="text-slate-400">Voltage</span>
          <span className="text-slate-200">{response.offeredVoltage}V</span>
        </div>
      </div>

      {/* Pricing */}
      <div className="border-t border-slate-700 pt-3 mb-3 space-y-1">
        <div className="flex justify-between text-sm">
          <span className="text-slate-400">Unit Price</span>
          <span className="text-slate-200">
            {formatCurrency(response.unitPriceAmount, response.unitPriceCurrency)}
            {" \u00D7 "}{response.quantityOffered}
          </span>
        </div>
        {response.totalPriceAmount != null && (
          <div className="flex justify-between text-sm font-medium">
            <span className="text-slate-400">Total</span>
            <span className="text-white">{formatCurrency(response.totalPriceAmount, response.unitPriceCurrency)}</span>
          </div>
        )}
      </div>

      {/* Delivery */}
      <div className="border-t border-slate-700 pt-3 mb-3 space-y-1">
        <div className="flex justify-between text-sm">
          <span className="text-slate-400">Lead Time</span>
          <span className="text-slate-200">{formatLeadTime(response.leadTimeDays)}</span>
        </div>
        {response.shippingMethod && (
          <div className="flex justify-between text-sm">
            <span className="text-slate-400">Shipping</span>
            <span className="text-slate-200">
              {response.shippingMethod}
              {response.shippingCostAmount != null && response.shippingCostCurrency && (
                <> ({formatCurrency(response.shippingCostAmount, response.shippingCostCurrency)})</>
              )}
            </span>
          </div>
        )}
        <div className="flex justify-between text-sm">
          <span className="text-slate-400">Incoterm</span>
          <span className="text-slate-200">{displayIncoterm(response.incoterm)}</span>
        </div>
        <div className="flex justify-between text-sm">
          <span className="text-slate-400">Origin</span>
          <span className="text-slate-200">{displayOriginCountry(response.originCountry)}</span>
        </div>
      </div>

      {/* Warranty */}
      {response.warrantyYears != null && (
        <div className="border-t border-slate-700 pt-3 mb-3 space-y-1">
          <div className="flex justify-between text-sm">
            <span className="text-slate-400">Warranty</span>
            <span className="text-slate-200">
              {response.warrantyYears} {response.warrantyYears === 1 ? "year" : "years"}
              {response.warrantyTerms && <span className="text-slate-400"> — {response.warrantyTerms}</span>}
            </span>
          </div>
        </div>
      )}

      {/* Compliance */}
      {response.meetsSpec != null && (
        <div className="border-t border-slate-700 pt-3 mb-3 space-y-1">
          <div className="flex justify-between text-sm">
            <span className="text-slate-400">Spec Compliance</span>
            {response.meetsSpec ? (
              <span className="text-green-400">Meets spec</span>
            ) : (
              <span className="text-red-400">Does not meet spec</span>
            )}
          </div>
          {response.complianceNotes && (
            <p className="text-xs text-slate-400 mt-1">{response.complianceNotes}</p>
          )}
        </div>
      )}

      {/* Validity */}
      {validUntilStr && (
        <div className="border-t border-slate-700 pt-3 mb-3">
          <div className="flex justify-between text-sm">
            <span className="text-slate-400">Valid Until</span>
            <span className="text-slate-200">{validUntilStr}</span>
          </div>
        </div>
      )}

      {/* Collapsible conditions/terms */}
      <ConditionsSection conditionsText={response.conditionsText} paymentTerms={response.paymentTerms} />

      {/* Accept/reject actions */}
      {quoteId && quoteStatus && onAccepted && (
        <QuoteAcceptanceActions
          responseId={response.id}
          quoteId={quoteId}
          quoteStatus={quoteStatus}
          responseStatus={response.status}
          manufacturerName={response.manufacturerName}
          totalPrice={response.totalPriceAmount}
          currency={response.unitPriceCurrency}
          onAccepted={onAccepted}
        />
      )}
    </div>
  );
}

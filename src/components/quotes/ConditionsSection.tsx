"use client";

import React, { useState } from "react";

/**
 * Collapsible conditions and payment terms section for quote response cards.
 * Extracted from QuoteResponseList.tsx (EBATT-046 Phase 3).
 */
export default function ConditionsSection({
  conditionsText,
  paymentTerms,
}: {
  conditionsText: string | null;
  paymentTerms: string | null;
}): React.ReactElement | null {
  const hasContent = conditionsText || paymentTerms;
  const [expanded, setExpanded] = useState(false);

  if (!hasContent) return null;

  return (
    <div className="mt-3 border-t border-slate-700 pt-3">
      <button
        onClick={() => setExpanded(!expanded)}
        className="text-xs text-slate-400 hover:text-slate-300 flex items-center gap-1"
      >
        <span className={`transition-transform ${expanded ? "rotate-90" : ""}`}>{"\u25B6"}</span>
        Conditions & Terms
      </button>
      {expanded && (
        <div className="mt-2 space-y-2 text-sm text-slate-300">
          {paymentTerms && (
            <div>
              <span className="text-xs text-slate-400">Payment Terms:</span>
              <p className="whitespace-pre-wrap">{paymentTerms}</p>
            </div>
          )}
          {conditionsText && (
            <div>
              <span className="text-xs text-slate-400">Conditions:</span>
              <p className="whitespace-pre-wrap">{conditionsText}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

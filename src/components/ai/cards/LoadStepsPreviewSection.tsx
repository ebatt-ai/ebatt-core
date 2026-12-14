"use client";

/**
 * LoadStepsPreviewSection — read-only preview of parsed load steps on the
 * extraction card (EBATT-249 Sprint 4). Renders the interpretProjectDocument
 * `loadSteps` block as label · minutes · kW rows, plus the needsVoltage
 * warning and each skipped entry with its reason (EBATT-981), or only the
 * skipped count when the payload carries no list. No writes — Apply is Sprint 5.
 */
import React from "react";
import type { LoadSkipReason, ParseLoadResult } from "@/lib/project-documents/load-bridge";

const SKIP_REASON_LABELS: Record<LoadSkipReason, string> = {
  unparseable: "unrecognised format",
  no_duration: "no duration",
  zero_or_negative: "zero or negative value",
  invalid_start: "invalid start minute",
  invalid_period: "end is not after start",
};

export function LoadStepsPreviewSection({ loadSteps }: { loadSteps?: ParseLoadResult }): React.ReactElement | null {
  if (!loadSteps || loadSteps.status === "empty") return null;

  const { steps, skippedCount } = loadSteps;
  const skippedEntries = loadSteps.skipped ?? [];
  const skipTotal = skippedEntries.length || skippedCount;

  return (
    <div>
      {steps.length > 0 && (
        <>
          <h5 className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide mb-1">
            Parsed Load Steps ({steps.length})
          </h5>
          <div className="space-y-1">
            {steps.map((step, idx) => (
              <div key={idx} className="flex items-center gap-2 text-xs bg-[--bg-near] rounded px-2 py-1">
                <span className="text-[--ink] font-medium truncate max-w-[160px]">{step.label}</span>
                <span className="text-[--ink-2]">{step.durationMinutes} min</span>
                <span className="text-[--rim] font-mono">{step.loadKw.toFixed(2)} kW</span>
              </div>
            ))}
          </div>
        </>
      )}
      {skippedEntries.length > 0 && (
        <>
          <h5 className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide mb-1 mt-2">
            Skipped Entries ({skippedEntries.length})
          </h5>
          <div className="space-y-1">
            {skippedEntries.map((skipped, idx) => (
              <div key={idx} className="flex items-start gap-2 text-xs bg-[--bg-near] rounded px-2 py-1">
                <span className="text-[--ink] font-mono break-words min-w-0">{skipped.entry}</span>
                <span className="text-[--ink-2]">{SKIP_REASON_LABELS[skipped.reason]}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {loadSteps.status === "needsVoltage" && (
        <p className={`text-xs text-[--warn]${steps.length > 0 ? " mt-1" : ""}`}>
          System voltage required to convert {loadSteps.ampsOnlyCount} amp-rated load(s)
        </p>
      )}
      {skippedEntries.length === 0 && skipTotal > 0 && (
        <p className="text-xs text-[--ink-2] mt-1">
          {skipTotal} {skipTotal === 1 ? "entry" : "entries"} skipped — no duration or unparseable
        </p>
      )}
    </div>
  );
}

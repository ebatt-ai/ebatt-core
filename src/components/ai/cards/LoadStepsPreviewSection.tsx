"use client";

/**
 * LoadStepsPreviewSection — read-only preview of parsed load steps on the
 * extraction card (EBATT-249 Sprint 4). Renders the interpretProjectDocument
 * `loadSteps` block as label · minutes · kW rows, plus the needsVoltage
 * warning and the skipped-entries count. No writes — Apply is Sprint 5.
 */
import React from "react";
import type { ParseLoadResult } from "@/lib/project-documents/load-bridge";

export function LoadStepsPreviewSection({ loadSteps }: { loadSteps?: ParseLoadResult }): React.ReactElement | null {
  if (!loadSteps || loadSteps.status === "empty") return null;

  const { steps, skippedCount } = loadSteps;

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
      {loadSteps.status === "needsVoltage" && (
        <p className={`text-xs text-[--warn]${steps.length > 0 ? " mt-1" : ""}`}>
          System voltage required to convert {loadSteps.ampsOnlyCount} amp-rated load(s)
        </p>
      )}
      {skippedCount > 0 && (
        <p className="text-xs text-[--ink-2] mt-1">
          {skippedCount} {skippedCount === 1 ? "entry" : "entries"} skipped — no duration or unparseable
        </p>
      )}
    </div>
  );
}

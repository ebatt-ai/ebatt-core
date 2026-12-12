"use client";

/**
 * What a design-life requirement did to this search (EBATT-526; ADR-0009
 * §Decision.1). Renders the engine's summary verbatim, then every candidate the
 * requirement EXCLUDED, so a hard requirement never removes a battery silently.
 *
 * Lists ONLY the design-life causes, and never borrows `ExcludedCandidatesPanel`'s
 * "N batteries excluded" headline: /battery-search renders no other exclusion
 * panel, so that headline would read as the total when it is a subset.
 * No ARIA `status` role: the guidance hint owns it (battery-search-guidance.test.tsx:156).
 */
import React from "react";
import {
  MAX_RENDERED_EXCLUSIONS,
  type ExcludedCandidateView,
} from "@/components/batteries/ExcludedCandidatesPanel";

/** Mirrors the two design-life members of `EXCLUSION_CAUSES` (selection-schemas.ts). */
const DESIGN_LIFE_CAUSES = new Set(["design_life_below_required", "design_life_data_absent"]);

/** `designLifeAssessment`, reduced to what the notice renders (structural, like the panel). */
export interface DesignLifeAssessmentView {
  summary: string;
}

export interface DesignLifeNoticeProps {
  /** Absent on every search without a requirement: the notice then renders nothing. */
  assessment: DesignLifeAssessmentView | undefined;
  /** The result's FULL `excluded` list; this component picks the design-life causes. */
  excluded: ExcludedCandidateView[];
}

export default function DesignLifeNotice({
  assessment,
  excluded,
}: DesignLifeNoticeProps): React.ReactElement | null {
  if (!assessment) return null;
  const dropped = excluded.filter((e) => DESIGN_LIFE_CAUSES.has(e.cause));
  const rows = dropped.slice(0, MAX_RENDERED_EXCLUSIONS);
  const hidden = dropped.length - rows.length;

  return (
    <div
      data-testid="design-life-notice"
      className="rounded-lg border border-slate-700 bg-slate-900 p-3 text-xs"
    >
      <p className="text-slate-300">{assessment.summary}</p>
      {rows.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {rows.map((e, i) => (
            <li key={i}>
              <span className="text-slate-300">{e.manufacturer} {e.modelName}</span>
              {/* Engine reason, verbatim (EBATT-423 §3.4). */}
              <span className="block text-slate-400">{e.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && <div className="mt-2 text-slate-500">… and {hidden} more</div>}
    </div>
  );
}

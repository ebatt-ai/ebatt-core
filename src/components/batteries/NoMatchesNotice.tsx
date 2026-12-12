"use client";

/**
 * The selection panel's empty state (EBATT-423 Sprint 2, plan §5 Phase 2 / F1).
 *
 * Extracted from `BatterySelectionResults.tsx` rather than inlined: that file
 * sat at 290 of the 300-line ceiling in `.claude/rules/quality-gates.md`, and
 * inlining the exclusion slot would have breached it.
 *
 * Two genuinely different cases, and conflating them misleads either way:
 * - Nothing was excluded → no candidate matched the *filters*. The original
 *   "adjust the battery type or system voltage" advice is correct; it is left
 *   byte-for-byte.
 * - Something was excluded → the list is empty because candidates failed the
 *   discharge-adequacy gate, not because the voltage is wrong. The advice is
 *   then actively misleading as a primary message, so the reasons lead and the
 *   advice is demoted.
 *
 * EBATT-509 adds the voltage notice to both branches, above the advice: a
 * voltage drop is an explanation in either case. `ExclusionExplanations` lives
 * here, shared with the populated result, because `BatterySelectionResults.tsx`
 * had reached 299 of its 300 lines.
 */
import React from "react";
import Link from "next/link";
import ExcludedCandidatesPanel, {
  MAX_RENDERED_EXCLUSIONS,
  countCauses,
  type ExcludedCandidateView,
} from "@/components/batteries/ExcludedCandidatesPanel";
import VoltageExclusionsNotice, {
  type VoltageExclusionView,
} from "@/components/batteries/VoltageExclusionsNotice";

export interface ExclusionExplanationsProps {
  excluded: ExcludedCandidateView[];
  voltageExclusions: VoltageExclusionView[];
  systemVoltage: number;
}

/**
 * Every exclusion explanation a selection result carries: the per-candidate
 * panel first, the voltage notice below it. A fragment, so the parent's spacing
 * is unchanged and a result with nothing excluded adds no DOM.
 */
export function ExclusionExplanations({
  excluded,
  voltageExclusions,
  systemVoltage,
}: ExclusionExplanationsProps): React.ReactElement {
  return (
    <>
      {excluded.length > 0 && (
        <ExcludedCandidatesPanel
          excluded={excluded.slice(0, MAX_RENDERED_EXCLUSIONS)}
          totalCount={excluded.length}
          // Counted over the FULL set, before the slice: the headline speaks
          // about every excluded candidate, not just the rendered ones.
          causeCounts={countCauses(excluded)}
        />
      )}
      <VoltageExclusionsNotice exclusions={voltageExclusions} systemVoltage={systemVoltage} />
    </>
  );
}

export interface NoMatchesNoticeProps {
  excluded: ExcludedCandidateView[];
  /**
   * Required, not defaulted: a defaulted prop is how "the empty state explains
   * a voltage drop" silently stops being true. Callers pass `?? []` for stored
   * results that predate the field.
   */
  voltageExclusions: VoltageExclusionView[];
  systemVoltage: number;
  candidatesFiltered: number;
  candidatesEvaluated: number;
}

export default function NoMatchesNotice({
  excluded,
  voltageExclusions,
  systemVoltage,
  candidatesFiltered,
  candidatesEvaluated,
}: NoMatchesNoticeProps): React.ReactElement {
  const counters = (
    <div className="mt-2 text-xs text-slate-500">
      {candidatesFiltered} of {candidatesEvaluated} candidates matched filters
    </div>
  );

  if (excluded.length > 0) {
    return (
      <div className="space-y-3">
        <ExclusionExplanations
          excluded={excluded}
          voltageExclusions={voltageExclusions}
          systemVoltage={systemVoltage}
        />
        <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
          <div className="text-sm font-medium text-slate-300">No matching batteries found</div>
          <div className="mt-1 text-xs text-slate-500">
            You can also try adjusting the battery type or system voltage, or browse the{" "}
            <Link href="/batteries" className="text-cyan-400 hover:underline">full catalog</Link>.
          </div>
          {counters}
        </div>
      </div>
    );
  }

  const advice = (
    <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
      <div className="text-sm font-medium text-slate-300">No matching batteries found</div>
      <div className="mt-1 text-xs text-slate-400">
        Try adjusting the battery type or system voltage, or browse the{" "}
        <Link href="/batteries" className="text-cyan-400 hover:underline">full catalog</Link>.
      </div>
      {counters}
    </div>
  );

  // Nothing to explain: the DOM is exactly the pre-EBATT-509 advice block.
  if (voltageExclusions.length === 0) return advice;

  return (
    <div className="space-y-3">
      <VoltageExclusionsNotice exclusions={voltageExclusions} systemVoltage={systemVoltage} />
      {advice}
    </div>
  );
}

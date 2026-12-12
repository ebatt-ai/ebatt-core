"use client";

/**
 * Names the battery voltages the selection engine ruled out on the ±5% series
 * window (EBATT-509 spec §4.6, ADR-0008 §Decision.1).
 *
 * ADR-0008 makes this a disclosure rule: a candidate removed on voltage must say
 * so. Before this component a 30 V VRLA search that matched nothing was told to
 * "adjust the battery type or system voltage" with no hint that the voltage was
 * the whole reason.
 *
 * Props are typed STRUCTURALLY, like `ExcludedCandidatesPanel`, so this
 * component imports no battery module and can be used from the AI card, whose
 * tool output is a locally-declared shape.
 */
import React from "react";

/** One ruled-out voltage, reduced to the fields a user needs to see. */
export interface VoltageExclusionView {
  batteryVoltage: number;
  droppedCount: number;
  reason: string;
}

export interface VoltageExclusionsNoticeProps {
  exclusions: VoltageExclusionView[];
  /** The system voltage the exclusions were measured against, for the headline. */
  systemVoltage: number;
  /** Tighter spacing for the AI card. */
  compact?: boolean;
}

/**
 * Header wording. It may only assert what every entry supports: an entry with
 * `droppedCount: 0` is legitimate (the engine never queried the catalogue, or
 * nothing in it sat at that voltage), so the headline never says candidates
 * were lost. When no entry dropped anything, it says so — the honest wording
 * for early return A. The per-row `reason` carries any count.
 */
export function voltageExclusionsHeadline(
  exclusions: ReadonlyArray<Pick<VoltageExclusionView, "droppedCount">>,
  systemVoltage: number,
): string {
  const n = exclusions.length;
  const noun = n === 1 ? "battery voltage" : "battery voltages";
  const base = `${n} ${noun} ruled out for a ${systemVoltage} V system`;
  const noneAffected = exclusions.every((e) => e.droppedCount === 0);
  return noneAffected ? `${base} — no catalogue candidates were affected` : base;
}

export default function VoltageExclusionsNotice({
  exclusions,
  systemVoltage,
  compact = false,
}: VoltageExclusionsNoticeProps): React.ReactElement | null {
  // Never render empty chrome — no "0 voltages ruled out" box.
  if (exclusions.length === 0) return null;

  return (
    <div
      data-testid="voltage-exclusions-notice"
      className={`rounded-xl border border-slate-700 bg-slate-800/50 ${compact ? "p-3" : "p-4"}`}
    >
      <div className={`font-medium text-slate-300 ${compact ? "text-xs" : "text-sm"}`}>
        {voltageExclusionsHeadline(exclusions, systemVoltage)}
      </div>
      <ul className="mt-2 space-y-1.5 text-xs">
        {/* At most one entry per known battery voltage, so it is a stable key. */}
        {exclusions.map((e) => (
          <li key={e.batteryVoltage} className="text-slate-400">
            {/* The engine's reason string is the single source of truth (§4.6).
                Rendered verbatim — never re-derived or re-worded here. */}
            {e.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}

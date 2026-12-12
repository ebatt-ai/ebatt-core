'use client';

import { useMemo, type ReactElement } from "react";

import { classifyRateMap } from "@/lib/batteries/discharge-provenance";
import {
  NON_MEASURED_SERIES_FOOTNOTE,
  SYNTHESISED_SERIES_BADGE,
  UNVERIFIED_SERIES_BADGE,
} from "@/lib/batteries/badge-copy";
import type { DischargeRateMap } from "@/lib/batteries/schemas";
import type { Provenance } from "@/lib/validation/synthetic-discharge";

interface DischargeRateTableProps {
  dischargeRates: DischargeRateMap;
}

function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = minutes / 60;
  if (Number.isInteger(hours)) return `${hours}h`;
  return `${hours.toFixed(1)}h`;
}

function formatEndVoltage(voltage: string): string {
  const v = parseFloat(voltage);
  if (v === 0) return "LiFePO4";
  return `${v.toFixed(2)} V/cell`;
}

/**
 * EBATT-416 §4.2 — per-series provenance flag.
 *
 * Strict equality only, per the EBATT-319 rule: an unrecognised provenance value
 * renders NOTHING rather than falling back to a flag. `derived` and `unknown`
 * are deliberately different strings and different colours — SPEC §2 records
 * that the 31 `unknown` VRLA series are localized datasheet defects, NOT
 * lithium-style fabrication, so copy that conflated them would itself be a
 * claim↔effect defect.
 *
 * `whitespace-normal` + `max-w-[16rem]` override the parent <td>'s
 * `whitespace-nowrap`: without them a 60-character badge widens the sticky first
 * column and forces a horizontal scroll on every row (SPEC §8 browser
 * checklist).
 */
function SeriesProvenanceBadge({
  provenance,
}: {
  provenance: Provenance;
}): ReactElement | null {
  if (provenance === "derived") {
    return (
      <div className="text-xs text-amber-400 mt-0.5 font-normal whitespace-normal max-w-[16rem]">
        {SYNTHESISED_SERIES_BADGE}
      </div>
    );
  }
  if (provenance === "unknown") {
    return (
      <div className="text-xs text-slate-400 mt-0.5 font-normal whitespace-normal max-w-[16rem]">
        {UNVERIFIED_SERIES_BADGE}
      </div>
    );
  }
  return null;
}

export default function DischargeRateTable({
  dischargeRates,
}: DischargeRateTableProps) {
  // Above the empty-map early return: a hook placed after a conditional return
  // violates the Rules of Hooks and React throws the moment a map goes from
  // empty to populated — which is exactly what the Legacy calculator does when
  // the user picks a second battery. Memoised on the prop so the classification
  // is not recomputed on every Legacy-calculator keystroke (SPEC §7).
  const provenanceByVoltage = useMemo(
    () => classifyRateMap(dischargeRates),
    [dischargeRates],
  );

  const voltageKeys = Object.keys(dischargeRates).sort(
    (a, b) => parseFloat(b) - parseFloat(a),
  );

  if (voltageKeys.length === 0) {
    return (
      <p className="text-slate-400 text-sm italic">
        No discharge rate data available.
      </p>
    );
  }

  // Collect all unique durations across all voltage groups
  const durationSet = new Set<number>();
  for (const voltKey of voltageKeys) {
    for (const durKey of Object.keys(dischargeRates[voltKey])) {
      durationSet.add(parseInt(durKey, 10));
    }
  }
  const durations = Array.from(durationSet).sort((a, b) => a - b);

  // One footnote for the whole table, not one per flagged row (SPEC §4.2).
  const hasNonMeasured = Object.values(provenanceByVoltage).some(
    (c) => c.provenance !== "measured",
  );

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs sm:text-sm">
          <thead>
            <tr className="bg-slate-800 border-b border-slate-600">
              <th className="px-3 py-2 text-left font-semibold text-slate-200 sticky left-0 bg-slate-800 z-10">
                End V/cell
              </th>
              {durations.map((dur) => (
                <th
                  key={dur}
                  className="px-3 py-2 text-right font-semibold text-slate-200 whitespace-nowrap"
                >
                  {formatDuration(dur)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {voltageKeys.map((voltKey, idx) => (
              <tr
                key={voltKey}
                className={`border-b border-slate-600/50 ${idx % 2 === 0 ? "bg-slate-800/30" : ""}`}
              >
                <td className="px-3 py-2 font-medium text-slate-200 sticky left-0 bg-slate-900 z-10 whitespace-nowrap align-top">
                  {formatEndVoltage(voltKey)}
                  <SeriesProvenanceBadge
                    provenance={provenanceByVoltage[voltKey].provenance}
                  />
                </td>
                {durations.map((dur) => {
                  const value = dischargeRates[voltKey]?.[String(dur)];
                  return (
                    <td
                      key={dur}
                      className="px-3 py-2 text-right text-slate-300 tabular-nums"
                    >
                      {value !== undefined ? value.toFixed(1) : "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Outside the overflow-x-auto wrapper: inside it the footnote would
          scroll horizontally away from the reader on a narrow viewport. */}
      {hasNonMeasured && (
        <p className="mt-2 text-xs text-slate-400 italic">
          {NON_MEASURED_SERIES_FOOTNOTE}
        </p>
      )}
    </>
  );
}

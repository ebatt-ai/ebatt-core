"use client";

/**
 * RackLayoutOptimizationCard — Chat card for optimizeRackLayout tool results.
 * Shows the best open-rack configuration with the catalog data-quality badge
 * (EBATT-300 Sprint 2, spec §4.2/§4.3).
 */
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface RackLayoutConfigurationSummary {
  id: string; // "rack-config-1" (engine ranking id)
  frameName: string;
  tierCount: number;
  racksNeeded: number;
  footprintAreaM2: number; // candidate.footprint.totalAreaM2
  seismicRating: string | null;
  reviewStatus: string; // CabinetReviewStatus, widened for card tolerance
  composite: number;
}

export interface RackLayoutOptimizationOutput {
  configurationCount: number;
  requestedCount: number;
  stats: {
    framesConsidered: number;
    framesFeasible: number;
    pruned: Partial<Record<string, number>>;
  };
  bestConfiguration:
    | (RackLayoutConfigurationSummary & {
        rackCapacity: number;
        unusedPositions: number;
        totalWeightKg: number;
        scores: {
          footprint: number;
          accessibility: number;
          compliance: number;
          seismic: number;
          composite: number;
        };
      })
    | null;
  alternatives: RackLayoutConfigurationSummary[];
}

export function RackLayoutOptimizationCard({ data }: { data: RackLayoutOptimizationOutput }): React.ReactElement {
  const best = data.bestConfiguration;
  const unverified = best !== null && best.reviewStatus !== "verified";

  const status = !best ? "fault" : unverified ? "warn" : "ok";

  const prunedEntries = Object.entries(data.stats.pruned)
    .filter((entry): entry is [string, number] => typeof entry[1] === "number" && entry[1] > 0)
    .sort((a, b) => b[1] - a[1]);

  const tierCounts = (best ? [best.tierCount] : []).concat(data.alternatives.map((a) => a.tierCount));
  const minTier = tierCounts.length > 0 ? Math.min(...tierCounts) : 0;
  const maxTier = tierCounts.length > 0 ? Math.max(...tierCounts) : 0;
  const tierRange = minTier === maxTier ? `${minTier}` : `${minTier}–${maxTier}`;

  return (
    <ToolCardShell toolName="optimizeRackLayout" status={status}>
      {/* Header */}
      <div className="mb-2 flex items-center gap-2">
        <span className={`text-xs font-semibold px-2 py-0.5 rounded ${
          !best ? "bg-[--fault]/20 text-[--fault]"
            : unverified ? "bg-[--warn]/20 text-[--warn]"
              : "bg-[--ok]/20 text-[--ok]"
        }`}>
          {!best ? "NO FEASIBLE CONFIG" : unverified ? "UNVERIFIED DATA" : "CATALOG VERIFIED"}
        </span>
        <span className="text-xs text-[--ink-2]">Rack Configuration</span>
      </div>

      {/* Fault state: why no configuration fits */}
      {!best && (
        <div className="mb-2 text-xs">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1">
            <div className="text-[--ink-2]">Frames considered</div>
            <div className="text-[--ink-bright]">{data.stats.framesConsidered}</div>
            <div className="text-[--ink-2]">Frames feasible</div>
            <div className="text-[--ink-bright]">{data.stats.framesFeasible}</div>
          </div>
          {prunedEntries.length > 0 && (
            <div className="mt-2">
              <div className="text-[--ink-2] mb-1">Pruned</div>
              {prunedEntries.map(([reason, count]) => (
                <div key={reason} className="text-[11px] text-[--ink-bright]">
                  {reason.replace(/_/g, " ")}: {count}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Best configuration */}
      {best && (
        <div className="mb-2 border-t border-[--rim]/20 pt-2">
          <div className="text-xs text-[--ink-2] mb-1">Best Configuration</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <div className="text-[--ink-2]">Frame</div>
            <div className="font-medium text-[--ink-bright]">{best.frameName}</div>
            <div className="text-[--ink-2]">Tiers</div>
            <div className="text-[--ink-bright]">{best.tierCount}</div>
            <div className="text-[--ink-2]">Racks needed</div>
            <div className="text-[--ink-bright]">{best.racksNeeded}</div>
            <div className="text-[--ink-2]">Footprint</div>
            <div className="text-[--ink-bright]">{best.footprintAreaM2.toFixed(1)} m²</div>
            <div className="text-[--ink-2]">Total weight</div>
            <div className="text-[--ink-bright]">{best.totalWeightKg.toFixed(0)} kg</div>
            <div className="text-[--ink-2]">Seismic rating</div>
            <div className="text-[--ink-bright]">{best.seismicRating ?? "unrated"}</div>
            <div className="text-[--ink-2]">Score</div>
            <div className="font-medium text-[--ink-bright]">{(best.scores.composite * 100).toFixed(0)}%</div>
          </div>
        </div>
      )}

      {/* Alternatives count */}
      {data.alternatives.length > 0 && (
        <div className="text-[11px] text-[--ink-2]">
          +{data.alternatives.length} alternative configuration{data.alternatives.length !== 1 ? "s" : ""} ({tierRange} tiers)
        </div>
      )}
    </ToolCardShell>
  );
}

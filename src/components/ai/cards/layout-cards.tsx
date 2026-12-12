"use client";

/**
 * LayoutOptimizationCard — Chat card for optimizeLayout tool results.
 * Shows key metrics from spatial layout optimization.
 */
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface LayoutOptimizationOutput {
  candidateCount: number;
  roomAnalysis: {
    arrangement: string;
    usableArea: number;
    maxBatteryCount: number;
  };
  bestCandidate: {
    id: string;
    rackCount: number;
    batteriesPerRow: number;
    isValid: boolean;
    scores: {
      spaceUtilization: number;
      compliance: number;
      accessibility: number;
      composite: number;
    };
    violationCount: number;
  } | null;
  alternatives: Array<{
    id: string;
    rackCount: number;
    isValid: boolean;
    composite: number;
    violationCount: number;
  }>;
}

export function LayoutOptimizationCard({ data }: { data: LayoutOptimizationOutput }): React.ReactElement {
  const best = data.bestCandidate;
  const hasViolations = best ? best.violationCount > 0 : true;
  const isValid = best?.isValid ?? false;

  const status = !best ? "fault" : hasViolations ? "warn" : "ok";

  return (
    <ToolCardShell toolName="optimizeLayout" status={status}>
      {/* Header */}
      <div className="mb-2 flex items-center gap-2">
        <span className={`text-xs font-semibold px-2 py-0.5 rounded ${
          !best ? "bg-[--fault]/20 text-[--fault]"
            : hasViolations ? "bg-[--warn]/20 text-[--warn]"
              : "bg-[--ok]/20 text-[--ok]"
        }`}>
          {!best ? "NO LAYOUT FOUND" : hasViolations ? "TIGHT FIT" : "COMPLIANT"}
        </span>
        <span className="text-xs text-[--ink-2]">Spatial Layout Optimization</span>
      </div>

      {/* Room analysis */}
      <div className="grid grid-cols-3 gap-2 mb-3 text-xs">
        <div>
          <div className="text-[--ink-2]">Arrangement</div>
          <div className="font-medium text-[--ink-bright] capitalize">
            {data.roomAnalysis.arrangement.replace(/_/g, " ").toLowerCase()}
          </div>
        </div>
        <div>
          <div className="text-[--ink-2]">Usable Area</div>
          <div className="font-medium text-[--ink-bright]">{data.roomAnalysis.usableArea.toFixed(1)} m²</div>
        </div>
        <div>
          <div className="text-[--ink-2]">Max Batteries</div>
          <div className="font-medium text-[--ink-bright]">{data.roomAnalysis.maxBatteryCount}</div>
        </div>
      </div>

      {/* Best candidate */}
      {best && (
        <div className="mb-2 border-t border-[--rim]/20 pt-2">
          <div className="text-xs text-[--ink-2] mb-1">Best Layout</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <div className="text-[--ink-2]">Racks</div>
            <div className="text-[--ink-bright]">{best.rackCount}</div>
            <div className="text-[--ink-2]">Score</div>
            <div className="font-medium text-[--ink-bright]">{(best.scores.composite * 100).toFixed(0)}%</div>
            <div className="text-[--ink-2]">Compliance</div>
            <div className={`font-medium ${isValid ? "text-[--ok]" : "text-[--warn]"}`}>
              {isValid ? "Pass" : `${best.violationCount} violation${best.violationCount !== 1 ? "s" : ""}`}
            </div>
          </div>
        </div>
      )}

      {/* Alternatives count */}
      {data.alternatives.length > 0 && (
        <div className="text-[11px] text-[--ink-2]">
          +{data.alternatives.length} alternative layout{data.alternatives.length !== 1 ? "s" : ""} evaluated
        </div>
      )}
    </ToolCardShell>
  );
}

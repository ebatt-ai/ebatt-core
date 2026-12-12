"use client";

/**
 * BatteryRecommendationCard — Chat card for recommendProjectBatteries tool.
 * Renders ranked battery recommendations with scores, rationale,
 * and "Select This Battery" buttons using ChatActionContext.
 */
import React, { useState, useCallback } from "react";
import { ScoreBar } from "@/components/shared/ScoreBar";
import { useChatAction } from "../ChatActionContext";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import ExcludedCandidatesPanel from "@/components/batteries/ExcludedCandidatesPanel";
import type { ExcludedSummaryOutput } from "./battery-cards";

export interface RecommendationOutput {
  recommendations: Array<{
    batteryId: string | number;
    source: "catalog" | "user";
    modelName: string;
    manufacturer: string | null;
    chemistry: string;
    nominalVoltage: number;
    capacityAh: number;
    score: { composite: number; capacityFit: number; voltageMatch: number };
    configuration: { cellsInSeries: number; stringsInParallel: number; totalUnits: number };
    rationale: string;
    warnings: string[];
    rank: number;
  }>;
  totalCatalogEvaluated: number;
  totalUserEvaluated: number;
  message: string;
  /** EBATT-924: present on new tool results; absent on pre-change rows. */
  excluded?: ExcludedSummaryOutput;
  requiredCapacityAh?: number;
}

/** Format the selection message injected into chat when user clicks Select. */
export function formatSelectionMessage(
  modelName: string,
  source: "catalog" | "user",
  batteryId: string | number,
): string {
  return `Selected battery: ${modelName} (${source}) — ID: ${batteryId}`;
}

/** Source badge color classes. */
export function getSourceBadgeClasses(source: "catalog" | "user"): string {
  return source === "catalog"
    ? "bg-[--rim]/20 text-[--rim] border-[--rim]/30"
    : "bg-[--ink-2]/20 text-[--ink-2] border-[--ink-2]/30";
}

/** Source badge label. */
export function getSourceLabel(source: "catalog" | "user"): string {
  return source === "catalog" ? "Catalog" : "Your Battery";
}

function RecommendationItem({
  rec,
  isSelected,
  onSelect,
  disabled,
}: {
  rec: RecommendationOutput["recommendations"][number];
  isSelected: boolean;
  onSelect: () => void;
  disabled: boolean;
}): React.ReactElement {
  return (
    <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3 space-y-2">
      {/* Header: rank + model name + source badge */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="shrink-0 w-6 h-6 rounded-full bg-[--ink-2]/30 flex items-center justify-center text-xs font-bold text-[--ink]">
            {rec.rank}
          </span>
          <span className="font-medium text-[--ink] truncate">{rec.modelName}</span>
        </div>
        <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded border ${getSourceBadgeClasses(rec.source)}`}>
          {getSourceLabel(rec.source)}
        </span>
      </div>

      {/* Specs row */}
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[--ink-2]">
        {rec.manufacturer && <span>{rec.manufacturer}</span>}
        <span>{rec.chemistry}</span>
        <span>{rec.nominalVoltage}V</span>
        <span>{rec.capacityAh}Ah</span>
        <span>{rec.configuration.cellsInSeries}S{rec.configuration.stringsInParallel}P ({rec.configuration.totalUnits} units)</span>
      </div>

      {/* Score bars */}
      <div className="space-y-1">
        <ScoreBar label="Overall" value={rec.score.composite} />
        <ScoreBar label="Capacity Fit" value={rec.score.capacityFit} />
      </div>

      {/* Rationale */}
      {rec.rationale && (
        <p className="text-xs text-[--ink-2] leading-relaxed">{rec.rationale}</p>
      )}

      {/* Warnings */}
      {rec.warnings.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {rec.warnings.map((w, i) => (
            <span key={i} className="text-[10px] px-1.5 py-0.5 rounded bg-[--warn]/20 text-[--warn] border border-[--warn]/30">
              {w}
            </span>
          ))}
        </div>
      )}

      {/* Select button */}
      <button
        onClick={onSelect}
        disabled={disabled || isSelected}
        className={`w-full py-1.5 px-3 rounded text-xs font-medium transition-colors ${
          isSelected
            ? "bg-[--ok]/20 text-[--ok] border border-[--ok]/30 cursor-default"
            : "bg-[--rim] text-white hover:bg-[--rim]/80 active:bg-[--rim]/60"
        }`}
      >
        {isSelected ? "Selected" : "Select This Battery"}
      </button>
    </div>
  );
}

export function BatteryRecommendationCard({
  data,
}: {
  data: RecommendationOutput;
}): React.ReactElement {
  const chatAction = useChatAction();
  const [selectedId, setSelectedId] = useState<string | number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSelect = useCallback(
    async (rec: RecommendationOutput["recommendations"][number]) => {
      if (!chatAction || isSubmitting || selectedId !== null) return;
      setIsSubmitting(true);
      setSelectedId(rec.batteryId);
      try {
        await chatAction.sendMessage(
          formatSelectionMessage(rec.modelName, rec.source, rec.batteryId),
        );
      } finally {
        setIsSubmitting(false);
      }
    },
    [chatAction, isSubmitting, selectedId],
  );

  if (!data.recommendations || data.recommendations.length === 0) {
    return (
      <ToolCardShell toolName="recommendBatteries" status="ok">
        <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-4">
          <p className="text-sm text-[--ink-2]">{data.message || "No batteries found matching your requirements."}</p>
        </div>
        {data.excluded && data.excluded.totalCount > 0 && (
          <ExcludedCandidatesPanel
            excluded={data.excluded.sample}
            totalCount={data.excluded.totalCount}
            causeCounts={data.excluded.byCause}
            compact
          />
        )}
      </ToolCardShell>
    );
  }

  return (
    <ToolCardShell toolName="recommendBatteries" status="ok">
    <div className="space-y-3">
      {/* Summary header */}
      <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3">
        <p className="text-sm text-[--ink] font-medium">{data.message}</p>
        <p className="text-xs text-[--ink-2] mt-1">
          Evaluated {data.totalCatalogEvaluated} catalog
          {data.totalUserEvaluated > 0 ? ` + ${data.totalUserEvaluated} uploaded` : ""} batteries
        </p>
      </div>

      {data.excluded && data.excluded.totalCount > 0 && (
        <ExcludedCandidatesPanel
          excluded={data.excluded.sample}
          totalCount={data.excluded.totalCount}
          causeCounts={data.excluded.byCause}
          compact
        />
      )}

      {/* Recommendation cards */}
      {data.recommendations.map((rec) => (
        <RecommendationItem
          key={`${rec.source}-${rec.batteryId}`}
          rec={rec}
          isSelected={selectedId === rec.batteryId}
          onSelect={() => handleSelect(rec)}
          disabled={isSubmitting || selectedId !== null}
        />
      ))}
    </div>
    </ToolCardShell>
  );
}

"use client";

/**
 * Displays ranked battery recommendations from the selection engine.
 * Used in IEEE 485 calculator after "Find Best Battery" action.
 * "Use This Battery" fetches full BatteryRow via GET /api/v1/batteries/{id}
 * because the selection engine returns 6-field summaries only.
 */
import React, { useState } from "react";
import { ChevronDown, ChevronUp, Loader2, AlertTriangle } from "lucide-react";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";
import type { SelectionResult, RankedBattery, Score } from "@/lib/batteries/selection-schemas";
import { scoreColor, scoreBgColor, ScoreBar } from "@/components/shared/ScoreBar";
import NoMatchesNotice, { ExclusionExplanations } from "@/components/batteries/NoMatchesNotice";
import { offReferenceRatingNote } from "@/lib/batteries/selection-reasoning";

interface BatterySelectionResultsProps {
  result: SelectionResult | null;
  loading: boolean;
  error: string | null;
  onSelectBattery: (battery: BatteryRow, dischargeRates: DischargeRateMap) => void;
  onRetry: () => void;
}


function UseThisBatteryButton({
  batteryId,
  onSelect,
}: {
  batteryId: number;
  onSelect: (battery: BatteryRow, dischargeRates: DischargeRateMap) => void;
}): React.ReactElement {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClick = async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/batteries/${batteryId}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`Failed to load battery details (${res.status})`);
      }
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error?.message ?? "Failed to load battery details");
      }
      // CRITICAL: Read from data.result, NOT data directly
      onSelect(data.result.battery, data.result.discharge_rates ?? {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load battery");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <button
        onClick={handleClick}
        disabled={loading}
        className="px-3 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 hover:border-amber-400/50 transition-all text-xs font-medium disabled:opacity-50 disabled:cursor-wait flex items-center gap-1.5"
      >
        {loading ? (
          <>
            <Loader2 size={12} className="animate-spin" />
            Loading...
          </>
        ) : (
          "Use This Battery"
        )}
      </button>
      {error && <div className="mt-1 text-xs text-red-400">{error}</div>}
    </div>
  );
}

function ScoreBreakdown({
  score,
  dataQuality,
}: {
  score: Score;
  /** EBATT-976: present when the catalogue's published rates exceed the rated capacity. */
  dataQuality?: { code: string; detail: string };
}): React.ReactElement {
  return (
    <div className="space-y-1.5">
      <ScoreBar label="Capacity fit" value={score.capacityFit} />
      {dataQuality ? (
        <div className="flex items-center gap-2 text-xs">
          <span className="w-28 shrink-0 text-slate-400">Discharge rate</span>
          <span className="text-amber-200">Not confirmed: catalogue data under review</span>
        </div>
      ) : (
        <ScoreBar label="Discharge rate" value={score.dischargeRateAdequacy} />
      )}
      <ScoreBar label="Weight efficiency" value={score.weightEfficiency} />
    </div>
  );
}

function RecommendationCard({
  ranked,
  onSelect,
}: {
  ranked: RankedBattery;
  onSelect: (battery: BatteryRow, dischargeRates: DischargeRateMap) => void;
}): React.ReactElement {
  const [showReasoning, setShowReasoning] = useState(false);
  const { battery, score, configuration, reasoning } = ranked;
  // EBATT-990: the reasoning list is collapsed by default, so the rating-basis
  // disclosure must also sit in the always-visible grid.
  const ratingNote = offReferenceRatingNote(battery);

  return (
    <div className={`rounded-xl border p-4 ${scoreBgColor(score.composite)}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-base font-medium text-white">{battery.model_name}</div>
          <div className="text-xs text-slate-400">
            {battery.manufacturer} · {battery.chemistry} · {battery.nominal_voltage}V · {battery.nominal_capacity_ah}Ah
          </div>
        </div>
        <div className={`shrink-0 rounded-full border px-3 py-1 text-lg font-bold ${scoreBgColor(score.composite)} ${scoreColor(score.composite)}`}>
          {Math.round(score.composite)}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
        <div className="text-slate-400">Configuration</div>
        <div className="text-slate-200">
          {configuration.cellsInSeries} cells &times; {configuration.stringsInParallel} string{configuration.stringsInParallel !== 1 ? "s" : ""} = {configuration.totalUnits} units
        </div>
        <div className="text-slate-400">Capacity margin</div>
        <div className="text-slate-200">+{configuration.capacityMarginPercent.toFixed(1)}%</div>
        {ratingNote !== null && (
          <>
            <div className="text-slate-400">Rating basis</div>
            <div className="text-slate-200">{ratingNote}</div>
          </>
        )}
        {configuration.totalWeightKg !== null && (
          <>
            <div className="text-slate-400">Total weight</div>
            <div className="text-slate-200">{configuration.totalWeightKg.toFixed(1)} kg</div>
          </>
        )}
      </div>

      <div className="mt-3">
        <ScoreBreakdown score={score} dataQuality={ranked.dataQuality} />
      </div>

      {reasoning.length > 0 && (
        <div className="mt-3">
          <button
            onClick={() => setShowReasoning(!showReasoning)}
            className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-300 transition-colors"
          >
            {showReasoning ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            Why this battery?
          </button>
          {showReasoning && (
            <ul className="mt-1.5 space-y-0.5 text-xs text-slate-400">
              {reasoning.map((r, i) => <li key={i}>· {r}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="mt-3">
        <UseThisBatteryButton batteryId={battery.id} onSelect={onSelect} />
      </div>
    </div>
  );
}

function AlternativeCard({
  ranked,
  onSelect,
}: {
  ranked: RankedBattery;
  onSelect: (battery: BatteryRow, dischargeRates: DischargeRateMap) => void;
}): React.ReactElement {
  const [expanded, setExpanded] = useState(false);
  const { battery, score, configuration } = ranked;
  // EBATT-990: same disclosure in the expanded alternative body.
  const ratingNote = offReferenceRatingNote(battery);

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-3">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center justify-between text-left"
      >
        <div className="min-w-0 flex-1">
          <span className="text-sm font-medium text-white">{battery.model_name}</span>
          <span className="ml-2 text-xs text-slate-400">
            {configuration.stringsInParallel}P &times; {configuration.cellsInSeries}S
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${scoreBgColor(score.composite)} ${scoreColor(score.composite)}`}>
            {Math.round(score.composite)}
          </span>
          {expanded ? <ChevronUp size={14} className="text-slate-400" /> : <ChevronDown size={14} className="text-slate-400" />}
        </div>
      </button>
      {expanded && (
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <div className="text-slate-400">Manufacturer</div>
            <div className="text-slate-200">{battery.manufacturer}</div>
            <div className="text-slate-400">Chemistry</div>
            <div className="text-slate-200">{battery.chemistry} · {battery.nominal_voltage}V · {battery.nominal_capacity_ah}Ah</div>
            <div className="text-slate-400">Configuration</div>
            <div className="text-slate-200">{configuration.cellsInSeries}S &times; {configuration.stringsInParallel}P = {configuration.totalUnits} units</div>
            <div className="text-slate-400">Capacity margin</div>
            <div className="text-slate-200">+{configuration.capacityMarginPercent.toFixed(1)}%</div>
            {ratingNote !== null && (
              <>
                <div className="text-slate-400">Rating basis</div>
                <div className="text-slate-200">{ratingNote}</div>
              </>
            )}
            {configuration.totalWeightKg !== null && (
              <>
                <div className="text-slate-400">Total weight</div>
                <div className="text-slate-200">{configuration.totalWeightKg.toFixed(1)} kg</div>
              </>
            )}
          </div>
          <ScoreBreakdown score={score} dataQuality={ranked.dataQuality} />
          {ranked.reasoning.length > 0 && (
            <div className="text-xs text-slate-400">
              {ranked.reasoning.map((r, i) => <div key={i}>· {r}</div>)}
            </div>
          )}
          <UseThisBatteryButton batteryId={battery.id} onSelect={onSelect} />
        </div>
      )}
    </div>
  );
}

export default function BatterySelectionResults({
  result,
  loading,
  error,
  onSelectBattery,
  onRetry,
}: BatterySelectionResultsProps): React.ReactElement | null {
  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-6 text-sm text-slate-400">
        <Loader2 size={16} className="animate-spin" />
        Finding best batteries...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
        <div className="flex items-center gap-2 text-sm text-red-300">
          <AlertTriangle size={16} />
          {error}
        </div>
        <button
          onClick={onRetry}
          className="mt-2 px-3 py-1 rounded-lg border border-red-500/30 text-xs text-red-300 hover:bg-red-500/10 transition-colors"
        >
          Try Again
        </button>
      </div>
    );
  }

  if (!result) return null;

  if (!result.recommendation) {
    return (
      <NoMatchesNotice
        excluded={result.excluded}
        voltageExclusions={result.voltageExclusions ?? []}
        systemVoltage={result.metadata.criteriaUsed.systemVoltage}
        candidatesFiltered={result.metadata.candidatesFiltered}
        candidatesEvaluated={result.metadata.candidatesEvaluated}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-xs font-medium text-slate-400 uppercase tracking-wide">
        Recommended Battery
      </div>
      <RecommendationCard ranked={result.recommendation} onSelect={onSelectBattery} />

      {result.alternatives.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-400">
            {result.alternatives.length} other option{result.alternatives.length !== 1 ? "s" : ""}
          </div>
          {result.alternatives.map((alt, i) => (
            <AlternativeCard key={i} ranked={alt} onSelect={onSelectBattery} />
          ))}
        </div>
      )}

      <ExclusionExplanations
        excluded={result.excluded}
        voltageExclusions={result.voltageExclusions ?? []}
        systemVoltage={result.metadata.criteriaUsed.systemVoltage}
      />

      <div className="text-xs text-slate-500">
        {result.metadata.candidatesFiltered} of {result.metadata.candidatesEvaluated} batteries matched · {result.metadata.processingTimeMs}ms
      </div>
    </div>
  );
}

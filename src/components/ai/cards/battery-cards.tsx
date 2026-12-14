"use client";

import React from "react";
import { scoreColor, scoreBgColor, ScoreBar } from "@/components/shared/ScoreBar";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import ExcludedCandidatesPanel from "@/components/batteries/ExcludedCandidatesPanel";
import VoltageExclusionsNotice from "@/components/batteries/VoltageExclusionsNotice";
import { formatSelectionCounts } from "./tool-action-footer";
import type { SelectionCounts } from "@/lib/batteries/selection-schemas";

/**
 * Capped exclusion summary from recommendBatteries / advancedBatterySearch
 * (EBATT-423 Sprint 2). `totalCount` and `byCause` cover the FULL excluded set;
 * `sample` is capped by the tool — so the card can always state the true total.
 *
 * OPTIONAL, deliberately: tool results are KV-cached for CACHE_TTL.CALCULATION
 * (300 s) keyed on params, not code version, so entries cached before this
 * deploy carry no `excluded` for up to 5 minutes. The card must render normally
 * when it is absent — not crash, and not claim "0 excluded".
 */
export interface ExcludedSummaryOutput {
  totalCount: number;
  byCause: Record<string, number>;
  sample: Array<{
    manufacturer: string;
    modelName: string;
    cause: string;
    reason: string;
  }>;
}

/**
 * Voltage exclusions from recommendBatteries / advancedBatterySearch (EBATT-509
 * Sprint 4). OPTIONAL for the same KV-cache reason as `excluded` above: results
 * cached before this deploy lack the key for up to CACHE_TTL.CALCULATION.
 */
export interface VoltageExclusionSummaryOutput {
  systemVoltage: number;
  entries: Array<{ batteryVoltage: number; droppedCount: number; reason: string }>;
}

/** Discharge rate lookup result. */
export interface DischargeRateResult {
  battery_model: string;
  duration_minutes: number;
  end_voltage: number;
  amps: number;
}

/** Battery summary from recommendBatteries tool (6 fields, not full BatteryRow). */
export interface RecommendBatterySummary {
  id: number;
  model_name: string;
  chemistry: string;
  nominal_voltage: number;
  nominal_capacity_ah: number;
  manufacturer: string;
  /** EBATT-990: present only for a non-10-hour printed rating. */
  rating_note?: string;
}

/** Score breakdown from selection engine. */
export interface SelectionScore {
  composite: number;
  capacityFit: number;
  dischargeRateAdequacy: number;
  weightEfficiency: number;
}

/** Configuration from selection engine. */
export interface SelectionConfiguration {
  cellsInSeries: number;
  stringsInParallel: number;
  totalUnits: number;
  totalWeightKg: number | null;
  providedCapacityAh: number;
  capacityMarginPercent: number;
}

/** Ranked battery from recommendBatteries tool. */
export interface RankedBatteryResult {
  battery: RecommendBatterySummary;
  score: SelectionScore;
  configuration: SelectionConfiguration;
  reasoning: string[];
  /** EBATT-976: present when the catalogue's published rates exceed the rated capacity. */
  dataQuality?: { code: string; detail: string };
}

/** Full output from recommendBatteries tool. */
export interface RecommendBatteriesOutput {
  recommendation: RankedBatteryResult | null;
  alternatives: RankedBatteryResult[];
  excluded?: ExcludedSummaryOutput;
  voltageExclusions?: VoltageExclusionSummaryOutput;
  metadata: SelectionCounts & {
    processingTimeMs: number;
    voltageConfigurationsConsidered: number[];
  };
}

/** Normalization result from normalizeBatteryTerm tool. */
export interface NormalizationOutput {
  result: {
    matched: boolean;
    canonical: string | null;
    category: string | null;
    confidence: number;
    matchType: "exact" | "alias" | "fuzzy" | "none";
    mapTo?: { field: string; value: string };
  };
  relatedTerms: Array<{
    canonical: string;
    category: string;
    description: string;
    ieeeRef?: string;
    mapTo?: { field: string; value: string };
  }>;
}

/** Applied weights from advancedBatterySearch tool. */
export interface AdvancedSearchWeights {
  capacityFit: number;
  dischargeRate: number;
  weightEfficiency: number;
  source: string;
}

/** Full output from advancedBatterySearch tool. */
export interface AdvancedBatterySearchOutput {
  recommendation: RankedBatteryResult | null;
  alternatives: RankedBatteryResult[];
  excluded?: ExcludedSummaryOutput;
  voltageExclusions?: VoltageExclusionSummaryOutput;
  applicationContext: {
    appliedWeights: AdvancedSearchWeights;
    temperatureNotes: string[];
  };
  metadata: SelectionCounts & {
    processingTimeMs: number;
    voltageConfigurationsConsidered: number[];
  };
}

/** Category badge color mapping. */
function categoryBadgeColor(category: string): string {
  switch (category) {
    case "chemistry": return "bg-[--ink-2]/20 text-[--ink-2] border-[--ink-2]/30";
    case "application": return "bg-[--rim]/20 text-[--rim] border-[--rim]/30";
    case "voltage_class": return "bg-[--warn]/20 text-[--warn] border-[--warn]/30";
    case "form_factor": return "bg-[--rim]/20 text-[--rim] border-[--rim]/30";
    case "compliance": return "bg-[--warn]/20 text-[--warn] border-[--warn]/30";
    case "environment": return "bg-[--ok]/20 text-[--ok] border-[--ok]/30";
    case "electrical_params": return "bg-[--rim]/20 text-[--rim] border-[--rim]/30";
    case "safety": return "bg-[--fault]/20 text-[--fault] border-[--fault]/30";
    case "testing": return "bg-[--rim]/20 text-[--rim] border-[--rim]/30";
    case "logistics": return "bg-[--bg-near]/20 text-[--ink-2] border-[--rim]/30";
    default: return "bg-[--bg-near]/20 text-[--ink-2] border-[--rim]/30";
  }
}

function CategoryBadge({ category }: { category: string }): React.ReactElement {
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs ${categoryBadgeColor(category)}`}>
      {category.replace(/_/g, " ")}
    </span>
  );
}

function RankedBatteryRow({ item, compact }: { item: RankedBatteryResult; compact?: boolean }): React.ReactElement {
  return (
    <div className={`rounded-lg border border-[--rim]/30 bg-[--bg-near]/50 p-2 ${compact ? "text-xs" : "text-sm"}`}>
      <div className="flex items-center justify-between">
        <div>
          <span className="font-medium text-[--ink]">{item.battery.model_name}</span>
          <span className="ml-2 text-[--ink-2]">{item.battery.manufacturer}</span>
        </div>
        <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${scoreBgColor(item.score.composite)} ${scoreColor(item.score.composite)}`}>
          {Math.round(item.score.composite)}
        </span>
      </div>
      <div className="mt-1 text-[--ink-2]">
        {item.configuration.cellsInSeries}S &times; {item.configuration.stringsInParallel}P = {item.configuration.totalUnits} units
        {item.configuration.totalWeightKg !== null && ` · ${item.configuration.totalWeightKg.toFixed(0)}kg`}
        {" · +"}{item.configuration.capacityMarginPercent.toFixed(0)}% margin
      </div>
      {item.battery.rating_note && (
        <div className="mt-1 text-[--ink-2]">{item.battery.rating_note}</div>
      )}
      {item.dataQuality && (
        <div className="mt-1 text-[--warn]">
          Discharge rate not confirmed: catalogue data under review
        </div>
      )}
    </div>
  );
}

export function ManufacturersCard({ data }: { data: { manufacturers: { name: string; battery_count: number }[] } }): React.ReactElement {
  return (
    <ToolCardShell toolName="getManufacturers">
      <div className="mb-1 text-xs font-medium text-[--ink-2]">Manufacturers</div>
      <div className="space-y-1">
        {data.manufacturers.map((m, i) => (
          <div key={i} className="flex items-center justify-between text-sm">
            <span className="text-[--ink]">{m.name}</span>
            <span className="text-[--ink-2]">{m.battery_count} models</span>
          </div>
        ))}
      </div>
    </ToolCardShell>
  );
}

export function DischargeRateCard({ data }: { data: DischargeRateResult }): React.ReactElement {
  return (
    <ToolCardShell toolName="getDischargeRate">
      <div className="mb-1 text-xs font-medium text-[--ink-2]">Discharge Rate</div>
      <div className="text-sm text-[--ink]">
        <span className="font-medium">{data.amps}A</span>
        <span className="text-[--ink-2]"> for {data.battery_model}</span>
        <span className="text-[--ink-2]"> at {data.duration_minutes}min to {data.end_voltage}V</span>
      </div>
    </ToolCardShell>
  );
}

export function RecommendBatteriesCard({ data }: { data: RecommendBatteriesOutput }): React.ReactElement {
  if (!data.recommendation) {
    return (
      <ToolCardShell toolName="recommendBatteries">
        <div className="text-sm text-[--ink-2]">No matching batteries found</div>
        {/* EBATT-423 §3.4: an empty list with no explanation is the failure mode
            this sprint closes — same defect as the calculator's empty state. */}
        {/* Gate on the count, not on the object: toExcludedSummary always
            returns one, so `data.excluded &&` rendered an empty spacer div for
            a result with nothing excluded. */}
        {data.excluded && data.excluded.totalCount > 0 && (
          <div className="mt-2">
            <ExcludedCandidatesPanel
              excluded={data.excluded.sample}
              totalCount={data.excluded.totalCount}
              // `sample` is capped at 5; `byCause` covers the full set and is
              // what lets the headline speak about totalCount candidates.
              causeCounts={data.excluded.byCause}
              compact
            />
          </div>
        )}
        {/* EBATT-509 §3.3: name the voltage that emptied the list. Gate on the count,
            not the object — toVoltageExclusionSummary always returns one (same trap
            as the `excluded` slot above). */}
        {data.voltageExclusions && data.voltageExclusions.entries.length > 0 && (
          <div className="mt-2">
            <VoltageExclusionsNotice
              exclusions={data.voltageExclusions.entries}
              systemVoltage={data.voltageExclusions.systemVoltage}
              compact
            />
          </div>
        )}
        <div className="mt-1 text-xs text-[--ink-2]">
          {formatSelectionCounts(data.metadata)}
        </div>
      </ToolCardShell>
    );
  }

  const rec = data.recommendation;
  return (
    <ToolCardShell toolName="recommendBatteries">
      <div className="space-y-2">
        <div className={`rounded-lg border p-3 ${scoreBgColor(rec.score.composite)}`}>
          <div className="mb-2 flex items-center justify-between">
            <div>
              <div className="text-sm font-medium text-[--ink]">{rec.battery.model_name}</div>
              <div className="text-xs text-[--ink-2]">{rec.battery.manufacturer} · {rec.battery.chemistry} · {rec.battery.nominal_voltage}V · {rec.battery.nominal_capacity_ah}Ah</div>
            </div>
            <div className={`text-lg font-bold ${scoreColor(rec.score.composite)}`}>
              {Math.round(rec.score.composite)}
            </div>
          </div>
          <div className="mb-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <div className="text-[--ink-2]">Configuration</div>
            <div className="text-[--ink]">{rec.configuration.cellsInSeries}S &times; {rec.configuration.stringsInParallel}P = {rec.configuration.totalUnits} units</div>
            <div className="text-[--ink-2]">Capacity margin</div>
            <div className="text-[--ink]">+{rec.configuration.capacityMarginPercent.toFixed(1)}%</div>
            {rec.configuration.totalWeightKg !== null && (
              <>
                <div className="text-[--ink-2]">Total weight</div>
                <div className="text-[--ink]">{rec.configuration.totalWeightKg.toFixed(1)} kg</div>
              </>
            )}
          </div>
          <div className="space-y-1">
            <ScoreBar label="Capacity fit" value={rec.score.capacityFit} />
            {rec.dataQuality ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="w-28 shrink-0 text-ink-2">Discharge rate</span>
                <span className="text-[--warn]">Not confirmed: catalogue data under review</span>
              </div>
            ) : (
              <ScoreBar label="Discharge rate" value={rec.score.dischargeRateAdequacy} />
            )}
            <ScoreBar label="Weight" value={rec.score.weightEfficiency} />
          </div>
          {rec.reasoning.length > 0 && (
            <div className="mt-2 text-xs text-[--ink-2]">
              {rec.reasoning.map((r, i) => <div key={i}>· {r}</div>)}
            </div>
          )}
        </div>
        {data.alternatives.length > 0 && (
          <div className="space-y-1">
            <div className="text-xs text-[--ink-2]">{data.alternatives.length} alternative{data.alternatives.length !== 1 ? "s" : ""}</div>
            {data.alternatives.map((alt, i) => (
              <RankedBatteryRow key={i} item={alt} compact />
            ))}
          </div>
        )}
        {data.excluded && (
          <ExcludedCandidatesPanel
            excluded={data.excluded.sample}
            totalCount={data.excluded.totalCount}
            causeCounts={data.excluded.byCause}
            compact
          />
        )}
        {/* No wrapper div: the parent is space-y-2 and the notice returns null
            for no entries, so no empty spacer can appear. */}
        {data.voltageExclusions && (
          <VoltageExclusionsNotice
            exclusions={data.voltageExclusions.entries}
            systemVoltage={data.voltageExclusions.systemVoltage}
            compact
          />
        )}
        <div className="text-xs text-[--ink-2]">
          {formatSelectionCounts(data.metadata)} · {data.metadata.processingTimeMs}ms
        </div>
      </div>
    </ToolCardShell>
  );
}

export function AdvancedBatterySearchCard({ data }: { data: AdvancedBatterySearchOutput }): React.ReactElement {
  const weights = data.applicationContext?.appliedWeights;
  const tempNotes = data.applicationContext?.temperatureNotes ?? [];

  return (
    <ToolCardShell toolName="advancedBatterySearch">
      <div className="space-y-2">
        {weights && (
          <div className="rounded-lg border border-[--rim]/30 bg-[--bg-near] p-2">
            <div className="text-xs font-medium text-[--ink-2] mb-1">
              Weight Profile: {weights.source}
            </div>
            <div className="flex gap-3 text-xs text-[--ink-2] flex-wrap">
              <span>Capacity: {(weights.capacityFit * 100).toFixed(0)}%</span>
              <span>Discharge: {(weights.dischargeRate * 100).toFixed(0)}%</span>
              <span>Weight: {(weights.weightEfficiency * 100).toFixed(0)}%</span>
            </div>
          </div>
        )}
        {tempNotes.length > 0 && (
          <div className="text-xs text-[--warn]/80">
            {tempNotes.map((note, i) => <div key={i}>⚠ {note}</div>)}
          </div>
        )}
        {/* This delegation hand-picks fields, so `excluded` and `voltageExclusions`
            do NOT arrive by inheritance — each must be forwarded explicitly
            (EBATT-423 Sprint 2, EBATT-509 Sprint 4). */}
        <RecommendBatteriesCard data={{
          recommendation: data.recommendation,
          alternatives: data.alternatives,
          excluded: data.excluded,
          voltageExclusions: data.voltageExclusions,
          metadata: data.metadata,
        }} />
      </div>
    </ToolCardShell>
  );
}

export function NormalizeBatteryTermCard({ data }: { data: NormalizationOutput }): React.ReactElement {
  const { result: r, relatedTerms } = data;

  if (!r.matched) {
    return (
      <ToolCardShell toolName="normalizeBatteryTerm">
        <div className="mb-2 text-sm text-[--ink-2]">No exact match found</div>
        {relatedTerms.length > 0 && (
          <div>
            <div className="mb-1 text-xs text-[--ink-2]">Did you mean:</div>
            <div className="space-y-1">
              {relatedTerms.map((t) => (
                <div key={t.canonical} className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-[--ink]">{t.canonical}</span>
                  <CategoryBadge category={t.category} />
                </div>
              ))}
            </div>
          </div>
        )}
      </ToolCardShell>
    );
  }

  return (
    <ToolCardShell toolName="normalizeBatteryTerm">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-sm font-medium text-[--ink]">{r.canonical}</span>
        {r.category && <CategoryBadge category={r.category} />}
      </div>
      <div className="mb-2 flex items-center gap-2 text-xs">
        <span className="text-[--ink-2]">Confidence:</span>
        <div className="flex-1 h-1.5 rounded-full bg-[--bg-near] max-w-[120px]">
          <div
            className={`h-full rounded-full ${r.confidence >= 0.9 ? "bg-[--ok]" : r.confidence >= 0.7 ? "bg-[--warn]" : "bg-[--fault]"}`}
            style={{ width: `${r.confidence * 100}%` }}
          />
        </div>
        <span className={`${r.confidence >= 0.9 ? "text-[--ok]" : r.confidence >= 0.7 ? "text-[--warn]" : "text-[--fault]"}`}>
          {(r.confidence * 100).toFixed(0)}%
        </span>
        <span className="text-[--ink-2]">({r.matchType})</span>
      </div>
      {r.mapTo && (
        <div className="mb-2 text-xs text-[--ink-2]">
          Maps to: <span className="text-[--rim]">{r.mapTo.field}</span> = <span className="text-[--rim]">{r.mapTo.value}</span>
        </div>
      )}
      {relatedTerms.length > 0 && (
        <div className="mt-2 border-t border-[--rim]/30 pt-2">
          <div className="mb-1 text-xs text-[--ink-2]">Related terms:</div>
          <div className="space-y-1">
            {relatedTerms.slice(0, 5).map((t) => (
              <div key={t.canonical} className="flex items-center gap-2 text-xs">
                <span className="text-[--ink]">{t.canonical}</span>
                <CategoryBadge category={t.category} />
                {t.ieeeRef && <span className="text-[--ink-2]">{t.ieeeRef}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </ToolCardShell>
  );
}

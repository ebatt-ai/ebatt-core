"use client";

/**
 * EBATT-715 §4.6 — the search result card, moved out of BatterySearchClient.tsx so the review
 * status line has a home and the client shrinks. Presentational only: it renders one ranked
 * battery and its CTAs; the client owns the search and the save state.
 */
import React from "react";
import { scoreColor, ScoreBar } from "@/components/shared/ScoreBar";
import { bankCapacityText } from "./search-form";
import { offReferenceRatingNote } from "@/lib/batteries/selection-reasoning";
import type { RatingBasis } from "@/lib/batteries/schemas";
import type { ReviewStatus } from "@/lib/catalogue-review/types";

interface ScoreBreakdown {
  composite: number;
  capacityFit: number;
  dischargeRateAdequacy: number;
  weightEfficiency: number;
}

interface BatteryConfig {
  cellsInSeries: number;
  stringsInParallel: number;
  totalUnits: number;
  totalWeightKg: number | null;
  providedCapacityAh: number;
  capacityMarginPercent: number;
}

export interface RankedBattery {
  battery: {
    id: number;
    model_name: string;
    chemistry: string;
    nominal_voltage: number;
    nominal_capacity_ah: number;
    manufacturer: string;
    // batteryRowSchema fields already present in the API response
    // (EBATT-248 Sprint 2: read for the frozen BatterySnapshot).
    cell_count: number;
    weight_kg: number | null;
    dimensions: { length_mm: number; width_mm: number; height_mm: number };
    /** EBATT-715: present on catalogue rows; absent on user-library rows. */
    review_status?: ReviewStatus;
    /**
     * EBATT-804: the printed rating's basis. Present only when the row stores all three
     * basis columns (read-rows.ts:87-92); the engine's 25 °C comparison uses it.
     */
    rating_basis?: RatingBasis | null;
  };
  score: ScoreBreakdown;
  configuration: BatteryConfig;
  reasoning: string[];
  /** EBATT-976: present when the catalogue's published rates exceed the rated capacity. */
  dataQuality?: { code: string; detail: string };
}

// EBATT-328 Sprint 4 — the "startProject" dead-end state was removed: an
// authenticated user with no project now gets an ENABLED "Use in this project"
// CTA that opens the attach modal (see ctaState below).
export type CtaState = "enabled" | "signIn";

export interface ResultCardProps {
  item: RankedBattery;
  isTop?: boolean;
  isShortlisted: boolean;
  onToggleShortlist: (batteryId: string) => void;
  onUseInProject: (item: RankedBattery) => void;
  ctaState: CtaState;
  /** EBATT-548 (#1130): the minimum the displayed search was sized for; null when none was sent. */
  minimumAh: number | null;
  /** EBATT-549 (#1140): this card's "Use in this project" save, while in flight or once landed. */
  selection: "saving" | "saved" | null;
}

export function ResultCard({
  item,
  isTop,
  isShortlisted,
  onToggleShortlist,
  onUseInProject,
  ctaState,
  minimumAh,
  selection,
}: ResultCardProps): React.ReactElement {
  const ctaLabel = ctaState === "enabled" ? "Use in this project" : "Sign in to save";
  const ctaTitle =
    ctaState === "enabled" ? undefined : "Sign in to save to a project";
  const scoreBg = item.score.composite >= 70
    ? "bg-green-500/10 border-green-500/30"
    : item.score.composite >= 40
      ? "bg-amber-500/10 border-amber-500/30"
      : "bg-red-500/10 border-red-500/30";
  const batteryId = String(item.battery.id);
  // EBATT-804: `providedCapacityAh` is sized from the capacity the engine COMPARES (25 °C
  // basis for a 20 °C-rated VLA row). The unit beside it must be that same compared value,
  // not the served row's printed `nominal_capacity_ah`, or the equation is false.
  const unitCapacityAh =
    item.configuration.providedCapacityAh / item.configuration.stringsInParallel;
  // EBATT-990: one disclosure sentence for a non-10-hour printed rating, so a
  // 20-hour capacity is never silently compared with a 10-hour requirement.
  const ratingNote = offReferenceRatingNote(item.battery);

  return (
    <div className={`rounded-lg border p-3 ${isTop ? scoreBg : "border-slate-600 bg-slate-800"}`}>
      <div className="flex items-center justify-between mb-2">
        <div>
          <div className={`font-medium ${isTop ? "text-white" : "text-slate-200"}`}>
            {item.battery.model_name}
          </div>
          <div className="text-xs text-slate-400">
            {item.battery.manufacturer} &middot; {item.battery.chemistry} &middot;{" "}
            {item.battery.nominal_voltage}V &middot; {item.battery.nominal_capacity_ah} Ah per unit
          </div>
          {item.battery.review_status !== undefined && (
            <div className="text-xs text-slate-400" data-testid="battery-review-status">
              Battery data review status: {item.battery.review_status}
            </div>
          )}
        </div>
        <div className={`text-lg font-bold ${scoreColor(item.score.composite)}`}>
          {Math.round(item.score.composite)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mb-2">
        <div className="text-slate-400">Configuration</div>
        <div className="text-slate-200">
          {item.configuration.cellsInSeries}S &times; {item.configuration.stringsInParallel}P ={" "}
          {item.configuration.totalUnits} units
        </div>
        {/* EBATT-548 (#1130): the bank the configuration builds, against the searched minimum. */}
        <div className="text-slate-400">Bank capacity</div>
        <div className="text-slate-200" data-testid="bank-capacity">
          {bankCapacityText(item.configuration.stringsInParallel, unitCapacityAh,
            item.configuration.providedCapacityAh, minimumAh, {
              ratedCapacityAh: item.battery.nominal_capacity_ah,
              refTempC: item.battery.rating_basis?.capacity_ref_temp_c,
            })}
        </div>
        {ratingNote !== null && (
          <div className="col-span-2 text-xs text-slate-400" data-testid="off-reference-rating-note">
            {ratingNote}
          </div>
        )}
        <div className="text-slate-400">Capacity margin</div>
        <div className="text-slate-200">+{item.configuration.capacityMarginPercent.toFixed(1)}%</div>
        {item.configuration.totalWeightKg !== null && (
          <>
            <div className="text-slate-400">Total weight</div>
            <div className="text-slate-200">{item.configuration.totalWeightKg.toFixed(1)} kg</div>
          </>
        )}
      </div>
      {isTop && (
        <>
          <div className="space-y-1 mb-2">
            <ScoreBar label="Capacity fit" value={item.score.capacityFit} />
            {item.dataQuality ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="w-28 shrink-0 text-slate-400">Discharge rate</span>
                <span className="text-amber-300">Not confirmed: catalogue data under review</span>
              </div>
            ) : (
              <ScoreBar label="Discharge rate" value={item.score.dischargeRateAdequacy} />
            )}
            <ScoreBar label="Weight" value={item.score.weightEfficiency} />
          </div>
          {item.reasoning.length > 0 && (
            <div className="text-xs text-slate-400 space-y-0.5 mb-2">
              {item.reasoning.map((r, i) => <div key={i}>&middot; {r}</div>)}
            </div>
          )}
        </>
      )}
      {!isTop && item.dataQuality && (
        <div className="text-xs text-amber-300 mb-2">
          Discharge rate not confirmed: catalogue data under review
        </div>
      )}
      <div className="flex items-center gap-2 mt-2">
        <button
          type="button"
          onClick={() => onToggleShortlist(batteryId)}
          className={`rounded border px-2 py-1 text-xs font-medium transition-colors ${
            isShortlisted
              ? "border-blue-500/50 bg-blue-500/20 text-blue-200 hover:bg-blue-500/30"
              : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"
          }`}
        >
          {isShortlisted ? "✓ In shortlist" : "+ Add to shortlist"}
        </button>
        {selection === "saved" ? (
          <span
            role="status"
            className="rounded border border-green-600/50 bg-green-600/10 px-2 py-1 text-xs font-medium text-green-200"
          >
            ✓ Saved as this project&apos;s battery
          </span>
        ) : (
          <button
            type="button"
            onClick={() => onUseInProject(item)}
            disabled={ctaState !== "enabled" || selection === "saving"}
            title={ctaTitle}
            className="rounded border border-green-600/50 bg-green-600/20 px-2 py-1 text-xs font-medium text-green-200 hover:bg-green-600/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {selection === "saving" ? "Saving…" : ctaLabel}
          </button>
        )}
      </div>
    </div>
  );
}

"use client";

import { useState, useMemo } from "react";
import type { CabinetTemplate, DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { SectorWeights } from "@/lib/spatial/sector-presets";
import { computePreview } from "./LayoutPreview";

interface ComparisonPanelProps {
  cabinet: CabinetTemplate;
  battery: { width: number; height: number; depth: number };
  batteryCount: number;
  baseClearances: typeof DEFAULT_CLEARANCES;
  nominalVoltage: number;
  /** EBATT-253 Sprint 4: active sector-preset scoring weights, shown read-only so the tradeoff is auditable. */
  weights?: SectorWeights;
}

/**
 * Pure formatter for the "weights used" audit line. Extracted (and exported)
 * so the optimisation-weights display can be asserted without rendering React.
 */
export function formatWeightsLine(w: SectorWeights): string {
  return `Weights used — space ${w.spaceUtilization} · access ${w.accessibility} · compliance ${w.compliance}`;
}

type ClearanceField = "rear" | "side" | "above_terminals" | "between_blocks" | "shelf_thickness";

const FIELD_LABELS: Record<ClearanceField, string> = {
  rear: "Rear",
  side: "Side",
  above_terminals: "Terminals",
  between_blocks: "Blocks gap",
  shelf_thickness: "Shelf",
};

export default function ComparisonPanel({
  cabinet,
  battery,
  batteryCount,
  baseClearances,
  nominalVoltage,
  weights,
}: ComparisonPanelProps): React.ReactElement {
  const [altClearances, setAltClearances] = useState<typeof DEFAULT_CLEARANCES>({
    ...baseClearances,
  });

  const previewA = useMemo(
    () => computePreview(cabinet, battery, batteryCount, baseClearances),
    [cabinet, battery, batteryCount, baseClearances],
  );

  const previewB = useMemo(
    () => computePreview(cabinet, battery, batteryCount, altClearances),
    [cabinet, battery, batteryCount, altClearances],
  );

  const updateAlt = (field: ClearanceField, value: string): void => {
    const num = parseFloat(value);
    if (Number.isFinite(num) && num >= 0) {
      setAltClearances((prev) => ({ ...prev, [field]: num }));
    }
  };

  const delta = previewA && previewB
    ? {
        perShelf: previewB.perShelf - previewA.perShelf,
        cabinets: previewB.cabinetsRequired - previewA.cabinetsRequired,
        perCabinet: previewB.perCabinet - previewA.perCabinet,
      }
    : null;

  return (
    <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 space-y-3">
      <h3 className="text-xs font-medium text-amber-300">Compare Clearances</h3>

      {weights && (
        <div className="text-xs text-slate-400">{formatWeightsLine(weights)}</div>
      )}

      <div className="grid grid-cols-3 gap-1 text-xs">
        <span className="text-slate-500">Field</span>
        <span className="text-slate-400 text-center">Config A</span>
        <span className="text-amber-400 text-center">Config B</span>
        {(Object.keys(FIELD_LABELS) as ClearanceField[]).map((field) => (
          <div key={field} className="contents">
            <span className="text-slate-400 py-1">{FIELD_LABELS[field]}</span>
            <span className="text-slate-300 text-center py-1">{baseClearances[field]}mm</span>
            <input
              type="number"
              aria-label={`${FIELD_LABELS[field]} (mm), Config B`}
              value={altClearances[field]}
              onChange={(e) => updateAlt(field, e.target.value)}
              min="0"
              step="1"
              className="w-full rounded bg-slate-800 border border-amber-500/30 px-1.5 py-0.5 text-xs text-amber-200 text-center focus:border-amber-400 focus:outline-none"
            />
          </div>
        ))}
      </div>

      {previewA && previewB && delta && (
        <div className="rounded bg-slate-900/60 px-2 py-1.5 text-xs space-y-0.5">
          <div className="flex justify-between">
            <span className="text-slate-400">Per cabinet</span>
            <span className="text-slate-200">
              {previewA.perCabinet} → {previewB.perCabinet}
              {delta.perCabinet !== 0 && (
                <span className={delta.perCabinet > 0 ? "text-emerald-400 ml-1" : "text-red-400 ml-1"}>
                  ({delta.perCabinet > 0 ? "+" : ""}{delta.perCabinet})
                </span>
              )}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Cabinets required</span>
            <span className="text-slate-200">
              {previewA.cabinetsRequired} → {previewB.cabinetsRequired}
              {delta.cabinets !== 0 && (
                <span className={delta.cabinets < 0 ? "text-emerald-400 ml-1" : "text-red-400 ml-1"}>
                  ({delta.cabinets > 0 ? "+" : ""}{delta.cabinets})
                </span>
              )}
            </span>
          </div>
          {delta.perShelf === 0 && delta.cabinets === 0 && (
            <div className="text-slate-500 text-center pt-1">No difference</div>
          )}
        </div>
      )}
    </div>
  );
}

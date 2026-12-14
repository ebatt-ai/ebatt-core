"use client";

import React from "react";
import type { IEEE485Result } from "../../../generated/types";
import type { LfpStringDesign } from "@/lib/calculations/shared/lithium-sizing-types";
import { Plate } from "@/components/ui/Plate";

/** Which calculator skin the summary renders in. The TEXT is identical in both. */
export type CellCountVariant = "cosmic" | "legacy";

export interface CellCountDescription {
  /** The count the engine sized with: `IEEE485Result.cellsInSeries`, never re-derived. */
  cells: number;
  /** One sentence naming how `cells` was derived. */
  basis: string;
  /** Rule 3 suggestion, REPORTED and not applied; null when the engine made none. */
  suggestion: string | null;
}

type CellCountSource = Pick<IEEE485Result, "cellsInSeries" | "voltageWindow"> & {
  lithiumSizing?: { stringDesign?: LfpStringDesign | null } | null;
};

/**
 * The engine's path when no voltage-window field was supplied
 * (engine-ieee485.ts:811-813): ceil(system voltage / nominal cell voltage).
 */
export const NO_WINDOW_BASIS =
  "Nominal division: system voltage ÷ nominal cell voltage, rounded up. This is not " +
  "IEEE 485 §6.2.2 rule 1: enter a maximum charge voltage and an equalizing voltage to apply it.";

/** EBATT-993: the NiCd nominal arm — the same arithmetic, no IEEE 485 clause. */
export const NO_WINDOW_BASIS_NICAD =
  "Nominal division: system voltage ÷ nominal cell voltage, rounded up.";

/**
 * #839: state the count the result was sized with and how it was obtained.
 * `voltageWindow` is optional on stored results (types.ts:84-97), so `undefined`
 * reads as "no window". The nominal arm's `reason` is the engine's own disclosure,
 * shown verbatim rather than paraphrased.
 */
export function describeCellCount(
  result: CellCountSource,
  attributeIeee485 = true,
): CellCountDescription | null {
  if (!Number.isFinite(result.cellsInSeries)) return null;
  if (result.lithiumSizing != null) {
    return {
      cells: result.cellsInSeries,
      basis: `Sized with ${result.cellsInSeries} cells in series.`,
      suggestion: null,
    };
  }
  const vw = result.voltageWindow ?? null;
  const suggestion =
    vw?.suggestedCellCount != null
      ? attributeIeee485
        ? `Suggested cell count ${vw.suggestedCellCount} (IEEE 485 §6.2.2 rule 3): reported, not applied.`
        : `Suggested cell count ${vw.suggestedCellCount}: reported, not applied.`
      : null;
  if (vw === null) {
    return {
      cells: result.cellsInSeries,
      basis: attributeIeee485 ? NO_WINDOW_BASIS : NO_WINDOW_BASIS_NICAD,
      suggestion,
    };
  }
  const b = vw.basis;
  const basis =
    b.kind === "equalizing"
      ? attributeIeee485
        ? `IEEE 485 §6.2.2 rule 1: ${b.maxChargeVoltage} V maximum charge voltage ÷ ` +
          `${b.equalizeVoltage} V/cell equalizing voltage, rounded down.`
        : `Voltage window: ${b.maxChargeVoltage} V maximum charge voltage ÷ ` +
          `${b.equalizeVoltage} V/cell equalizing voltage, rounded down.`
      : b.reason;
  return { cells: result.cellsInSeries, basis, suggestion };
}

const TEXT_CLASSES: Record<CellCountVariant, { label: string; value: string; note: string }> = {
  cosmic: {
    label: "font-mono text-[10px] text-ink-3 uppercase tracking-wider",
    value: "font-mono text-sm text-ink-bright mt-1",
    note: "text-xs text-ink-3 mt-1",
  },
  legacy: {
    label: "text-sm font-medium text-slate-300",
    value: "text-lg font-semibold text-white mt-1",
    note: "text-xs text-slate-400 mt-1",
  },
};

export interface IEEE485CellCountSummaryProps {
  result: CellCountSource;
  variant: CellCountVariant;
  /**
   * Default true. The calculators pass false for a NiCd result: the voltage
   * window is reported, but not as an IEEE 485 §6.2.2 rule.
   */
  attributeIeee485?: boolean;
}

/** Results block shared by the Cosmic and Legacy IEEE 485 calculators (#839). */
export function IEEE485CellCountSummary({
  result,
  variant,
  attributeIeee485,
}: IEEE485CellCountSummaryProps): React.JSX.Element | null {
  const d = describeCellCount(result, attributeIeee485);
  if (d === null) return null;
  const c = TEXT_CLASSES[variant];
  const body = (
    <div data-testid="ieee485-cell-count">
      <p className={c.label}>Cells in series</p>
      <p className={c.value} data-testid="ieee485-cell-count-value">
        {d.cells} {d.cells === 1 ? "cell" : "cells"}
      </p>
      <p className={c.note} data-testid="ieee485-cell-count-basis">
        {d.basis}
      </p>
      {d.suggestion !== null && (
        <p className={c.note} data-testid="ieee485-cell-count-suggestion">
          {d.suggestion}
        </p>
      )}
    </div>
  );
  if (variant === "cosmic") {
    return (
      <Plate level={1} className="p-3">
        {body}
      </Plate>
    );
  }
  return <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">{body}</div>;
}

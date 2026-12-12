"use client";

import React from "react";
import type { IEEE485Result } from "../../../generated/types";
import { Plate } from "@/components/ui/Plate";
import {
  CHARGE_COMPENSATION_HEADING,
  describeChargeVoltageCompensation,
  readChargeVoltageCompensation,
} from "@/lib/calculations/shared/temperature-basis-copy";
import type { RatingBasisVariant } from "./IEEE485RatingBasisLine";

export interface IEEE485ChargeCompensationLineProps {
  result: Pick<IEEE485Result, "chargeVoltageCompensation">;
  variant: RatingBasisVariant;
}

/** Same classes as IEEE485RatingBasisLine.tsx, so the two blocks read as a pair. */
const LABEL_CLASSES: Record<RatingBasisVariant, string> = {
  cosmic: "font-mono text-[10px] text-ink-3 uppercase tracking-wider",
  legacy: "text-sm font-medium text-slate-300",
};
const NOTE_CLASSES: Record<RatingBasisVariant, string> = {
  cosmic: "text-xs text-ink-3 mt-1",
  legacy: "text-xs text-slate-400 mt-1",
};

/**
 * EBATT-787 (ADR-019 (b.2)): float and equalize at the lowest expected electrolyte
 * temperature, shared by both calculators. Renders nothing without a field
 * (results stored before EBATT-787).
 */
export function IEEE485ChargeCompensationLine({
  result,
  variant,
}: IEEE485ChargeCompensationLineProps): React.JSX.Element | null {
  const compensation = readChargeVoltageCompensation(result);
  if (compensation === null) return null;
  const sentences = describeChargeVoltageCompensation(compensation);
  const body = (
    <div data-testid="ieee485-charge-compensation">
      <p className={LABEL_CLASSES[variant]}>{CHARGE_COMPENSATION_HEADING}</p>
      {sentences.map((s) => (
        <p
          key={s}
          className={NOTE_CLASSES[variant]}
          data-testid="ieee485-charge-compensation-line"
        >
          {s}
        </p>
      ))}
    </div>
  );
  return variant === "cosmic" ? (
    <Plate level={1} className="p-3">
      {body}
    </Plate>
  ) : (
    <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
      {body}
    </div>
  );
}

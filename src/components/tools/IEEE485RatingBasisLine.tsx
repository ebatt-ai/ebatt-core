"use client";

import React from "react";
import type { IEEE485Result } from "../../../generated/types";
import { Plate } from "@/components/ui/Plate";
import {
  CAPACITY_RATING_BASIS_HEADING,
  describeCapacityRatingBasis,
  disclosesCellSpecificFactor,
  readCapacityRatingBasis,
} from "@/lib/calculations/shared/capacity-rating-basis";

/** Which calculator skin the block renders in. The TEXT is identical in both. */
export type RatingBasisVariant = "cosmic" | "legacy";

/**
 * A3: the basis alone cannot tell the two false-case sentences apart, so the
 * component also takes the two result fields the discriminator reads.
 */
export interface IEEE485RatingBasisLineProps {
  result: Pick<
    IEEE485Result,
    "capacityRatingBasis" | "complianceNotes" | "sizingProvenance"
  >;
  variant: RatingBasisVariant;
}

/** `TEXT_CLASSES` `label` / `note`, verbatim from IEEE485CellCountSummary.tsx:54-65. */
const LABEL_CLASSES: Record<RatingBasisVariant, string> = {
  cosmic: "font-mono text-[10px] text-ink-3 uppercase tracking-wider",
  legacy: "text-sm font-medium text-slate-300",
};
const NOTE_CLASSES: Record<RatingBasisVariant, string> = {
  cosmic: "text-xs text-ink-3 mt-1",
  legacy: "text-xs text-slate-400 mt-1",
};

/** EBATT-724: the basis block shared by both calculators. Renders nothing without a field. */
export function IEEE485RatingBasisLine({
  result,
  variant,
}: IEEE485RatingBasisLineProps): React.JSX.Element | null {
  const basis = readCapacityRatingBasis(result);
  if (basis === null) return null;
  const sentences = describeCapacityRatingBasis(basis, {
    anyPeriodTookCellSpecificFactor: disclosesCellSpecificFactor(result),
  });
  const body = (
    <div data-testid="ieee485-rating-basis">
      <p className={LABEL_CLASSES[variant]}>{CAPACITY_RATING_BASIS_HEADING}</p>
      {sentences.map((s) => (
        <p
          key={s}
          className={NOTE_CLASSES[variant]}
          data-testid="ieee485-rating-basis-line"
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

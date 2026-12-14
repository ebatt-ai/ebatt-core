"use client";

import React from "react";
import { Plate } from "@/components/ui/Plate";
import { nicadMethodLines } from "@/lib/calculations/shared/nicad-surfaces";
import type { IEEE485Result } from "../../../generated/types";

export type NicdMethodVariant = "cosmic" | "legacy";

export interface IEEE485NicdMethodLineProps {
  result: Pick<IEEE485Result, "capacityRatingBasis" | "complianceNotes">;
  variant: NicdMethodVariant;
}

/** `TEXT_CLASSES` `label` / `note`, verbatim from IEEE485RatingBasisLine.tsx:29-38. */
const LABEL_CLASSES: Record<NicdMethodVariant, string> = {
  cosmic: "font-mono text-[10px] text-ink-3 uppercase tracking-wider",
  legacy: "text-sm font-medium text-slate-300",
};
const NOTE_CLASSES: Record<NicdMethodVariant, string> = {
  cosmic: "text-xs text-ink-3 mt-1",
  legacy: "text-xs text-slate-400 mt-1",
};

/** EBATT-993: the NiCd method, rating basis and rating-factor source, in both calculators. */
export function IEEE485NicdMethodLine({
  result,
  variant,
}: IEEE485NicdMethodLineProps): React.JSX.Element {
  const lines = nicadMethodLines(result);
  const body = (
    <div data-testid="ieee485-nicd-method">
      <p className={LABEL_CLASSES[variant]}>NiCd method</p>
      {lines.map((line) => (
        <p key={line} className={NOTE_CLASSES[variant]}>{line}</p>
      ))}
    </div>
  );
  return variant === "cosmic" ? (
    <Plate level={1} className="p-3">{body}</Plate>
  ) : (
    <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">{body}</div>
  );
}

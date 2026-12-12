"use client";

import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { ResultMetric } from "@/components/ui/ResultMetric";
import { ResultTable } from "@/components/ui/ResultTable";
import {
  lfpAccuracyNotice,
  lfpKickerLabel,
} from "@/lib/calculations/shared/constants-public";
import {
  lfpMethodVersionOf,
  type LithiumGoverningCheck,
} from "@/lib/calculations/shared/lithium-sizing-types";
import type { LfpStringDesign, LithiumRechargeResult } from "@/lib/calculations/shared/lithium-sizing-types";
import { stringDesignAdvisory } from "@/lib/calculations/shared/lithium-string-design-copy";
import { buildCalcResultRows, type CalcResultFields } from "./calc-result-fields";

/** Same three sentences as LithiumSizingSummary.tsx:18-22; parity-tested in Sprint 2. */
export const GOVERNING_CHECK_LABEL: Record<LithiumGoverningCheck, string> = {
  "ampere-hours": "the ampere-hour limit",
  current: "the current limit",
  "low-charge": "the low-charge limit",
};

/** One sentence per engine stamp; the engine joins them with "; " (`capacity-sizing.ts:166`). */
export function provisionalSentences(provisional: string | null | undefined): string[] {
  if (provisional == null) return [];
  return provisional
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const sentence = part.charAt(0).toUpperCase() + part.slice(1);
      return sentence.endsWith(".") ? sentence : `${sentence}.`;
    });
}

/** The card reads the block's version; `CalcResultFields` omits it (EBATT-938). */
export interface LithiumResultCardData extends CalcResultFields {
  lithiumSizing?: {
    methodVersion?: string;
    /** The engine's bus-voltage disclosure; absent on a pre-LFP-2 stored block. */
    voltageNote?: string | null;
    /** EBATT-942: the advisory cell-count block; absent on a result saved before it. */
    stringDesign?: LfpStringDesign | null;
    /** EBATT-945: the recharge and charge-temperature block; absent on a result saved before it. */
    recharge?: LithiumRechargeResult | null;
  } | null;
}

export function LithiumResultCard({ data }: { data: LithiumResultCardData }): React.ReactElement {
  const version = lfpMethodVersionOf(data.lithiumSizing?.methodVersion);
  const notice = lfpAccuracyNotice(version);
  const rows = buildCalcResultRows(data);
  const provisional = provisionalSentences(data.provisional);
  const design = data.lithiumSizing?.stringDesign ?? null;
  const recharge = data.lithiumSizing?.recharge ?? null;
  return (
    <ToolCardShell toolName="calculateIEEE485" status="ok" kicker={lfpKickerLabel(version)}>
      <div className="space-y-3">
        <div
          role="alert"
          data-testid="lfp1-accuracy-notice-calc-card"
          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2"
        >
          <p className="text-xs font-semibold text-amber-300">{notice.heading}</p>
          <p className="mt-1 text-xs text-amber-200/90">{notice.body}</p>
        </div>
        <ResultMetric label="Required capacity" value={data.requiredCapacityAh} unit="Ah" />
        {rows.length > 0 && <ResultTable rows={rows} />}
        {data.governingCheck != null && (
          <p data-testid="lfp1-governing-check" className="text-sm text-ink-bright">
            Sized by: {GOVERNING_CHECK_LABEL[data.governingCheck] ?? data.governingCheck}
          </p>
        )}
        {data.racks != null && (
          <p data-testid="lfp1-racks" className="text-xs text-ink-3">
            Racks: {data.racks.required} required / {data.racks.installed} installed
          </p>
        )}
        {data.lithiumSizing?.voltageNote != null && (
          <p data-testid="lfp2-bus-voltage-check" className="text-xs text-ink-3">
            {data.lithiumSizing.voltageNote}
          </p>
        )}
        {design != null && (
          <div data-testid="lfp-cell-count-check" className="space-y-1">
            <p className="text-xs text-ink-3">Cells in series: {design.cellsInSeries}.</p>
            {design.checks.map((check) => (
              <p key={check.id} className="text-xs text-ink-3">{check.message}</p>
            ))}
            <p className="text-xs text-ink-3">{stringDesignAdvisory(design)}</p>
          </div>
        )}
        {recharge !== null && (
          <div data-testid="lfp-recharge" className="space-y-1">
            {recharge.messages.map((message, index) => (
              <p key={index} className="text-xs text-ink-3">{message}</p>
            ))}
            {recharge.chargeTemperature != null && (
              <p className="text-xs text-ink-3">{recharge.chargeTemperature.message}</p>
            )}
          </div>
        )}
        {provisional.length > 0 && (
          <div
            data-testid="lfp1-provisional"
            className="rounded-md border border-amber-500/40 px-3 py-2"
          >
            <p className="text-xs font-semibold text-amber-300">Provisional</p>
            {provisional.map((sentence) => (
              <p key={sentence} className="mt-1 text-xs text-amber-200/90">
                {sentence}
              </p>
            ))}
          </div>
        )}
      </div>
    </ToolCardShell>
  );
}

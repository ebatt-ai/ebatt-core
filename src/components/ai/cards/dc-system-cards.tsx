"use client";

/**
 * DcSystemConfigurationCard — Chat card for configureDcSystem tool results
 * (EBATT-307 Sprint 2, spec §4.3/§5-Sprint-2). Embeds the reviewed
 * DcRecommendationCards phase-gate surface (INDICATIVE pill + vintage copy
 * render verbatim — zero copy re-implementation) behind a ToolCardShell with
 * the rack-card badge pattern, and carries the send-to-studio action (EBATT-684:
 * a persisted project escalation). The badge is derived from `candidateCount`,
 * `cheapest` and the served rows' review status, so a fit list with no priced
 * row reads `PRICE ON REQUEST` rather than "no matching system" (OD-37, EBATT-703).
 */
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { DcRecommendationCards } from "@/components/tools/DcRecommendationCards";
import type { DcRecommendApiResult } from "@/lib/dc-systems/configurator-form";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import type { DcSendChoice } from "@/lib/dc-systems/send-to-studio";
import {
  escalateToStudio,
  ESCALATE_FAILED_COPY,
  ESCALATE_NOT_PUBLISHED_COPY,
  ESCALATE_SIGNED_OUT_COPY,
} from "@/lib/dc-systems/escalate-client";
import { useProjectContext } from "@/hooks/useProjectContext";
import { DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";

export type DcSystemConfigurationOutput = DcRecommendApiResult;

/** EBATT-684: the copy shown for each failed escalation outcome. */
const ESCALATE_COPY: Record<"signed_out" | "not_published" | "failed", string> = {
  signed_out: ESCALATE_SIGNED_OUT_COPY,
  not_published: ESCALATE_NOT_PUBLISHED_COPY,
  failed: ESCALATE_FAILED_COPY,
};

export function DcSystemConfigurationCard(
  { data }: { data: DcSystemConfigurationOutput },
): React.ReactElement {
  const { cheapest, smallest, candidateCount } = data.recommendation;
  const shown: DcRecommendOptionPayload[] = [cheapest, smallest].filter((r) => r !== null);
  // OD-37: with every price withheld the options are what the buyer sees, so the
  // review status is read over the picks AND the options.
  const served = [...shown, ...(data.recommendation.options ?? [])];
  const unverified = served.some((r) => r.reviewStatus !== "verified");
  // OD-37 (EBATT-703): systems can fit with every price withheld — that is a
  // warning with the options list, never "no matching system".
  const status = candidateCount === 0 ? "fault" : cheapest === null || unverified ? "warn" : "ok";
  const badge = candidateCount === 0 ? "NO MATCHING SYSTEM"
    : cheapest === null ? "PRICE ON REQUEST"
      : unverified ? "UNVERIFIED DATA" : "CATALOG VERIFIED";

  // Guarded so the card still renders without a provider (CosmicDcSystemConfigurator.tsx idiom).
  let pcCtx: ReturnType<typeof useProjectContext> | null = null;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- intentional: try/catch lets the card render without a provider
  try { pcCtx = useProjectContext(); } catch { /* card works without provider */ }
  const activeProjectId = pcCtx?.project?.id ?? null;

  // EBATT-684 (spec §4.7): persist the escalation, then full navigation with ?projectId= (A5).
  // The chat has no configurator form, so the snapshot's input is null.
  const [escalateError, setEscalateError] = React.useState<string | null>(null);
  const handleSend = React.useCallback(
    async (rec: DcRecommendOptionPayload, choice: DcSendChoice): Promise<void> => {
      setEscalateError(null);
      const outcome = await escalateToStudio({ projectId: activeProjectId, rec, choice, result: data, form: null });
      if (outcome.ok) {
        window.location.assign(`/design-studio?projectId=${encodeURIComponent(outcome.projectId)}`);
        return;
      }
      setEscalateError(ESCALATE_COPY[outcome.reason]);
    },
    [activeProjectId, data],
  );

  return (
    <ToolCardShell toolName="configureDcSystem" status={status}>
      <div className="mb-2 flex items-center gap-2">
        <span className={`text-xs font-semibold px-2 py-0.5 rounded ${
          status === "fault" ? "bg-[--fault]/20 text-[--fault]"
            : status === "warn" ? "bg-[--warn]/20 text-[--warn]"
              : "bg-[--ok]/20 text-[--ok]"
        }`}>
          {badge}
        </span>
        <span className="text-xs text-[--ink-2]">DC Power System</span>
      </div>
      <div className="mb-2 text-xs text-[--ink-2]">
        Requires {data.requirement.optimumBatteryCapacityAh.toLocaleString("en-US", { maximumFractionDigits: 1 })} Ah
        {" · "}charger {data.requirement.optimumChargerContinuousRatingA.toLocaleString("en-US", { maximumFractionDigits: 1 })} A
      </div>
      {/* EBATT-466 Sprint 3 / ADR-017 (e), owner 2026-09-02 — STATIC, always
       *  rendered, input-independent. Qualifies the "Requires N Ah" line above;
       *  it never hides it. Referenced BY SYMBOL, never pasted (spec §4.5).
       *  No `role="note"`: Sprint 2 measured that the role belongs to EBATT-462's
       *  conditional block, whose suite asserts its absence when there is nothing
       *  to warn about. Same reasoning, same omission, across the two surfaces. */}
      <p data-testid="dc-capacity-design-aid-ai" className="mb-2 text-xs text-[--ink-2]">
        {DESIGN_AID_NOTE}
      </p>
      <DcRecommendationCards result={data} onSend={handleSend} />
      {escalateError !== null && <p role="alert" className="mt-2 text-xs text-[--fault]">{escalateError}</p>}
    </ToolCardShell>
  );
}

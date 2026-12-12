"use client";
// EBATT-238 — Atlas-backed recommendation card (spec §4.5).
// Render-time defence-in-depth: the §7 #1 hard block is re-asserted here as the
// third layer (SQL WHERE → tool/data filter → UI). Any row whose atlasStage is
// not "approved" is skipped + logged, never rendered.
import React from "react";
import { ScoreBar, scoreColor } from "@/components/shared/ScoreBar";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import {
  APPROVED_STAGE,
  type AtlasRecommendationOutput,
  type AtlasComponentName,
} from "@/lib/atlas/recommendation-types";

export type { AtlasRecommendationOutput };

const COMPONENT_LABELS: Record<AtlasComponentName, string> = {
  reference_projects: "Reference projects",
  compliance_certificates: "Compliance certs",
  manufacturer_tier: "Manufacturer tier",
  field_failure_record: "Field-failure record",
  data_freshness: "Data freshness",
  verified_user_evidence: "Verified user evidence",
};

export function AtlasRecommendationCard({ data }: { data: AtlasRecommendationOutput }): React.ReactElement {
  const { recommendations, message } = data;

  // §7 #1 hard block, UI layer: only approved manufacturers may be rendered.
  const approved = recommendations.filter((r) => {
    if (r.atlasStage === APPROVED_STAGE) return true;
    console.error(
      JSON.stringify({
        event: "atlas_recommendation_unapproved_leak",
        layer: "card",
        scoreId: r.scoreId,
        atlasStage: r.atlasStage,
      }),
    );
    return false;
  });

  if (approved.length === 0) {
    return (
      <ToolCardShell toolName="recommendAtlasManufacturer" status="idle">
        <div className="rounded-lg border border-rim-hair bg-bg-near/40 p-4">
          <p className="text-sm font-medium text-ink">No approved Atlas-backed recommendation available</p>
          <p className="mt-1 text-xs text-ink-2">{message}</p>
        </div>
      </ToolCardShell>
    );
  }

  const topScore = approved[0].scoreValue;
  const topStatus = topScore >= 70 ? "ok" : topScore >= 40 ? "warn" : "fault";

  return (
    <ToolCardShell toolName="recommendAtlasManufacturer" status={topStatus}>
      <div className="space-y-3">
        {approved.map((r) => (
          <div key={r.scoreId} className="rounded-lg border border-rim-hair bg-bg-near/40 p-3">
            <div className="flex items-center justify-between">
              <span className="font-medium text-ink">
                {r.manufacturerName}
                {r.productModel && <span className="ml-2 text-ink-2">{r.productModel}</span>}
              </span>
              <span className={`text-sm font-semibold ${scoreColor(r.scoreValue)}`}>
                {Math.round(r.scoreValue)}/100
              </span>
            </div>
            <div className="mt-1 text-xs text-ink-2">
              {r.chemistry} · approved · {r.evidence.certificateCount} cert(s) ·{" "}
              {r.evidence.referenceProjectCount} reference project(s)
            </div>
            <div className="mt-2 space-y-1">
              <ScoreBar label="Overall confidence" value={r.scoreValue} />
              {r.components.map((c) => (
                <ScoreBar
                  key={c.componentName}
                  label={COMPONENT_LABELS[c.componentName]}
                  value={Math.min(100, c.contribution)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </ToolCardShell>
  );
}

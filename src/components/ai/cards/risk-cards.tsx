"use client";

/**
 * RiskAssessmentCard — Chat card for assessDesignRisk AI tool.
 * Sections: overall level badge, risk score bar, risk table (expandable),
 * compliance status, recommendations, disclaimer.
 */
import React, { useState } from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface RiskItem {
  category: "technical" | "compliance" | "safety" | "operational";
  severity: "low" | "medium" | "high" | "critical";
  title: string;
  description: string;
  mitigation: string;
  standardReference?: string;
}

export interface ComplianceCheck {
  standard: string;
  status: "compliant" | "marginal" | "non_compliant" | "not_evaluated";
  note: string;
}

export interface RiskAssessmentOutput {
  overallRiskLevel: "low" | "medium" | "high" | "critical";
  riskScore: number;
  risks: RiskItem[];
  complianceChecks: ComplianceCheck[];
  recommendations: string[];
  disclaimer: string;
}

const RISK_LEVEL_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  low: { bg: "bg-[--ok]/15", text: "text-[--ok]", border: "border-[--ok]" },
  medium: { bg: "bg-[--warn]/15", text: "text-[--warn]", border: "border-[--warn]" },
  high: { bg: "bg-[--fault]/15", text: "text-[--fault]", border: "border-[--fault]" },
  critical: { bg: "bg-[--fault]/15", text: "text-[--fault]", border: "border-[--fault]" },
};

const COMPLIANCE_STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  compliant: { bg: "bg-[--ok]/15", text: "text-[--ok]" },
  marginal: { bg: "bg-[--warn]/15", text: "text-[--warn]" },
  non_compliant: { bg: "bg-[--fault]/15", text: "text-[--fault]" },
  not_evaluated: { bg: "bg-[--bg-near]", text: "text-[--ink-2]" },
};

const CATEGORY_COLORS: Record<string, string> = {
  technical: "text-[--rim]",
  compliance: "text-[--ink-2]",
  safety: "text-[--fault]",
  operational: "text-[--rim]",
};

export function getRiskLevelColor(level: string): { bg: string; text: string; border: string } {
  return RISK_LEVEL_COLORS[level] ?? RISK_LEVEL_COLORS.medium;
}

export function getComplianceStatusColor(status: string): { bg: string; text: string } {
  return COMPLIANCE_STATUS_COLORS[status] ?? COMPLIANCE_STATUS_COLORS.not_evaluated;
}

export function getComplianceStatusLabel(status: string): string {
  switch (status) {
    case "compliant": return "COMPLIANT";
    case "marginal": return "MARGINAL";
    case "non_compliant": return "NON-COMPLIANT";
    case "not_evaluated": return "NOT EVALUATED";
    default: return status.toUpperCase();
  }
}

export function getCategoryColor(category: string): string {
  return CATEGORY_COLORS[category] ?? "text-[--ink-2]";
}

function RiskScoreBar({ score }: { score: number }): React.ReactElement {
  const clamped = Math.min(100, Math.max(0, score));
  let color = "bg-[--ok]";
  if (clamped > 75) color = "bg-[--fault]";
  else if (clamped > 50) color = "bg-[--fault]";
  else if (clamped > 25) color = "bg-[--warn]";
  return (
    <div className="mb-1">
      <div className="flex justify-between text-sm mb-1">
        <span className="text-[--ink-2]">Risk Score</span>
        <span className="text-[--ink] font-mono font-semibold">{score}/100</span>
      </div>
      <div className="h-2.5 bg-[--bg-near] rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

export function RiskAssessmentCard({ data }: { data: RiskAssessmentOutput }): React.ReactElement {
  const [expandedRisk, setExpandedRisk] = useState<number | null>(null);
  const levelColors = getRiskLevelColor(data.overallRiskLevel);

  return (
    <ToolCardShell toolName="assessDesignRisk" status="ok">
    <div className="space-y-3">
      {/* Header with overall risk level + score */}
      <div className={`rounded-lg border ${levelColors.border} ${levelColors.bg} p-3`}>
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-sm font-semibold text-[--ink]">Design Risk Assessment</h4>
          <span className={`inline-block px-2.5 py-0.5 rounded text-xs font-bold ${levelColors.bg} ${levelColors.text} border ${levelColors.border}`}>
            {data.overallRiskLevel.toUpperCase()}
          </span>
        </div>
        <RiskScoreBar score={data.riskScore} />
      </div>

      {/* Risks table */}
      {data.risks.length > 0 && (
        <div className="rounded-lg border border-[--rim]/20 bg-[--bg-near]/50 p-3">
          <h4 className="text-sm font-semibold text-[--ink-2] mb-2">
            Identified Risks ({data.risks.length})
          </h4>
          <div className="space-y-2">
            {data.risks.map((risk, idx) => {
              const sevColors = getRiskLevelColor(risk.severity);
              const isExpanded = expandedRisk === idx;
              return (
                <div
                  key={idx}
                  className={`rounded border-l-2 p-2 cursor-pointer hover:bg-[--bg-near] transition-colors ${sevColors.border} bg-[--bg-near]/30`}
                  onClick={() => setExpandedRisk(isExpanded ? null : idx)}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`inline-block px-1.5 py-0.5 rounded text-xs font-medium ${sevColors.bg} ${sevColors.text}`}>
                      {risk.severity.toUpperCase()}
                    </span>
                    <span className={`text-xs ${getCategoryColor(risk.category)}`}>
                      {risk.category}
                    </span>
                    {risk.standardReference && (
                      <span className="text-xs text-[--ink-2] font-mono">{risk.standardReference}</span>
                    )}
                  </div>
                  <p className="text-sm text-[--ink]">{risk.title}</p>
                  {isExpanded && (
                    <div className="mt-2 space-y-1">
                      <p className="text-xs text-[--ink-2]">{risk.description}</p>
                      <div className="flex items-start gap-1 mt-1">
                        <span className="text-xs text-[--ok] font-medium shrink-0">Mitigation:</span>
                        <p className="text-xs text-[--ink-2]">{risk.mitigation}</p>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Compliance checks */}
      {data.complianceChecks.length > 0 && (
        <div className="rounded-lg border border-[--rim]/20 bg-[--bg-near]/50 p-3">
          <h4 className="text-sm font-semibold text-[--ink-2] mb-2">Compliance Status</h4>
          <div className="space-y-1.5">
            {data.complianceChecks.map((check, idx) => {
              const statusColors = getComplianceStatusColor(check.status);
              return (
                <div key={idx} className="flex items-center gap-2 text-xs">
                  <span className={`inline-block px-1.5 py-0.5 rounded font-medium shrink-0 ${statusColors.bg} ${statusColors.text}`}>
                    {getComplianceStatusLabel(check.status)}
                  </span>
                  <span className="text-[--ink-2] font-medium shrink-0">{check.standard}</span>
                  <span className="text-[--ink-2]">—</span>
                  <span className="text-[--ink-2]">{check.note}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recommendations */}
      {data.recommendations.length > 0 && (
        <div className="rounded-lg border border-[--rim]/30 bg-[--rim]/10 p-3">
          <h4 className="text-sm font-semibold text-[--rim] mb-2">Recommendations</h4>
          <ul className="space-y-1">
            {data.recommendations.map((rec, idx) => (
              <li key={idx} className="text-xs text-[--ink-2] flex items-start gap-1.5">
                <span className="text-[--rim] mt-0.5 shrink-0">•</span>
                <span>{rec}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Disclaimer */}
      <p className="text-xs text-[--ink-2] italic">{data.disclaimer}</p>
    </div>
    </ToolCardShell>
  );
}

"use client";

/**
 * ToolResultCard for validateBatteryData AI tool (EBATT-033).
 * Shows pass/fail summary, issue list with severity badges, suggested fixes.
 */
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface ValidationIssueOutput {
  ruleId: string;
  severity: "critical" | "error" | "warning" | "info";
  field?: string;
  row?: number;
  message: string;
  suggestedFix?: string;
}

export interface ValidationToolOutput {
  valid: boolean;
  summary: {
    totalRules: number;
    passed: number;
    failed: number;
    warnings: number;
  };
  issues: ValidationIssueOutput[];
  executionTimeMs: number;
  truncated?: boolean;
}

const SEVERITY_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  critical: { bg: "bg-[--fault]/15", text: "text-[--fault]", border: "border-[--fault]" },
  error: { bg: "bg-[--fault]/10", text: "text-[--fault]", border: "border-[--fault]" },
  warning: { bg: "bg-[--warn]/10", text: "text-[--warn]", border: "border-[--warn]" },
  info: { bg: "bg-[--rim]/10", text: "text-[--rim]", border: "border-[--rim]" },
};

function SeverityBadge({ severity }: { severity: string }): React.ReactElement {
  const colors = SEVERITY_COLORS[severity] ?? SEVERITY_COLORS.info;
  return (
    <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${colors.bg} ${colors.text}`}>
      {severity.toUpperCase()}
    </span>
  );
}

export function ValidationResultCard({ data }: { data: ValidationToolOutput }): React.ReactElement {
  const { valid, summary, issues, executionTimeMs, truncated } = data;

  return (
    <ToolCardShell toolName="validateBatteryData" status={valid ? "ok" : "fault"}>
    <div className={`rounded-lg border p-4 ${valid ? "border-[--ok] bg-[--ok]/10" : "border-[--fault] bg-[--fault]/10"}`}>
      <div className="flex items-center gap-2 mb-3">
        <span className={`text-lg font-semibold ${valid ? "text-[--ok]" : "text-[--fault]"}`}>
          {valid ? "Validation Passed" : "Validation Failed"}
        </span>
        <span className="text-xs text-[--ink-2]">({executionTimeMs.toFixed(1)}ms)</span>
      </div>

      {/* Summary bar */}
      <div className="flex gap-4 mb-3 text-sm">
        <span className="text-[--ok]">{summary.passed} passed</span>
        {summary.failed > 0 && (
          <span className="text-[--fault]">{summary.failed} failed</span>
        )}
        {summary.warnings > 0 && (
          <span className="text-[--warn]">{summary.warnings} warnings</span>
        )}
        <span className="text-[--ink-2]">{summary.totalRules} rules checked</span>
      </div>

      {/* Issues list */}
      {issues.length > 0 && (
        <div className="space-y-2">
          {issues.map((issue, idx) => (
            <div
              key={`${issue.ruleId}-${issue.row ?? 0}-${idx}`}
              className={`rounded border-l-2 p-2 ${SEVERITY_COLORS[issue.severity]?.border ?? "border-[--rim]/30"} bg-[--bg-near]/50`}
            >
              <div className="flex items-center gap-2 mb-1">
                <SeverityBadge severity={issue.severity} />
                <span className="text-xs text-[--ink-2] font-mono">{issue.ruleId}</span>
                {issue.row !== undefined && (
                  <span className="text-xs text-[--ink-2]">Row {issue.row}</span>
                )}
                {issue.field && (
                  <span className="text-xs text-[--ink-2]">{issue.field}</span>
                )}
              </div>
              <p className="text-sm text-[--ink-2]">{issue.message}</p>
              {issue.suggestedFix && (
                <p className="text-xs text-[--ink-2] mt-1">Fix: {issue.suggestedFix}</p>
              )}
            </div>
          ))}
          {truncated && (
            <p className="text-xs text-[--ink-2] italic">
              Showing first 20 issues. Use the validation API for the complete list.
            </p>
          )}
        </div>
      )}
    </div>
    </ToolCardShell>
  );
}

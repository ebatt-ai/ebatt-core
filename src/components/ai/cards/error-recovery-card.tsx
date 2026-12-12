"use client";

import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { Pill } from "@/components/ui/Pill";
import { ResultTable } from "@/components/ui/ResultTable";

export interface ErrorRecoveryOutput {
  error: string;
  errorTitle?: string;
  errorExplanation?: string;
  toolName?: string;
}

/** Check whether error data has enriched recovery fields. */
export function hasRecoveryInfo(data: Record<string, unknown>): boolean {
  return (
    typeof data.errorTitle === "string" ||
    typeof data.errorExplanation === "string"
  );
}

/** Build a display title from error data. */
export function getErrorTitle(data: ErrorRecoveryOutput): string {
  if (data.errorTitle) return data.errorTitle;
  if (data.toolName) return `${data.toolName} failed`;
  return "Tool error";
}

/** Determine severity based on error content. */
export function getErrorSeverity(data: ErrorRecoveryOutput): "warning" | "error" {
  const text = (data.error + (data.errorExplanation ?? "")).toLowerCase();
  if (
    text.includes("not found") ||
    text.includes("no results") ||
    text.includes("empty") ||
    text.includes("missing") ||
    text.includes("try again")
  ) {
    return "warning";
  }
  return "error";
}

export function ErrorRecoveryCard({ data }: { data: ErrorRecoveryOutput }): React.ReactElement {
  const severity = getErrorSeverity(data);
  const status = severity === "warning" ? "warn" : "fault";
  const title = getErrorTitle(data);

  return (
    <ToolCardShell toolName={data.toolName ?? "tool"} status={status} testIdPrefix="error-recovery-card">
      <div className="mb-3 flex items-center gap-2">
        <Pill status={status} label="RECOVERY" />
        <span className="font-display text-sm text-ink-bright">{title}</span>
      </div>
      {data.errorExplanation && (
        <p className="text-sm text-ink leading-relaxed">{data.errorExplanation}</p>
      )}
      {data.error && data.error !== data.errorTitle && (
        <div className={data.errorExplanation ? "mt-2" : undefined}>
          <ResultTable rows={[{ label: "RAW", value: data.error, tone: status }]} />
        </div>
      )}
    </ToolCardShell>
  );
}

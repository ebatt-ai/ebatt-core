"use client";

/**
 * WorkflowProgressCard — Chat card for runProjectWorkflow and
 * updateWorkflowProgress tools.
 * Renders a vertical step list with status icons and completion progress.
 */
import React from "react";
import { STEP_LABELS } from "@/lib/project-workflow/schemas";
import type { WorkflowStep, StepStatus } from "@/lib/project-workflow/schemas";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { ResultTable } from "@/components/ui/ResultTable";
import { StageMeter } from "@/components/ui/StageMeter";
import { Kicker } from "@/components/ui/Kicker";
import { Button } from "@/components/ui/Button";

export interface WorkflowProgressOutput {
  workflowId: string;
  workflowState: string;
  steps: Array<{
    step: string;
    status: string;
    resultSummary?: string;
    page_url?: string;
  }>;
  completionPercent: number;
  quoteRequestId?: string | null;
  navigateTo?: string | null;
  navigationLabel?: string | null;
  message: string;
}

/** Get status icon character for a step. */
export function getStepIcon(status: string): string {
  switch (status) {
    case "complete":
      return "\u2713"; // checkmark
    case "ready":
      return "\u25B6"; // play triangle — params stored, awaiting user action
    case "running":
      return "\u25CB"; // circle (spinner not possible in static render)
    case "failed":
      return "\u2717"; // X mark
    case "skipped":
      return "\u2014"; // em dash
    case "pending":
    default:
      return "\u25CB"; // circle
  }
}

/** Get status color classes for a step. */
export function getStepColorClasses(status: string): string {
  switch (status) {
    case "complete":
      return "text-green-400 border-green-500/30 bg-green-500/10";
    case "ready":
      return "text-amber-400 border-amber-500/30 bg-amber-500/10";
    case "running":
      return "text-blue-400 border-blue-500/30 bg-blue-500/10 animate-pulse";
    case "failed":
      return "text-red-400 border-red-500/30 bg-red-500/10";
    case "skipped":
      return "text-slate-500 border-slate-600/30 bg-slate-700/30";
    case "pending":
    default:
      return "text-slate-400 border-slate-600/30 bg-slate-800/30";
  }
}

/** Get overall status banner color classes. */
export function getBannerClasses(workflowState: string): string {
  switch (workflowState) {
    case "complete":
      return "border-green-500/30 bg-green-500/10";
    case "executing":
      return "border-blue-500/30 bg-blue-500/10";
    default:
      return "border-slate-700 bg-slate-800/50";
  }
}

/** Get human-readable step label, with fallback. */
export function getStepLabel(step: string): string {
  return STEP_LABELS[step as WorkflowStep] ?? step;
}

const STEP_ACTION_URLS: Record<string, string> = {
  sizing: "/tools/ieee-485-battery-sizing",
  spatial: "/room-layout",
  floor_plan: "/room-layout",
  sld: "/tools/ieee-485-battery-sizing",
  "3d": "/room-layout-3d",
};

const STEP_ACTION_LABELS: Record<string, string> = {
  sizing: "View Calculator",
  spatial: "View Layout",
  floor_plan: "Download Floor Plan",
  sld: "Download SLD",
  "3d": "View 3D",
  rfq: "View RFQ",
};

/** Get action URL for a completed step. Returns null if no URL available. */
export function getStepActionUrl(
  step: string,
  quoteRequestId?: string | null,
): string | null {
  if (step === "rfq") {
    return quoteRequestId ? `/quotes/${quoteRequestId}` : null;
  }
  return STEP_ACTION_URLS[step] ?? null;
}

/** Get action label for a step. */
export function getStepActionLabel(step: string): string {
  return STEP_ACTION_LABELS[step] ?? "View";
}

export function WorkflowProgressCard({
  data,
}: {
  data: WorkflowProgressOutput;
}): React.ReactElement {
  const { steps, completionPercent, message, workflowState, quoteRequestId } = data;
  const completed = steps.filter((s) => s.status === "complete").length;
  const shellStatus = workflowState === "complete" ? "ok" : "idle";

  const stepRows = steps.map((s, i) => ({
    label: `${i + 1}. ${getStepLabel(s.step)}`,
    value: (
      <div className="space-y-0.5">
        <span className="capitalize">{s.status}</span>
        {s.resultSummary && (
          <p className="truncate text-xs text-ink-2">{s.resultSummary}</p>
        )}
        {s.status === "ready" && s.page_url && (
          <a
            href={s.page_url}
            className="inline-block text-xs text-warn hover:opacity-80"
          >
            {getStepActionLabel(s.step)} →
          </a>
        )}
        {s.status === "complete" &&
          (() => {
            const url = getStepActionUrl(s.step, quoteRequestId);
            return url ? (
              <a
                href={url}
                className="inline-block text-xs text-rim hover:opacity-80"
              >
                {getStepActionLabel(s.step)} →
              </a>
            ) : null;
          })()}
      </div>
    ),
    tone: (s.status === "complete"
      ? "ok"
      : s.status === "failed"
        ? "fault"
        : s.status === "ready"
          ? "warn"
          : "default") as "ok" | "fault" | "warn" | "default",
  }));

  const hasFooterActions =
    (data.navigateTo && data.navigationLabel) ||
    (workflowState === "complete" && quoteRequestId);

  const footerActions = hasFooterActions ? (
    <div className="flex flex-wrap gap-2">
      {data.navigateTo && data.navigationLabel && (
        <a href={data.navigateTo}>
          <Button variant="primary" size="sm">
            {data.navigationLabel} →
          </Button>
        </a>
      )}
      {workflowState === "complete" && quoteRequestId && (
        <a href={`/quotes/${quoteRequestId}`}>
          <Button variant="secondary" size="sm">
            Submit RFQ →
          </Button>
        </a>
      )}
    </div>
  ) : undefined;

  return (
    <ToolCardShell
      toolName="runProjectWorkflow"
      status={shellStatus}
      kicker="DESIGN WORKFLOW"
      actions={footerActions}
    >
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <StageMeter
              stage={completed}
              total={steps.length}
              label="Workflow progress"
            />
          </div>
          <Kicker as="span">{completionPercent}%</Kicker>
        </div>

        <ResultTable rows={stepRows} />

        {message && (
          <p className="text-xs text-ink-2 leading-relaxed">{message}</p>
        )}
      </div>
    </ToolCardShell>
  );
}

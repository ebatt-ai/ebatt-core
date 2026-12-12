"use client";

/**
 * WorkflowProgressBar — Persistent horizontal progress bar for active workflows.
 * Rendered at the top of tool pages when ?workflow=<id> is detected.
 * Shows step icons with completion status and "Return to AI Assistant" link.
 *
 * EBATT-051 Sprint 6.
 */
import React, { useState, useEffect } from "react";
import { WorkflowStepIcon } from "./WorkflowStepIcon";
import type { StepStatus } from "@/lib/project-workflow/schemas";

export interface ProgressBarStep {
  step: string;
  status: StepStatus;
  resultSummary?: string;
}

export interface WorkflowProgressBarProps {
  /** Active workflow ID. */
  workflowId: string;
}

interface ProgressBarState {
  steps: ProgressBarStep[];
  workflowState: string;
  completedCount: number;
  totalCount: number;
  quoteRequestId?: string | null;
}

/**
 * Connector line between step icons.
 * Color reflects whether the preceding step is complete.
 */
function StepConnector({ completed }: { completed: boolean }): React.ReactElement {
  return (
    <span
      className={`hidden sm:block flex-1 h-0.5 min-w-[12px] max-w-[32px] rounded-full mx-0.5 ${
        completed ? "bg-green-500/60" : "bg-slate-700"
      }`}
    />
  );
}

export function WorkflowProgressBar({
  workflowId,
}: WorkflowProgressBarProps): React.ReactElement | null {
  const [state, setState] = useState<ProgressBarState | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;

    fetch(`/api/v1/project-workflow/${workflowId}/state?step=sizing`, {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          setError(true);
          return;
        }
        const data = await res.json();
        const result = data.result ?? data;

        // Build step list from the steps array in the response
        const steps: ProgressBarStep[] = (result.steps ?? []).map(
          (s: { step: string; status: string; resultSummary?: string }) => ({
            step: s.step,
            status: s.status as StepStatus,
            resultSummary: s.resultSummary,
          }),
        );

        const completedCount = steps.filter(
          (s) => s.status === "complete" || s.status === "skipped",
        ).length;

        setState({
          steps,
          workflowState: result.workflowState ?? "executing",
          completedCount,
          totalCount: steps.length,
          quoteRequestId: result.quoteRequestId ?? null,
        });
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [workflowId]);

  // Don't render anything while loading or on error — silent degradation
  if (!state || error) return null;

  const { steps, completedCount, totalCount, quoteRequestId } = state;
  const percent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  return (
    <div
      className="w-full border-b border-slate-700 bg-slate-900/80 backdrop-blur-sm px-4 py-2"
      role="navigation"
      aria-label="Workflow progress"
    >
      <div className="max-w-7xl mx-auto flex items-center gap-2">
        {/* Progress indicator */}
        <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap shrink-0">
          {completedCount}/{totalCount}
        </span>

        {/* Step icons with connectors */}
        <div className="flex items-center gap-1 sm:gap-0 flex-1 min-w-0 overflow-x-auto">
          {steps.map((s, i) => (
            <React.Fragment key={s.step}>
              {i > 0 && (
                <StepConnector
                  completed={
                    steps[i - 1].status === "complete" ||
                    steps[i - 1].status === "skipped"
                  }
                />
              )}
              <WorkflowStepIcon
                step={s.step}
                status={s.status}
                workflowId={workflowId}
                quoteRequestId={quoteRequestId}
                compact
              />
            </React.Fragment>
          ))}
        </div>

        {/* Progress bar (desktop only) */}
        <div className="hidden md:block w-20 h-1.5 rounded-full bg-slate-700 overflow-hidden shrink-0">
          <div
            className="h-full rounded-full bg-green-500 transition-all duration-500"
            style={{ width: `${percent}%` }}
          />
        </div>

        {/* Return to AI Assistant link */}
        <a
          href={`/ai-assistant?workflow=${workflowId}`}
          className="text-[11px] text-cyan-400 hover:text-cyan-300 whitespace-nowrap shrink-0 transition-colors"
        >
          <span className="hidden sm:inline">Return to AI Assistant</span>
          <span className="sm:hidden">AI</span>
          <span className="ml-0.5">&rarr;</span>
        </a>
      </div>
    </div>
  );
}

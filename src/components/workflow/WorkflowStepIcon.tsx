"use client";

/**
 * WorkflowStepIcon — Individual step icon for the WorkflowProgressBar.
 * Renders status-appropriate icon with optional link for completed steps.
 *
 * EBATT-051 Sprint 6.
 */
import React from "react";
import {
  getStepActionUrl,
  getStepLabel,
} from "@/components/ai/cards/workflow-progress-cards";
import type { StepStatus } from "@/lib/project-workflow/schemas";

export interface WorkflowStepIconProps {
  /** Step identifier (e.g., 'sizing', 'spatial'). */
  step: string;
  /** Current status of this step. */
  status: StepStatus;
  /** Workflow ID for building navigation URLs. */
  workflowId: string;
  /** Quote request ID (needed for RFQ step URL). */
  quoteRequestId?: string | null;
  /** Compact mode — hide label, show icon only. */
  compact?: boolean;
}

/** Status-to-icon mapping. */
function getIcon(status: StepStatus): string {
  switch (status) {
    case "complete":
      return "\u2713";
    case "ready":
    case "running":
      return "\u25CF";
    case "failed":
      return "\u2717";
    case "skipped":
      return "\u2014";
    case "pending":
    default:
      return "\u25CB";
  }
}

/** Status-to-color mapping for the icon circle. */
function getIconClasses(status: StepStatus): string {
  switch (status) {
    case "complete":
      return "bg-green-500 text-white border-green-600";
    case "ready":
      return "bg-amber-500 text-white border-amber-600";
    case "running":
      return "bg-cyan-500 text-white border-cyan-600 animate-pulse";
    case "failed":
      return "bg-red-500 text-white border-red-600";
    case "skipped":
      return "bg-slate-600 text-slate-400 border-slate-500";
    case "pending":
    default:
      return "bg-slate-700 text-slate-500 border-slate-600";
  }
}

/** Status-to-color for label text. */
function getLabelColor(status: StepStatus): string {
  switch (status) {
    case "complete":
      return "text-slate-200";
    case "ready":
      return "text-amber-300";
    case "running":
      return "text-cyan-300";
    default:
      return "text-slate-500";
  }
}

export function WorkflowStepIcon({
  step,
  status,
  workflowId,
  quoteRequestId,
  compact = false,
}: WorkflowStepIconProps): React.ReactElement {
  const label = getStepLabel(step);
  const icon = getIcon(status);
  const iconClasses = getIconClasses(status);
  const isClickable = status === "complete" || status === "ready";
  const url = isClickable ? getStepActionUrl(step, quoteRequestId) : null;
  const href = url ? `${url}?workflow=${workflowId}` : undefined;

  const iconEl = (
    <span
      className={`inline-flex items-center justify-center w-6 h-6 rounded-full border text-xs font-bold shrink-0 ${iconClasses}`}
      title={`${label}: ${status}`}
    >
      {icon}
    </span>
  );

  const content = (
    <span className="inline-flex flex-col items-center gap-0.5">
      {iconEl}
      {!compact && (
        <span className={`text-[10px] leading-tight text-center max-w-[72px] truncate ${getLabelColor(status)}`}>
          {label}
        </span>
      )}
    </span>
  );

  if (href) {
    return (
      <a
        href={href}
        className="inline-flex flex-col items-center hover:opacity-80 transition-opacity"
        title={`Go to ${label}`}
      >
        {iconEl}
        {!compact && (
          <span className={`text-[10px] leading-tight text-center max-w-[72px] truncate ${getLabelColor(status)}`}>
            {label}
          </span>
        )}
      </a>
    );
  }

  return content;
}

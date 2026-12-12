"use client";

import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { IEEE485_ACCURACY_NOTICE } from "@/lib/calculations/shared/constants-public";

/** Workflow project creation result from initiateBatteryDesign. */
export interface WorkflowStartedOutput {
  projectId: string;
  workflowId: string;
  name: string;
  applicationType: string;
  systemVoltage: number | string;
  currentPhase: string;
  status: string;
  message: string;
}

/** Phase completion result from submitLoadProfile, runIEEE485Calculation, etc. */
export interface PhaseCompletedOutput {
  phase: string;
  status: string;
  message: string;
  requiresApproval?: boolean;
  [key: string]: unknown;
}

/** Approval request result from requestPhaseApproval. */
export interface ApprovalRequestedOutput {
  phase: string;
  status: string;
  message: string;
  comments?: string;
}

/** Phase display name mapping. */
export function phaseDisplayName(phase: string): string {
  switch (phase) {
    case "load-profile": return "Load Profile";
    case "ieee485-calc": return "IEEE 485 Sizing";
    case "battery-select": return "Battery Selection";
    case "spatial-layout": return "Spatial Layout";
    case "ventilation": return "Ventilation";
    case "documentation": return "Documentation";
    default: return phase;
  }
}

export function WorkflowStartedCard({ data }: { data: WorkflowStartedOutput }): React.ReactElement {
  return (
    <ToolCardShell toolName="initiateBatteryDesign" status="ok">
    <div className="my-2 rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-3">
      <div className="mb-2 text-sm font-medium text-[--ok]">Project Created</div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <div className="text-[--ok]/70">Name</div>
        <div className="font-medium text-[--ink-bright]">{data.name}</div>
        <div className="text-[--ok]/70">Application</div>
        <div className="text-[--ink]">{data.applicationType}</div>
        <div className="text-[--ok]/70">System Voltage</div>
        <div className="text-[--ink]">{data.systemVoltage}V</div>
        <div className="text-[--ok]/70">Next Phase</div>
        <div className="text-[--ink]">{phaseDisplayName(data.currentPhase)}</div>
      </div>
      <div className="mt-2 text-xs text-[--ok]/70">{data.message}</div>
    </div>
    </ToolCardShell>
  );
}

export function PhaseCompletedCard({ data }: { data: PhaseCompletedOutput }): React.ReactElement {
  // Same predicate that decides whether the capacity row is pushed below.
  // PhaseCompletedCard also serves load-profile, battery-select, spatial-layout
  // and ventilation phases; those carry no IEEE 485 figure and must not display
  // a sizing caveat.
  const showsIeee485Capacity = data.requiredCellCapacity !== undefined;

  const details: Array<[string, string]> = [];
  if (data.totalPowerW !== undefined) details.push(["Total Power", `${data.totalPowerW}W`]);
  if (showsIeee485Capacity) details.push(["Required Capacity", `${data.requiredCellCapacity}Ah`]);
  if (data.cellsInSeries !== undefined) details.push(["Cells in Series", String(data.cellsInSeries)]);
  if (data.recommendation !== undefined && data.recommendation !== null) {
    const rec = data.recommendation as Record<string, unknown>;
    if (rec.model) details.push(["Recommended", String(rec.model)]);
    if (rec.compositeScore !== undefined) details.push(["Score", String(Math.round(Number(rec.compositeScore)))]);
  }
  if (data.bestLayout !== undefined && data.bestLayout !== null) {
    const layout = data.bestLayout as Record<string, unknown>;
    if (layout.arrangement) details.push(["Arrangement", String(layout.arrangement)]);
    if (layout.rackCount !== undefined) details.push(["Racks", String(layout.rackCount)]);
  }
  if (data.ventilationFlow !== undefined) {
    const flow = data.ventilationFlow as Record<string, unknown>;
    if (flow.m3PerHour !== undefined) details.push(["Ventilation", `${flow.m3PerHour} m³/h`]);
  }

  return (
    <ToolCardShell toolName={data.phase} status={data.requiresApproval ? "warn" : "ok"}>
    <div className={`my-2 rounded-lg border ${data.requiresApproval ? "border-[--warn]/30 bg-[--warn]/10" : "border-[--ok]/30 bg-[--ok]/10"} p-3`}>
      <div className="mb-1 flex items-center justify-between">
        <span className={`text-sm font-medium ${data.requiresApproval ? "text-[--warn]" : "text-[--rim]"}`}>{phaseDisplayName(data.phase)}</span>
        {data.requiresApproval && (
          <span className="rounded-full border border-[--warn]/40 bg-[--warn]/20 px-2 py-0.5 text-xs text-[--warn]">
            Needs Approval
          </span>
        )}
      </div>
      {/* Accuracy notice — gated on the IEEE 485 capacity figure actually being
          present, so it never leaks onto the unrelated phase cards this same
          component serves. Copy comes from IEEE485_ACCURACY_NOTICE so it cannot
          drift from the calculator page and the PDF report. Issues #697, #700. */}
      {showsIeee485Capacity && (
        <div
          role="alert"
          data-testid="ieee485-accuracy-notice-phase-card"
          className="mb-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2"
        >
          <p className="text-xs font-semibold text-amber-300">
            {IEEE485_ACCURACY_NOTICE.heading}
          </p>
          <p className="mt-1 text-xs text-amber-200/90">
            {IEEE485_ACCURACY_NOTICE.body}
          </p>
        </div>
      )}
      {details.length > 0 && (
        <div className="mb-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          {details.map(([label, value]) => (
            <React.Fragment key={label}>
              <div className="text-[--ink-2]">{label}</div>
              <div className="text-[--ink]">{value}</div>
            </React.Fragment>
          ))}
        </div>
      )}
      <div className="text-xs text-[--ink-2]">{data.message}</div>
    </div>
    </ToolCardShell>
  );
}

export function ApprovalRequestedCard({ data }: { data: ApprovalRequestedOutput }): React.ReactElement {
  return (
    <ToolCardShell toolName="requestPhaseApproval" status="warn">
    <div className="my-2 rounded-lg border border-[--warn]/30 bg-[--warn]/10 p-3">
      <div className="mb-1 flex items-center gap-2">
        <span className="text-sm font-medium text-[--warn]">Approval Requested</span>
        <span className="rounded-full border border-[--warn]/40 bg-[--warn]/20 px-2 py-0.5 text-xs text-[--warn]">
          {phaseDisplayName(data.phase)}
        </span>
      </div>
      {data.comments && (
        <div className="mt-1 text-xs text-[--ink]">{data.comments}</div>
      )}
      <div className="mt-2 text-xs text-[--warn]/70">{data.message}</div>
    </div>
    </ToolCardShell>
  );
}

/** Quote request creation result from generateQuoteRequest. */
export interface GenerateQuoteRequestOutput {
  quote: {
    id: string;
    title: string;
    sourceType: string;
    chemistry: string | null;
    systemVoltage: number | null;
    minCapacityAh: number | null;
    quantity: number;
    cellsPerString: number | null;
    urgency: string;
    deliveryRegion: string | null;
    status: string;
    createdAt: number;
  };
  message: string;
}

/** Source type display labels. */
function sourceTypeLabel(sourceType: string): string {
  switch (sourceType) {
    case "ieee485_calculator": return "IEEE 485";
    case "h2_venting_calculator": return "H2 Venting";
    case "ai_design": return "AI Design";
    case "manual": return "Manual";
    default: return sourceType;
  }
}

export function GenerateQuoteRequestCard({ data }: { data: GenerateQuoteRequestOutput }): React.ReactElement {
  const q = data.quote;
  return (
    <ToolCardShell toolName="generateQuoteRequest" status="ok">
    <div className="my-2 rounded-lg border border-[--rim]/30 bg-[--rim]/10 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium text-[--rim]">Quote Request Created</span>
        <div className="flex gap-1.5">
          <span className="rounded-full border border-[--rim]/40 bg-[--rim]/20 px-2 py-0.5 text-xs text-[--rim]">
            {sourceTypeLabel(q.sourceType)}
          </span>
          <span className="rounded-full border border-[--ink-2]/40 bg-[--ink-2]/20 px-2 py-0.5 text-xs text-[--ink]">
            {q.status}
          </span>
        </div>
      </div>
      <div className="mb-2 text-xs font-medium text-[--ink-bright]">{q.title}</div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {q.chemistry && (
          <>
            <div className="text-[--rim]/70">Chemistry</div>
            <div className="text-[--ink]">{q.chemistry}</div>
          </>
        )}
        {q.systemVoltage && (
          <>
            <div className="text-[--rim]/70">System Voltage</div>
            <div className="text-[--ink]">{q.systemVoltage}V</div>
          </>
        )}
        {q.minCapacityAh && (
          <>
            <div className="text-[--rim]/70">Capacity</div>
            <div className="text-[--ink]">{q.minCapacityAh}Ah</div>
          </>
        )}
        {q.cellsPerString && (
          <>
            <div className="text-[--rim]/70">Cells/String</div>
            <div className="text-[--ink]">{q.cellsPerString}</div>
          </>
        )}
        <div className="text-[--rim]/70">Quantity</div>
        <div className="text-[--ink]">{q.quantity}</div>
        <div className="text-[--rim]/70">Urgency</div>
        <div className="text-[--ink] capitalize">{q.urgency}</div>
        {q.deliveryRegion && (
          <>
            <div className="text-[--rim]/70">Region</div>
            <div className="text-[--ink] capitalize">{q.deliveryRegion.replace(/_/g, " ")}</div>
          </>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between">
        <span className="text-xs text-[--rim]/70">{data.message}</span>
        <a
          href={`/quotes/${q.id}`}
          className="text-xs text-[--rim] underline hover:text-[--rim]"
        >
          View Quote
        </a>
      </div>
    </div>
    </ToolCardShell>
  );
}

export function WorkflowCompleteCard({ data }: { data: PhaseCompletedOutput }): React.ReactElement {
  return (
    <ToolCardShell toolName="generateDeliverables" status="ok">
    <div className="my-2 rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-3">
      <div className="mb-2 text-sm font-medium text-[--ok]">Design Complete</div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {data.generatedAt !== undefined && (
          <>
            <div className="text-[--ok]/70">Generated</div>
            <div className="text-[--ink]">{String(data.generatedAt)}</div>
          </>
        )}
        {Array.isArray(data.phasesIncluded) && (
          <>
            <div className="text-[--ok]/70">Phases</div>
            <div className="text-[--ink]">{(data.phasesIncluded as string[]).map(phaseDisplayName).join(", ")}</div>
          </>
        )}
        {data.complianceNoteCount !== undefined && (
          <>
            <div className="text-[--ok]/70">Compliance Notes</div>
            <div className="text-[--ink]">{String(data.complianceNoteCount)}</div>
          </>
        )}
        {data.warningCount !== undefined && Number(data.warningCount) > 0 && (
          <>
            <div className="text-[--ok]/70">Warnings</div>
            <div className="text-[--warn]">{String(data.warningCount)}</div>
          </>
        )}
      </div>
      <div className="mt-2 text-xs text-[--ok]/70">{data.message}</div>
    </div>
    </ToolCardShell>
  );
}

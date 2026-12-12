"use client";

/**
 * ProjectExtractionCard — Chat card for interpretProjectDocument AI tool.
 * Displays extracted parameters grouped by category, gap highlights, confidence badge.
 * Interactive: conflict resolution, upload another, confirm & save to project (EBATT-535).
 */
import React, { useState, useCallback } from "react";
import { useChatAction } from "../ChatActionContext";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import {
  type FieldSourceInfo,
  type ConflictInfo,
  type GapAnalysisInfo,
  PROJECT_TYPE_LABELS,
  getConfidenceColor,
  STATUS_COLORS,
  ELECTRICAL_FIELDS,
  SPATIAL_FIELDS,
  ENVIRONMENTAL_FIELDS,
  COMPLIANCE_FIELDS,
  PREFERENCE_FIELDS,
  FieldGroup,
  LoadsSection,
  ConflictSection,
  CompletenessBar,
} from "./project-document-fields";
import { LoadStepsPreviewSection } from "./LoadStepsPreviewSection";
import type { FieldEvidence } from "@/lib/project-documents/page-text/quote-locator";
import { LoadStepsApplySection } from "./LoadStepsApplySection";
import { RequirementsConfirmSection } from "./RequirementsConfirmSection";
import type { ParseLoadResult } from "@/lib/project-documents/load-bridge";

export interface ProjectExtractionOutput {
  uploadId: string;
  filename: string;
  fileType?: string;
  status: string;
  projectType?: string | null;
  confidence?: number | null;
  params?: Record<string, unknown>;
  gaps?: string[];
  gapCount: number;
  hasGaps: boolean;
  // Multi-document merge fields (Sprint 2)
  merged?: boolean;
  mergedParams?: Record<string, unknown>;
  sourceMap?: Record<string, FieldSourceInfo>;
  conflicts?: ConflictInfo[];
  projectTypes?: string[];
  gapAnalysis?: GapAnalysisInfo;
  // Parsed load-steps preview (EBATT-249 Sprint 3 tool block; read-only here)
  loadSteps?: ParseLoadResult;
  /** Per-field page/quote evidence; absent on the merged path and when the read failed. */
  evidence?: Record<string, FieldEvidence>;
}

export interface ProjectDocumentListOutput {
  documents: Array<{
    uploadId: string;
    filename: string;
    fileType: string;
    status: string;
    projectType: string | null;
    confidence: number | null;
    createdAt: number;
  }>;
  total: number;
}

export function ProjectExtractionCard({ data }: { data: ProjectExtractionOutput }): React.ReactElement {
  const isMerged = data.merged === true;
  const params = isMerged ? (data.mergedParams ?? {}) : (data.params ?? {});
  const gaps = data.gaps ?? [];
  const confidence = data.confidence ?? 0;
  const confColors = getConfidenceColor(confidence);
  const statusColor = STATUS_COLORS[data.status] ?? STATUS_COLORS.pending;
  const projectTypes = data.projectTypes ?? (data.projectType ? [data.projectType] : []);
  const conflicts = data.conflicts ?? [];

  const chatAction = useChatAction();
  const [submitted, setSubmitted] = useState(false);
  const [resolutions, setResolutions] = useState<Record<string, number>>({});

  const handleResolveConflict = useCallback((field: string, sourceIndex: number): void => {
    if (submitted) return;
    setResolutions((prev) => ({ ...prev, [field]: sourceIndex }));
  }, [submitted]);

  const handleUploadAnother = useCallback((): void => {
    if (submitted || !chatAction) return;
    setSubmitted(true);
    chatAction.sendMessage("I want to upload another project document for analysis.");
  }, [submitted, chatAction]);

  const canStartWorkflow = data.gapAnalysis?.canStartWorkflow ?? false;

  return (
    <ToolCardShell toolName="extractProject" status="ok">
    <div className="space-y-3">
      {/* Header */}
      <div className={`rounded-lg border ${isMerged ? "border-[--rim]" : confColors.border} ${isMerged ? "bg-[--rim]/10" : confColors.bg} p-3`}>
        <div className="flex items-center justify-between mb-2">
          <div>
            <h4 className="text-sm font-semibold text-[--ink]">
              {isMerged ? "Merged Document Analysis" : "Project Document Analysis"}
            </h4>
            <p className="text-xs text-[--ink-2] font-mono mt-0.5">{data.filename}</p>
          </div>
          <div className="flex items-center gap-2">
            {isMerged && (
              <span className="inline-block px-2 py-0.5 rounded text-xs font-medium bg-[--rim]/20 text-[--rim]">
                MERGED
              </span>
            )}
            <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${statusColor.bg} ${statusColor.text}`}>
              {data.status.toUpperCase()}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-[--ink-2]">Type:</span>
            <span className="text-xs text-[--ink] font-medium">
              {projectTypes.length > 0
                ? projectTypes.map((t) => PROJECT_TYPE_LABELS[t] ?? t).join(", ")
                : "Unknown"}
            </span>
          </div>
          {!isMerged && (
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[--ink-2]">Confidence:</span>
              <span className={`text-xs font-mono font-semibold ${confColors.text}`}>
                {(confidence * 100).toFixed(0)}%
              </span>
            </div>
          )}
          {data.hasGaps && (
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[--warn]">{data.gapCount} gap{data.gapCount !== 1 ? "s" : ""}</span>
            </div>
          )}
        </div>
        {/* Completeness bar */}
        {data.gapAnalysis && (
          <div className="mt-2">
            <CompletenessBar gapAnalysis={data.gapAnalysis} />
          </div>
        )}
      </div>

      {/* Conflicts with resolution UI */}
      {isMerged && conflicts.length > 0 && (
        <ConflictSection
          conflicts={conflicts}
          resolutions={resolutions}
          onResolve={handleResolveConflict}
          disabled={submitted}
        />
      )}

      {/* Parameter groups */}
      <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3 space-y-3">
        <FieldGroup title="Electrical" fields={ELECTRICAL_FIELDS} params={params} gaps={gaps} sourceMap={isMerged ? data.sourceMap : undefined} evidence={data.evidence} />
        <LoadsSection loads={params.loads} loadSummary={params.loadSummary} />
        <LoadStepsPreviewSection loadSteps={data.loadSteps} />
        <LoadStepsApplySection loadSteps={data.loadSteps} />
        <FieldGroup title="Spatial" fields={SPATIAL_FIELDS} params={params} gaps={gaps} sourceMap={isMerged ? data.sourceMap : undefined} evidence={data.evidence} />
        <FieldGroup title="Environmental" fields={ENVIRONMENTAL_FIELDS} params={params} gaps={gaps} sourceMap={isMerged ? data.sourceMap : undefined} evidence={data.evidence} />
        <FieldGroup title="Compliance" fields={COMPLIANCE_FIELDS} params={params} gaps={gaps} sourceMap={isMerged ? data.sourceMap : undefined} evidence={data.evidence} />
        <FieldGroup title="Battery Preferences" fields={PREFERENCE_FIELDS} params={params} gaps={gaps} sourceMap={isMerged ? data.sourceMap : undefined} evidence={data.evidence} />
      </div>

      {/* Gap summary */}
      {data.hasGaps && (
        <div className="rounded-lg border border-[--warn]/30 bg-[--warn]/10 p-3">
          <h4 className="text-sm font-semibold text-[--warn] mb-1">Missing Parameters</h4>
          {data.gapAnalysis ? (
            <div className="space-y-1">
              {data.gapAnalysis.criticalGaps.length > 0 && (
                <p className="text-xs text-[--fault]">
                  {data.gapAnalysis.criticalGaps.length} critical: {data.gapAnalysis.criticalGaps.map((g) => g.description).join(", ")}
                </p>
              )}
              {data.gapAnalysis.optionalGaps.length > 0 && (
                <p className="text-xs text-[--ink-2]">
                  {data.gapAnalysis.optionalGaps.length} optional: {data.gapAnalysis.optionalGaps.map((g) => g.description).join(", ")}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-[--ink-2]">
              {data.gapCount} critical field{data.gapCount !== 1 ? "s" : ""} could not be extracted.
              Consider providing these values manually or uploading a more detailed document.
            </p>
          )}
        </div>
      )}

      {/* Action buttons */}
      {chatAction && (
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleUploadAnother}
            disabled={submitted}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              submitted
                ? "bg-[--ink-2]/20 text-[--ink-2]/50 border border-[--ink-2]/30 cursor-not-allowed opacity-60"
                : "bg-[--bg-near] text-[--ink-2] border border-[--ink-2]/30 hover:border-[--rim]/50 hover:bg-[--ink-2]/10 cursor-pointer"
            }`}
          >
            Upload Another Document
          </button>
          <RequirementsConfirmSection
            extraction={{
              params,
              uploadId: data.uploadId,
              sourceMap: isMerged ? data.sourceMap : undefined,
              conflicts,
              resolutions,
            }}
            canConfirm={canStartWorkflow}
            disabled={submitted}
            onSaved={() => setSubmitted(true)}
          />
        </div>
      )}

      {submitted && (
        <p className="text-[10px] text-[--ink-2]">Action selected.</p>
      )}
    </div>
    </ToolCardShell>
  );
}

export function ProjectDocumentListCard({ data }: { data: ProjectDocumentListOutput }): React.ReactElement {
  if (data.documents.length === 0) {
    return (
      <ToolCardShell toolName="listProjectDocuments" status="ok">
        <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3">
          <p className="text-sm text-[--ink-2]">No project documents uploaded yet.</p>
        </div>
      </ToolCardShell>
    );
  }

  return (
    <ToolCardShell toolName="listProjectDocuments" status="ok">
    <div className="space-y-2">
      <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3">
        <h4 className="text-sm font-semibold text-[--ink] mb-2">
          Project Documents ({data.total})
        </h4>
        <div className="space-y-1.5">
          {data.documents.map((doc) => {
            const statusColor = STATUS_COLORS[doc.status] ?? STATUS_COLORS.pending;
            return (
              <div key={doc.uploadId} className="flex items-center justify-between text-xs bg-[--bg-near] rounded px-2 py-1.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[--ink] font-medium truncate max-w-[180px]">{doc.filename}</span>
                  <span className="text-[--ink-2] uppercase shrink-0">{doc.fileType}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {doc.projectType && (
                    <span className="text-[--ink-2]">
                      {PROJECT_TYPE_LABELS[doc.projectType] ?? doc.projectType}
                    </span>
                  )}
                  <span className={`inline-block px-1.5 py-0.5 rounded font-medium ${statusColor.bg} ${statusColor.text}`}>
                    {doc.status.toUpperCase()}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
    </ToolCardShell>
  );
}

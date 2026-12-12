"use client";

/**
 * ProjectTemplateCard — Chat card for suggestProjectTemplate AI tool.
 * Displays template defaults grouped by category with editable confirmation.
 * Interactive: "Use This Template" and "Choose Different Template" actions.
 */
import React, { useState, useCallback } from "react";
import { useChatAction } from "../ChatActionContext";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import {
  PROJECT_TYPE_LABELS,
  ELECTRICAL_FIELDS,
  SPATIAL_FIELDS,
  ENVIRONMENTAL_FIELDS,
  COMPLIANCE_FIELDS,
  PREFERENCE_FIELDS,
  FieldGroup,
  LoadsSection,
} from "./project-document-fields";

/** Template summary for the picker. */
interface TemplateSummary {
  templateType: string;
  templateName: string;
  description: string;
  recommendedFor: string;
}

export interface ProjectTemplateOutput {
  templateType: string;
  templateName: string;
  description: string;
  recommendedFor: string;
  defaults: Record<string, unknown>;
  editableFields: string[];
  detectedFromDescription: boolean;
  allTemplates: TemplateSummary[];
}

/** Build the confirmation message with template params. */
function buildTemplateConfirmMessage(params: Record<string, unknown>): string {
  const json = JSON.stringify(params, null, 2);
  return `I want to use this template. Please start a project workflow with these parameters:\n\`\`\`json\n${json}\n\`\`\``;
}

export function ProjectTemplateCard({ data }: { data: ProjectTemplateOutput }): React.ReactElement {
  const chatAction = useChatAction();
  const [submitted, setSubmitted] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  const handleUseTemplate = useCallback((): void => {
    if (submitted || !chatAction) return;
    setSubmitted(true);
    chatAction.sendMessage(buildTemplateConfirmMessage(data.defaults));
  }, [submitted, chatAction, data.defaults]);

  const handleChooseDifferent = useCallback((): void => {
    if (submitted) return;
    setShowPicker(true);
  }, [submitted]);

  const handlePickTemplate = useCallback(
    (templateType: string): void => {
      if (submitted || !chatAction) return;
      setSubmitted(true);
      chatAction.sendMessage(
        `I'd like to use the ${PROJECT_TYPE_LABELS[templateType] ?? templateType} template instead.`,
      );
    },
    [submitted, chatAction],
  );

  const typeLabel = PROJECT_TYPE_LABELS[data.templateType] ?? data.templateType;
  const params = data.defaults;

  return (
    <ToolCardShell toolName="projectTemplate" status="ok">
    <div className="space-y-3">
      {/* Header */}
      <div className="rounded-lg border border-[--rim] bg-[--rim]/10 p-3">
        <div className="flex items-center justify-between mb-2">
          <div>
            <h4 className="text-sm font-semibold text-[--ink]">{data.templateName}</h4>
            <p className="text-xs text-[--ink-2] mt-0.5">{data.description}</p>
          </div>
          <span className="inline-block px-2 py-0.5 rounded text-xs font-medium bg-[--rim]/20 text-[--rim]">
            TEMPLATE
          </span>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-[--ink-2]">Type:</span>
            <span className="text-xs text-[--ink] font-medium">{typeLabel}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-[--ink-2]">For:</span>
            <span className="text-xs text-[--ink-2]">{data.recommendedFor}</span>
          </div>
        </div>
        {data.detectedFromDescription && (
          <p className="text-[10px] text-[--ink-2] mt-1.5">
            Auto-detected from your description. Choose a different template below if needed.
          </p>
        )}
      </div>

      {/* Parameter groups — reusing shared field components */}
      <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3 space-y-3">
        <FieldGroup title="Electrical" fields={ELECTRICAL_FIELDS} params={params} gaps={[]} />
        <LoadsSection loads={params.loads} loadSummary={params.loadSummary} />
        <FieldGroup title="Spatial" fields={SPATIAL_FIELDS} params={params} gaps={[]} />
        <FieldGroup title="Environmental" fields={ENVIRONMENTAL_FIELDS} params={params} gaps={[]} />
        <FieldGroup title="Compliance" fields={COMPLIANCE_FIELDS} params={params} gaps={[]} />
        <FieldGroup title="Battery Preferences" fields={PREFERENCE_FIELDS} params={params} gaps={[]} />
      </div>

      {/* Disclaimer */}
      <p className="text-[10px] text-[--ink-2]">
        Defaults based on common industry practice. Verify for your jurisdiction before confirming.
      </p>

      {/* Template picker (shown when "Choose Different" clicked) */}
      {showPicker && !submitted && (
        <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3">
          <h5 className="text-xs font-semibold text-[--ink-2] mb-2">Available Templates</h5>
          <div className="space-y-1.5">
            {data.allTemplates
              .filter((t) => t.templateType !== data.templateType)
              .map((t) => (
                <button
                  key={t.templateType}
                  onClick={() => handlePickTemplate(t.templateType)}
                  className="w-full text-left px-3 py-2 rounded-lg bg-[--bg-near] hover:bg-[--ink-2]/10 border border-[--ink-2]/30 hover:border-[--rim]/50 transition-colors cursor-pointer"
                >
                  <span className="text-xs font-medium text-[--ink]">{t.templateName}</span>
                  <span className="block text-[10px] text-[--ink-2] mt-0.5">{t.recommendedFor}</span>
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Action buttons */}
      {chatAction && (
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleUseTemplate}
            disabled={submitted}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              submitted
                ? "bg-[--ink-2]/20 text-[--ink-2]/50 border border-[--ink-2]/30 cursor-not-allowed opacity-60"
                : "bg-[--rim] text-white border border-[--rim] hover:bg-[--rim]/80 cursor-pointer"
            }`}
          >
            Use This Template
          </button>
          {!showPicker && (
            <button
              onClick={handleChooseDifferent}
              disabled={submitted}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                submitted
                  ? "bg-[--ink-2]/20 text-[--ink-2]/50 border border-[--ink-2]/30 cursor-not-allowed opacity-60"
                  : "bg-[--bg-near] text-[--ink-2] border border-[--ink-2]/30 hover:border-[--rim]/50 hover:bg-[--ink-2]/10 cursor-pointer"
              }`}
            >
              Choose Different Template
            </button>
          )}
        </div>
      )}

      {submitted && (
        <p className="text-[10px] text-[--ink-2]">Template selected.</p>
      )}
    </div>
    </ToolCardShell>
  );
}

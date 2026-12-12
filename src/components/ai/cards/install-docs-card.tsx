"use client";

/**
 * InstallDocsCard — Chat card for `generateInstallationDocs` AI tool.
 *
 * Renders a chemistry badge, a metadata grid (sections + maintenance tasks),
 * the summary line, and — when the caller has an active project AND the
 * tool signalled `shouldSuggestSave !== false` — a "Save to Project" button
 * that delegates to `useSaveAiDeliverable`.
 *
 * EBATT-226 Sprint 4: Save flow now emits the production
 * `<InstallationChecklist/>` template (when `targetDocType='INSTALL'`) or
 * `<MaintenanceSchedule/>` template (when `targetDocType='MAINT'`) instead
 * of the inline placeholder. Content is sourced from
 * `getInstallationContent` / `getMaintenanceContent` keyed on chemistry; the
 * card's available metadata feeds a minimal InstallationContext (workflow
 * fields the card lacks default to 0 — the templates render real chemistry-
 * specific checklists either way).
 */
import React, { useCallback, useState } from "react";
import { useSaveAiDeliverable } from "@/hooks/useSaveAiDeliverable";
import { useChatAction } from "@/components/ai/ChatActionContext";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import type { DocType } from "@/lib/doc-register/types";
import InstallationChecklist from "@/components/tools/InstallationChecklist";
import MaintenanceSchedule from "@/components/tools/MaintenanceSchedule";
import {
  getInstallationContent,
  getMaintenanceContent,
  type InstallationContext,
} from "@/lib/deliverables/installation-content";
import type { SharedReportMetadata } from "@/lib/reports/types";
import {
  fetchBatteryReviewStatus,
  type BatteryReviewState,
} from "@/lib/batteries/review-caveat";

/** Return shape of `generateInstallationDocs` (src/lib/ai/tools/deliverable-tools.ts). */
export interface InstallationDocsOutput {
  /** EBATT-552: the project the documents were built from. Absent on outputs persisted before it. */
  projectId?: string;
  /** Legacy: present only on outputs persisted before EBATT-552. */
  workflowId?: string;
  /** EBATT-719: catalogue battery id the tool used; absent on outputs persisted before this sprint. */
  batteryId?: string | null;
  chemistry: string;
  chemistryName: string;
  batteryModel: string;
  documentsReady: string[];
  installationSections: number;
  maintenanceTasks: number;
  shouldSuggestSave?: boolean;
  targetDocType?: DocType;
  summary: string;
}

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; docNumber: string; revisionLetter: string }
  | { kind: "error"; message: string };

function buildContext(data: InstallationDocsOutput): InstallationContext {
  return {
    batteryModel: data.batteryModel,
    chemistry: data.chemistry,
    chemistryName: data.chemistryName,
    quantity: 0,
    systemVoltage: 0,
    capacity: 0,
    cellsInSeries: 0,
  };
}

function buildProjectSummary(
  data: InstallationDocsOutput,
  batteryReviewStatus: BatteryReviewState | null,
): {
  batteryModel: string;
  chemistry: string;
  quantity: number;
  systemVoltage: number;
  capacity: number;
  batteryReviewStatus: BatteryReviewState | null;
} {
  return {
    batteryModel: data.batteryModel,
    chemistry: data.chemistryName,
    quantity: 0,
    systemVoltage: 0,
    capacity: 0,
    batteryReviewStatus,
  };
}

function buildMetadata(targetDocType: DocType): SharedReportMetadata {
  const isMaint = targetDocType === "MAINT";
  return {
    title: isMaint ? "Maintenance Schedule" : "Installation Checklist",
    reportType: isMaint ? "maintenance_schedule" : "installation_checklist",
    generatedAt: new Date().toISOString(),
    reportId: `${isMaint ? "maint" : "install"}-${Date.now()}`,
  };
}

export function InstallDocsCard({
  data,
}: {
  data: InstallationDocsOutput;
}): React.ReactElement {
  const { saveDeliverable } = useSaveAiDeliverable();
  const action = useChatAction();
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  const isAuthed = action?.isAuthenticated === true;
  const canSaveNow = data.shouldSuggestSave !== false && isAuthed;
  const shouldOfferSignup =
    data.shouldSuggestSave !== false &&
    !isAuthed &&
    typeof action?.requestSignupGate === "function";
  const targetDocType: DocType = data.targetDocType ?? "INSTALL";

  const handleSave = useCallback(async () => {
    setState({ kind: "saving" });
    try {
      const ctx = buildContext(data);
      // EBATT-719 Sprint 3 (A5): read when the PDF is built, never at tool time. An output
      // persisted before this spec has no key — fail closed to 'not available'.
      const batteryReviewStatus: BatteryReviewState | null = !("batteryId" in data)
        ? "unavailable"
        : await fetchBatteryReviewStatus(data.batteryId);
      const projectSummary = buildProjectSummary(data, batteryReviewStatus);
      const metadata = buildMetadata(targetDocType);
      const pdfComponent =
        targetDocType === "MAINT" ? (
          <MaintenanceSchedule
            metadata={metadata}
            projectSummary={projectSummary}
            content={getMaintenanceContent(data.chemistry)}
            pro={false}
          />
        ) : (
          <InstallationChecklist
            metadata={metadata}
            projectSummary={projectSummary}
            content={getInstallationContent(data.chemistry, ctx)}
            pro={false}
          />
        );
      const result = await saveDeliverable({
        pdfComponent,
        docType: targetDocType,
        title:
          targetDocType === "MAINT"
            ? "Maintenance Schedule"
            : "Installation Checklist",
      });
      setState({
        kind: "saved",
        docNumber: result.docNumber,
        revisionLetter: result.revisionLetter,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setState({ kind: "error", message: msg });
    }
  }, [saveDeliverable, data, targetDocType]);

  return (
    <ToolCardShell toolName="generateInstallationDocs" status="ok">
      <div className="space-y-3">
        <div className="rounded-lg border border-[--ok]/50 bg-[--ok]/10 p-3">
          <h4 className="text-sm font-semibold text-[--ok] mb-2">
            Installation Checklist
          </h4>

          <div className="flex flex-wrap gap-2 mb-2">
            <span className="inline-block px-2 py-0.5 rounded text-xs font-mono bg-[--ok]/10 text-[--ok] border border-[--ok]/60">
              {data.chemistryName}
            </span>
            <span className="inline-block px-2 py-0.5 rounded text-xs bg-[--bg-near] text-[--ink-2]">
              {data.batteryModel}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mb-2">
            <span className="text-[--ink-2]">Sections</span>
            <span className="text-[--ink-2]">{data.installationSections} sections</span>
            <span className="text-[--ink-2]">Maintenance</span>
            <span className="text-[--ink-2]">{data.maintenanceTasks} tasks</span>
            <span className="text-[--ink-2]">Documents</span>
            <span className="text-[--ink-2]">
              {data.documentsReady.join(", ") || "—"}
            </span>
          </div>

          <p className="text-xs text-[--ink-2] italic">{data.summary}</p>
        </div>

        {canSaveNow && (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleSave}
              disabled={state.kind === "saving"}
              className="px-3 py-1.5 rounded text-xs font-medium bg-[--ok] hover:bg-[--ok]/80 disabled:opacity-50 disabled:cursor-not-allowed text-[--ink] transition-colors"
            >
              {state.kind === "saving" ? "Saving…" : "Save to Project"}
            </button>

            {state.kind === "saved" && (
              <span role="status" className="text-xs text-[--ok]">
                Saved as {state.docNumber} Rev {state.revisionLetter}
              </span>
            )}
            {state.kind === "error" && (
              <span role="alert" className="text-xs text-[--fault]">
                {state.message}
              </span>
            )}
          </div>
        )}

        {shouldOfferSignup && (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => action!.requestSignupGate!()}
              className="px-3 py-1.5 rounded text-xs font-medium border border-[--ok]/60 text-[--ok] hover:bg-[--ok]/10 transition-colors"
            >
              Sign up to save
            </button>
          </div>
        )}
      </div>
    </ToolCardShell>
  );
}

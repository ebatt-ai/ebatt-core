"use client";

/**
 * ContainerLoadingPlanCard — Chat card for generateContainerLoadingPlan AI tool.
 * Displays container type, pallet count, battery count, and utilization metrics.
 * EBATT-054 Sprint 3, Phase 2.
 *
 * EBATT-215 Sprint 5 Phase 3 (plan §5 Phase 3): adds a "Save to Project" CTA
 * that delegates to `useSaveAiDeliverable` with docType 'CONTAINER'. The Save
 * button is HIDDEN (not merely disabled) when no active project is set or
 * when the tool signalled `shouldSuggestSave === false`. Gating mirrors the
 * InstallDocsCard pattern from Phase 2.
 *
 * PDF content note: the production ContainerLoadingPlanPDF template
 * (src/components/tools/ContainerLoadingPlanPDF.tsx) requires richer props
 * (metadata + containerLayout + containerizationData + batteryInfo +
 * projectSummary) than this tool emits. For Sprint 5, the Save button posts
 * a minimal placeholder PDF carrying the summary metadata; Sprint 6 is
 * tracked to fetch the full layout server-side and render the production
 * template.
 */
import React, { useCallback, useState } from "react";
import { Document, Page, Text, View } from "@react-pdf/renderer";
import { useSaveAiDeliverable } from "@/hooks/useSaveAiDeliverable";
import { useChatAction } from "@/components/ai/ChatActionContext";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import type { DocType } from "@/lib/doc-register/types";
import {
  batteryReviewCaveat,
  fetchBatteryReviewStatus,
  type BatteryReviewState,
} from "@/lib/batteries/review-caveat";

export interface ContainerLoadingPlanOutput {
  /** EBATT-552: the project the plan was built from. Absent on outputs persisted before it. */
  projectId?: string;
  /** Legacy: present only on outputs persisted before EBATT-552. */
  workflowId?: string;
  /** EBATT-719: catalogue battery id the tool used; absent on outputs persisted before this sprint. */
  batteryId?: string | null;
  containerType: string;
  containersRequired: number;
  palletsPerContainer: number;
  totalPallets: number;
  batteriesPerPallet: number;
  totalBatteriesLoaded: number;
  stackingLevels: number;
  batteryGrid: string;
  volumeUtilization: number;
  weightUtilization: number;
  documentsReady: string[];
  summary: string;
  shouldSuggestSave?: boolean;
  targetDocType?: DocType;
}

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; docNumber: string; revisionLetter: string }
  | { kind: "error"; message: string };

function UtilizationBar({ label, percent }: { label: string; percent: number }): React.ReactElement {
  const clamped = Math.min(100, Math.max(0, percent));
  const color = clamped > 85 ? "bg-[--ok]" : clamped > 60 ? "bg-[--rim]" : "bg-[--warn]";
  return (
    <div className="mb-1">
      <div className="flex justify-between text-xs text-[--ink-2] mb-0.5">
        <span>{label}</span>
        <span>{percent.toFixed(1)}%</span>
      </div>
      <div className="h-2 bg-[--bg-near] rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

/**
 * Minimal placeholder PDF used for the Sprint 5 Save flow. A full-fidelity
 * ContainerLoadingPlanPDF render requires the ContainerLayoutResult +
 * ContainerLoadResult objects that the tool does not emit; Sprint 6 will add
 * a server fetch for that.
 */
function ContainerLoadingPlaceholderPDF({
  data,
  caveat,
}: {
  data: ContainerLoadingPlanOutput;
  caveat: string | null;
}): React.ReactElement {
  return (
    <Document>
      <Page size="A4" style={{ padding: 40, fontSize: 11 }}>
        <View>
          <Text style={{ fontSize: 18, marginBottom: 12, fontWeight: "bold" }}>
            Container Loading Plan
          </Text>
          <Text style={{ marginBottom: 6 }}>Container type: {data.containerType}</Text>
          <Text style={{ marginBottom: 6 }}>
            Containers required: {data.containersRequired}
          </Text>
          <Text style={{ marginBottom: 6 }}>
            Total pallets: {data.totalPallets} · Pallets/container: {data.palletsPerContainer}
          </Text>
          <Text style={{ marginBottom: 6 }}>
            Total batteries loaded: {data.totalBatteriesLoaded} · Grid: {data.batteryGrid}
          </Text>
          <Text style={{ marginBottom: 6 }}>Stacking levels: {data.stackingLevels}</Text>
          <Text style={{ marginBottom: 6 }}>
            Volume utilization: {data.volumeUtilization.toFixed(1)}% · Weight utilization:{" "}
            {data.weightUtilization.toFixed(1)}%
          </Text>
          {data.projectId ? <Text style={{ marginBottom: 12 }}>Project ID: {data.projectId}</Text> : null}
          <Text>{data.summary}</Text>
          {caveat ? <Text style={{ marginTop: 12 }}>{caveat}</Text> : null}
        </View>
      </Page>
    </Document>
  );
}

export function ContainerLoadingPlanCard({ data }: { data: ContainerLoadingPlanOutput }): React.ReactElement {
  const { saveDeliverable } = useSaveAiDeliverable();
  const action = useChatAction();
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  // EBATT-216 post-deploy #47 — route on auth state, not project presence.
  // Hook bootstraps a default project on first save when project?.id is null.
  const isAuthed = action?.isAuthenticated === true;
  const canSaveNow = data.shouldSuggestSave !== false && isAuthed;
  const shouldOfferSignup =
    data.shouldSuggestSave !== false &&
    !isAuthed &&
    typeof action?.requestSignupGate === "function";
  const targetDocType: DocType = data.targetDocType ?? "CONTAINER";

  const handleSave = useCallback(async () => {
    setState({ kind: "saving" });
    try {
      // EBATT-719 Sprint 3 (A5): read when the PDF is built; absent key fails closed.
      const reviewState: BatteryReviewState | null = !("batteryId" in data)
        ? "unavailable"
        : await fetchBatteryReviewStatus(data.batteryId);
      const result = await saveDeliverable({
        pdfComponent: (
          <ContainerLoadingPlaceholderPDF data={data} caveat={batteryReviewCaveat(reviewState)} />
        ),
        docType: targetDocType,
        title: "Container Loading Plan",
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
    <ToolCardShell toolName="generateContainerLoadingPlan">
      <div className="space-y-3">
        <div className="rounded-lg border border-[--rim]/30 bg-[--bg-near]/50 p-3">
          <h4 className="text-sm font-semibold text-[--rim] mb-2">Container Loading Plan</h4>

          {/* Container badge */}
          <div className="flex flex-wrap gap-2 mb-2">
            <span className="inline-block px-2 py-0.5 rounded text-xs font-mono bg-[--rim]/20 text-[--rim] border border-[--rim]/30">
              {data.containerType}
            </span>
            <span className="inline-block px-2 py-0.5 rounded text-xs bg-[--bg-near] text-[--ink]">
              {data.containersRequired} container{data.containersRequired !== 1 ? "s" : ""}
            </span>
          </div>

          {/* Metrics grid */}
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mb-3">
            <span className="text-[--ink-2]">Pallets/container</span>
            <span className="text-[--ink]">{data.palletsPerContainer}</span>
            <span className="text-[--ink-2]">Total pallets</span>
            <span className="text-[--ink]">{data.totalPallets}</span>
            <span className="text-[--ink-2]">Batteries/pallet</span>
            <span className="text-[--ink]">{data.batteriesPerPallet}</span>
            <span className="text-[--ink-2]">Total loaded</span>
            <span className="text-[--ink]">{data.totalBatteriesLoaded}</span>
            <span className="text-[--ink-2]">Stacking levels</span>
            <span className="text-[--ink]">{data.stackingLevels}</span>
            <span className="text-[--ink-2]">Battery grid</span>
            <span className="text-[--ink]">{data.batteryGrid}</span>
          </div>

          {/* Utilization bars */}
          <UtilizationBar label="Volume" percent={data.volumeUtilization} />
          <UtilizationBar label="Weight" percent={data.weightUtilization} />
        </div>

        <p className="text-xs text-[--ink-2] italic">
          Loading plan will be included in the design package as a PDF.
        </p>

        {canSaveNow && (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleSave}
              disabled={state.kind === "saving"}
              className="px-3 py-1.5 rounded text-xs font-medium bg-[--rim] hover:bg-[--rim]/80 disabled:opacity-50 disabled:cursor-not-allowed text-[--ink] transition-colors"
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
              className="px-3 py-1.5 rounded text-xs font-medium border border-[--rim]/30 text-[--rim] hover:bg-[--rim]/10 transition-colors"
            >
              Sign up to save
            </button>
          </div>
        )}
      </div>
    </ToolCardShell>
  );
}

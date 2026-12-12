/**
 * Project landing page (EBATT-211 Phase 2).
 * Thin client view — shows name, stage, application, back-link to prior page (referrer-aware),
 * and a PackagesIndexCard listing all design packages for the project.
 *
 * The one client request is ActivateProjectOnView's provider activate() (EBATT-560); packages
 * are pre-fetched server-side and passed as props.
 */
import React from "react";
import type {
  ProjectContext,
  WorkflowStage,
  StageStatus,
} from "@/lib/project-context/types";
import type { DesignPackage } from "@/lib/design-package/types";
import type { ProjectQuoteSummary } from "@/lib/quotes/queries";
import type { DocumentsCardRow } from "@/lib/doc-register/queries";
import ProjectBackLink from "@/components/projects/ProjectBackLink";
import ActivateProjectOnView from "@/components/projects/ActivateProjectOnView";
import QuotesCard from "@/components/projects/QuotesCard";
import DocumentsCard from "@/components/projects/DocumentsCard";
import DrawingsCard from "@/components/projects/DrawingsCard";
import AskAnExpertCard from "@/components/expert/AskAnExpertCard";
import type { ExpertRequestSummary } from "@/lib/expert/queries";
import type { BatteryReviewState } from "@/lib/batteries/review-caveat";
import StageRail from "@/components/projects/workspace/StageRail";
import NextStepHint from "@/components/projects/workspace/NextStepHint";
import ContextSummaryCard from "@/components/projects/workspace/ContextSummaryCard";
import PhasePanel from "@/components/projects/workspace/PhasePanel";
import PackageBuilderPanel from "@/components/projects/workspace/PackageBuilderPanel";
import {
  computePhaseStatuses,
  computeNextStep,
} from "@/lib/project-workspace/aggregate";
import { PHASE_META } from "@/lib/project-workspace/phase-model";

interface Props {
  project: ProjectContext;
  packages: DesignPackage[];
  quotes: ProjectQuoteSummary[];
  documents?: DocumentsCardRow[];
  /** EBATT-215 Sprint 6: DocumentsCard upgrade + regenerate wiring. */
  upgradableCount?: number;
  regenerationWindow?: { within: boolean; daysRemaining: number };
  /** EBATT-BUGFIX-357: null = unknown/error balance → Ask-an-Expert gate fails open. */
  creditsRemaining?: number | null;
  /** EBATT-225 Sprint 4: most-recent expert request for this project + user. */
  expertRequest?: ExpertRequestSummary | null;
  /** EBATT-719 Sprint 1: the selected catalogue battery's review status, read by the page. */
  batteryReviewStatus?: BatteryReviewState | null;
  /** EBATT-882: the reviewed-design offer is on sale; show the card's secondary link. */
  reviewedDesignOn?: boolean;
}

export default function ProjectPageClient({
  project,
  packages,
  quotes,
  documents = [],
  upgradableCount = 0,
  regenerationWindow = { within: false, daysRemaining: 0 },
  creditsRemaining = null,
  expertRequest = null,
  batteryReviewStatus = null,
  reviewedDesignOn = false,
}: Props): React.ReactElement {
  // Defensive: a legacy/malformed project row could carry an absent
  // stageStatuses record; aggregatePhaseStatus already defaults missing stage
  // keys to 'not-started', but the route must never 500 (spec §8.A item 1), so
  // guard the whole record too.
  const rollups = computePhaseStatuses(
    project.stageStatuses ?? ({} as Record<WorkflowStage, StageStatus>),
  );
  const nextStep = computeNextStep(rollups);
  return (
    <div className="max-w-3xl mx-auto p-6 space-y-6">
      {/* EBATT-560 (#1234): viewing this owned project makes it the active project */}
      <ActivateProjectOnView projectId={project.id} />
      <div>
        <ProjectBackLink projectId={project.id} />
      </div>

      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-slate-100">{project.name}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-400">
          {project.projectCode && (
            <span
              data-testid="project-header-code"
              className="px-2 py-0.5 rounded border text-xs font-mono font-medium bg-slate-700/50 text-slate-200 border-slate-600"
            >
              {project.projectCode}
            </span>
          )}
          <span className="px-2 py-0.5 rounded border text-xs font-medium bg-slate-700/50 text-slate-200 border-slate-600">
            Stage {project.stage}
          </span>
          {project.application ? (
            <>
              <span>·</span>
              <span className="text-slate-300">{project.application}</span>
            </>
          ) : null}
          <span>·</span>
          <span className="text-slate-500">{project.projectType}</span>
        </div>
      </header>

      <StageRail projectId={project.id} rollups={rollups} />
      <NextStepHint projectId={project.id} nextStep={nextStep} />
      <ContextSummaryCard project={project} batteryReviewStatus={batteryReviewStatus} />
      <div className="space-y-6">
        {rollups.map((r) =>
          // E6 (Package) renders PackageBuilderPanel over the UNFILTERED document
          // set — the deliverable checklist spans every DocType, broader than
          // PHASE_META.E6.docTypes — and folds in the standalone PackagesIndexCard.
          // Every other phase renders PhasePanel with the existing per-phase
          // filter. DocumentsCardRow.docType is DocType (a superset of DocTypeV2);
          // compare against a Set<string> to avoid the DocType/DocTypeV2
          // .includes() type friction. Legacy-docType docs match no phase and
          // remain in the retained flat DocumentsCard below.
          r.phase === "E6" ? (
            <PackageBuilderPanel
              key={r.phase}
              projectId={project.id}
              phase={r}
              documents={documents}
              packages={packages}
            />
          ) : (
            <PhasePanel
              key={r.phase}
              projectId={project.id}
              phase={r}
              documents={documents.filter((d) =>
                new Set<string>(PHASE_META[r.phase].docTypes).has(d.docType),
              )}
            />
          ),
        )}
      </div>

      <DrawingsCard projectId={project.id} drawingSet={project.drawingSet} />
      <DocumentsCard
        projectId={project.id}
        documents={documents}
        upgradableCount={upgradableCount}
        regenerationWindow={regenerationWindow}
        creditsRemaining={creditsRemaining ?? 0}
      />
      <AskAnExpertCard
        projectId={project.id}
        creditsRemaining={creditsRemaining}
        existingRequest={expertRequest ?? null}
        reviewedDesignOn={reviewedDesignOn}
      />
      <QuotesCard projectId={project.id} quotes={quotes} />
    </div>
  );
}

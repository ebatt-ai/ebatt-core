/**
 * EBATT-320 Sprint 4: PhasePanel — the per-phase artifact panel for one
 * engineer-phase (E1–E6).
 *
 * Presentational and self-contained: no `"use client"`, no hooks, plain anchors
 * (mirrors `StageRail.tsx` / `ContextSummaryCard.tsx`). The panel root carries
 * `id="phase-{key}"` — the scroll target for Sprint 2's `PhaseStatusPill`
 * (`href="#phase-{phase}"`, `PhaseStatusPill.tsx:36`) — so this sprint resolves
 * that forward reference. It lists the documents already filtered to this phase
 * (the document→phase grouping and composition into `ProjectPageClient` are
 * Sprint 5's job); a phase with no documents still renders its primary-action
 * CTA. Status is rendered as a word paired with colour so it is never
 * colour-only (spec §7 a11y).
 */
import * as React from "react";
import type {
  PhaseRollup,
  PhaseStatus,
} from "@/lib/project-workspace/aggregate";
import type { DocumentsCardRow } from "@/lib/doc-register/queries";
import type { DocTypeV2 } from "@/lib/doc-register/types";
import { PHASE_META } from "@/lib/project-workspace/phase-model";
import { DOC_TYPE_V2_LABELS } from "@/lib/doc-register/types";

export interface PhasePanelProps {
  projectId: string;
  /** This phase's aggregate rollup (from `@/lib/project-workspace/aggregate`). */
  phase: PhaseRollup;
  /** Documents already filtered to this phase's docTypes (Sprint 5 filters). */
  documents: DocumentsCardRow[];
}

/** Verbatim from `PhaseStatusPill` — exhaustive over the four `PhaseStatus` values. */
const STATUS_STYLES: Record<PhaseStatus, string> = {
  "not-started": "bg-slate-700/40 text-slate-400 border-slate-600",
  "in-progress": "bg-blue-500/15 text-blue-300 border-blue-500/40",
  complete: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
  stale: "bg-amber-500/15 text-amber-300 border-amber-500/40",
};

export default function PhasePanel({
  projectId,
  phase,
  documents,
}: PhasePanelProps): React.ReactElement {
  const meta = PHASE_META[phase.phase];
  return (
    <section
      id={`phase-${phase.phase}`}
      data-testid="phase-panel"
      data-phase={phase.phase}
      data-status={phase.status}
      className="rounded-lg border border-slate-700 bg-slate-800/40 p-4"
    >
      <header className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-200">
          {phase.phase} · {meta.label}
        </h3>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[phase.status]}`}
        >
          {phase.status}
        </span>
      </header>

      {documents.length === 0 ? (
        <p data-empty="true" className="mb-3 text-xs text-slate-500">
          No documents filed for this phase yet
        </p>
      ) : (
        <ul className="mb-3 divide-y divide-slate-700/60">
          {documents.map((doc) => (
            <li
              key={doc.id}
              data-doc-id={doc.id}
              className="flex items-center justify-between gap-3 py-1.5"
            >
              <span className="min-w-0 flex-1 truncate text-sm text-slate-200">
                {doc.title}
              </span>
              <span className="shrink-0 text-xs text-slate-400">
                {DOC_TYPE_V2_LABELS[doc.docType as DocTypeV2] ?? doc.docType}
              </span>
              <span className="shrink-0 tabular-nums text-xs text-slate-500">
                Rev {doc.revisionLetter}
              </span>
            </li>
          ))}
        </ul>
      )}

      <a
        href={meta.primaryAction.href(projectId)}
        data-testid="phase-cta"
        className="inline-flex items-center rounded-md border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
      >
        {meta.primaryAction.label}
      </a>
    </section>
  );
}

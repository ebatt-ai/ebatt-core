'use client';

/**
 * EBATT-337 Sprint 2 — PackageBuilderPanel.
 *
 * The E6 (Package) phase panel for the project workspace: a deliverable
 * checklist (from `computePackageChecklist`) with per-slot state badges and
 * actions (open owning tool / upload), client-persisted N/A
 * dismissal, and the folded `PackagesIndexCard`. Client component — it uses
 * `useRouter`, `useState`, and `localStorage`. Mirrors `PhasePanel`'s status
 * vocabulary and card styling. Per-row rendering lives in the extracted
 * `PackageChecklistRow` (plan FB-1, line-budget). EBATT-547 mounts `AssemblePackageButton` first in the fold.
 *
 * Caller-free this sprint by design: the panel is mounted into the E6 position
 * of `ProjectPageClient` in Sprint 3 (spec §5.3).
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import type {
  PhaseRollup,
  PhaseStatus,
} from '@/lib/project-workspace/aggregate';
import type { DocumentsCardRow } from '@/lib/doc-register/queries';
import type { DesignPackage } from '@/lib/design-package/types';
import type { DocTypeV2 } from '@/lib/doc-register/types';
import {
  computePackageChecklist,
  type ChecklistRow,
} from '@/lib/project-workspace/package-checklist';
import PackageChecklistRow from '@/components/projects/workspace/PackageChecklistRow';
import PackagesIndexCard from '@/components/projects/PackagesIndexCard';
import DocumentSetCheckoutButton from '@/components/projects/workspace/DocumentSetCheckoutButton';
import AssemblePackageButton from '@/components/projects/workspace/AssemblePackageButton';
import UploadDocumentModal from '@/components/documents/UploadDocumentModal';

export interface PackageBuilderPanelProps {
  projectId: string;
  /** The E6 rollup (from computePhaseStatuses) — renders the panel status badge. */
  phase: PhaseRollup;
  /** Prefetched project documents (already passed to ProjectPageClient). */
  documents: DocumentsCardRow[];
  /** Prefetched design packages (folded PackagesIndexCard). */
  packages: DesignPackage[];
}

/** Verbatim from `PhasePanel.tsx` — exhaustive over the four `PhaseStatus` values. */
const STATUS_STYLES: Record<PhaseStatus, string> = {
  'not-started': 'bg-slate-700/40 text-slate-400 border-slate-600',
  'in-progress': 'bg-blue-500/15 text-blue-300 border-blue-500/40',
  complete: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  stale: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
};

export default function PackageBuilderPanel({
  projectId,
  phase,
  documents,
  packages,
}: PackageBuilderPanelProps): React.ReactElement {
  const router = useRouter();
  const storageKey = `ebatt.pkgChecklist.na.${projectId}`;

  const [dismissed, setDismissed] = React.useState<Set<string>>(() => {
    if (typeof window === 'undefined') return new Set();
    try {
      const raw = window.localStorage.getItem(storageKey);
      return new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  });
  const [uploadDocType, setUploadDocType] = React.useState<DocTypeV2 | null>(
    null,
  );

  function toggleDismiss(key: string): void {
    setDismissed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        window.localStorage.setItem(storageKey, JSON.stringify([...next]));
      } catch {
        /* storage disabled — dismissal is session-only, not a silent failure */
      }
      return next;
    });
  }

  const rows: ChecklistRow[] = computePackageChecklist(documents, dismissed);

  return (
    <section
      id="phase-E6"
      data-testid="package-builder-panel"
      data-status={phase.status}
      className="rounded-lg border border-slate-700 bg-slate-800/40 p-4"
    >
      <header className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-200">
          {phase.phase} · Package
        </h3>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[phase.status]}`}
        >
          {phase.status}
        </span>
      </header>

      <ul className="mb-4 divide-y divide-slate-700/60">
        {rows.map((row) => (
          <PackageChecklistRow
            key={row.slot.key}
            row={row}
            projectId={projectId}
            onUpload={setUploadDocType}
            onToggleNa={toggleDismiss}
          />
        ))}
      </ul>

      <div data-testid="package-fold" className="space-y-3">
        {/* EBATT-547 (D6): the project's one Assemble action. EBATT-551 (D4) withdrew the compile CTA. */}
        <AssemblePackageButton projectId={projectId} documents={documents} notApplicable={dismissed} />
        <PackagesIndexCard projectId={projectId} packages={packages} />
        <DocumentSetCheckoutButton
          projectId={projectId}
          documentCount={documents.length}
        />
      </div>

      {uploadDocType ? (
        <UploadDocumentModal
          projectId={projectId}
          defaultDocType={uploadDocType}
          onClose={() => setUploadDocType(null)}
          onSuccess={() => {
            setUploadDocType(null);
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}
